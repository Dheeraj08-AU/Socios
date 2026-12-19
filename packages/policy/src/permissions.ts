import { and, eq, inArray, sql } from 'drizzle-orm';
import { agents, merchants, outbox, payments, permissions, permissionVersions, type Db, type Tx } from '#db';
import { audit } from '#audit';
import {
  HiabError,
  PERMISSION_STATUSES,
  permissionRequestSchema,
  type AgentView,
  type Page,
  type PermissionRequest,
  type PermissionStatus,
  type PermissionView,
  type RevokeResult,
} from '#shared';
import { remainingFor } from './budget.ts';
import { cancelUnsentPayments, IN_FLIGHT_STATES } from './cancel.ts';
import { currentPermissions, paymentViews, type CurrentPermission } from './views.ts';

const PAGE_SIZE = 50;

function parseRequest(body: unknown): PermissionRequest {
  const result = permissionRequestSchema.safeParse(body);
  if (!result.success) {
    const first = result.error.issues[0];
    const where = first?.path.join('.') ?? '';
    throw new HiabError('INVALID_INPUT', `Permission is not valid${where ? ` (${where})` : ''}: ${first?.message ?? 'invalid'}`, { cause: result.error });
  }
  return result.data;
}

/** Refuses an allow list naming a merchant that is not on the trusted list (specs/api.md). */
async function assertAllowListTrusted(tx: Tx, request: PermissionRequest): Promise<void> {
  if (request.merchants.mode !== 'allow') return;
  const found = await tx
    .select({ ref: merchants.ref })
    .from(merchants)
    .where(and(inArray(merchants.ref, request.merchants.list), eq(merchants.status, 'active')));
  const trusted = new Set(found.map((row) => row.ref));
  const missing = request.merchants.list.filter((ref) => !trusted.has(ref));
  if (missing.length > 0) {
    throw new HiabError('INVALID_INPUT', `Only trusted merchants can be on an allow list; not trusted: ${missing.join(', ')}`);
  }
}

function versionValues(permissionId: string, version: number, request: PermissionRequest) {
  return {
    permissionId,
    version,
    currency: request.perPaymentMax.currency,
    perPaymentMax: request.perPaymentMax.value,
    period: request.period ?? null,
    periodLimit: request.periodLimit?.value ?? null,
    timezone: request.timezone,
    validFrom: new Date(request.validFrom),
    validTo: new Date(request.validTo),
    merchantMode: request.merchants.mode,
    merchants: request.merchants.list,
    categoryMode: request.categories.mode,
    categories: request.categories.list,
    approvalThreshold: request.approvalThreshold.value,
    strictMetadata: request.strictMetadata,
  };
}

/** What the audit entry records about the terms: everything, since none of it is secret. */
const termsRecord = (request: PermissionRequest): Omit<PermissionRequest, 'agentId'> => {
  const terms: Partial<PermissionRequest> = { ...request };
  delete terms.agentId;
  return terms as Omit<PermissionRequest, 'agentId'>;
};

async function recordChange(tx: Tx, personId: string, permissionId: string, version: number, request: PermissionRequest) {
  await outbox.add(tx, {
    kind: 'permission.changed',
    personId,
    dedupeKey: `permission.changed:${permissionId}:${version}`,
    data: { permissionId, version },
  });
  await audit(tx, {
    personId,
    actor: `person:${personId}`,
    action: version === 1 ? 'permission.granted' : 'permission.changed',
    subject: `permission:${permissionId}`,
    data: { version, terms: termsRecord(request) },
  });
}

async function current(db: Db | Tx, personId: string, permissionId: string): Promise<CurrentPermission> {
  const [found] = await currentPermissions(db, sql`p.id = ${permissionId} AND p.person_id = ${personId}`, 1);
  if (!found) throw new HiabError('NOT_FOUND', 'Permission not found');
  return found;
}

/** Locks the permission row (lock order: stop, permission, budget period, payment). */
async function lockPermission(tx: Tx, personId: string, permissionId: string): Promise<CurrentPermission> {
  const [row] = await tx
    .select({ id: permissions.id })
    .from(permissions)
    .where(and(eq(permissions.id, permissionId), eq(permissions.personId, personId)))
    .for('update');
  if (!row) throw new HiabError('NOT_FOUND', 'Permission not found');
  return current(tx, personId, permissionId);
}

/** The view, with `remaining` for an active permission with a period limit (specs/api.md, Formats). */
async function withRemaining(db: Db | Tx, permission: CurrentPermission): Promise<PermissionView> {
  const remaining = await remainingFor(db, permission);
  return remaining === undefined ? permission.view : { ...permission.view, remaining };
}

/** Grants a new permission to one of the person's active agents (FR-002 to FR-006). */
export async function grantPermission(tx: Tx, personId: string, body: unknown): Promise<PermissionView> {
  const request = parseRequest(body);
  if (Date.parse(request.validTo) <= Date.now()) throw new HiabError('INVALID_INPUT', 'Permission is not valid: validTo is in the past');
  const [agent] = await tx
    .select({ status: agents.status })
    .from(agents)
    .where(and(eq(agents.id, request.agentId), eq(agents.personId, personId)));
  if (!agent) throw new HiabError('NOT_FOUND', 'Agent not found');
  if (agent.status !== 'active') throw new HiabError('STATE_CONFLICT', 'The agent is disabled');
  await assertAllowListTrusted(tx, request);

  const [permission] = await tx
    .insert(permissions)
    .values({ personId, agentId: request.agentId })
    .returning({ id: permissions.id });
  if (!permission) throw new Error('permission insert returned no row');
  await tx.insert(permissionVersions).values(versionValues(permission.id, 1, request));
  await recordChange(tx, personId, permission.id, 1, request);
  return withRemaining(tx, await current(tx, personId, permission.id));
}

/**
 * Changes the terms of an active permission by adding a version. Requests already decided keep
 * the version they were decided under; new requests use the new one (FR-007).
 */
export async function changePermission(tx: Tx, personId: string, permissionId: string, body: unknown): Promise<PermissionView> {
  const request = parseRequest(body);
  const existing = await lockPermission(tx, personId, permissionId);
  if (existing.status !== 'active') throw new HiabError('STATE_CONFLICT', `The permission is ${existing.status}`);
  if (request.agentId !== existing.agentId) throw new HiabError('INVALID_INPUT', 'A permission cannot be moved to another agent');
  if (Date.parse(request.validTo) <= Date.now()) throw new HiabError('INVALID_INPUT', 'Permission is not valid: validTo is in the past');
  await assertAllowListTrusted(tx, request);

  const version = existing.view.version + 1;
  await tx.insert(permissionVersions).values(versionValues(permissionId, version, request));
  await recordChange(tx, personId, permissionId, version, request);
  return withRemaining(tx, await current(tx, personId, permissionId));
}

/**
 * Revokes a permission (FR-022). Unsent payments under it are cancelled and their money released;
 * payments already with the provider are returned as `outstanding`, never shown as cancelled.
 */
export async function revokePermission(tx: Tx, personId: string, permissionId: string): Promise<RevokeResult> {
  const existing = await lockPermission(tx, personId, permissionId);
  if (existing.status !== 'active') throw new HiabError('STATE_CONFLICT', `The permission is already ${existing.status}`);
  await tx.update(permissions).set({ status: 'revoked' }).where(eq(permissions.id, permissionId));

  const versions = tx.select({ id: permissionVersions.id }).from(permissionVersions).where(eq(permissionVersions.permissionId, permissionId));
  await cancelUnsentPayments(tx, inArray(payments.permissionVersionId, versions), {
    reasonCode: 'PERMISSION_REVOKED',
    actor: `person:${personId}`,
    source: 'permissions',
  });
  await audit(tx, {
    personId,
    actor: `person:${personId}`,
    action: 'permission.revoked',
    subject: `permission:${permissionId}`,
    data: { version: existing.view.version },
  });

  const outstanding = await paymentViews(
    tx,
    sql`p.permission_version_id IN (SELECT id FROM permission_versions WHERE permission_id = ${permissionId})
        AND p.state IN (${sql.join(IN_FLIGHT_STATES.map((state) => sql`${state}`), sql`, `)})`,
  );
  const [agent] = await tx
    .select({ id: agents.id, name: agents.name, status: agents.status, createdAt: agents.createdAt })
    .from(agents)
    .where(eq(agents.id, existing.agentId));
  if (!agent) throw new Error('permission agent missing');
  const { rows } = await tx.execute<{ active: boolean }>(
    sql`SELECT EXISTS (SELECT 1 FROM agent_tokens t WHERE t.agent_id = ${agent.id} AND t.revoked_at IS NULL AND t.expires_at > now()) AS active`,
  );
  const agentView: AgentView = { ...agent, createdAt: agent.createdAt.toISOString(), hasActiveToken: rows[0]?.active === true };
  return { permission: (await current(tx, personId, permissionId)).view, agent: agentView, outstanding };
}

export async function getPermission(db: Db | Tx, personId: string, permissionId: string): Promise<PermissionView> {
  return withRemaining(db, await current(db, personId, permissionId));
}

/** The person's permissions, newest first, optionally by status (FR-007). `cursor` is the last ID seen. */
export async function listPermissions(
  db: Db | Tx,
  personId: string,
  options: { status?: PermissionStatus; cursor?: string; agentId?: string } = {},
): Promise<Page<PermissionView>> {
  if (options.status !== undefined && !(PERMISSION_STATUSES as readonly string[]).includes(options.status)) {
    throw new HiabError('INVALID_INPUT', 'Unknown status');
  }
  if (options.cursor !== undefined && !/^[0-9a-f-]{36}$/.test(options.cursor)) throw new HiabError('INVALID_INPUT', 'Invalid cursor');
  const conditions = [sql`p.person_id = ${personId}`];
  if (options.cursor !== undefined) conditions.push(sql`p.id < ${options.cursor}`);
  if (options.agentId !== undefined) conditions.push(sql`p.agent_id = ${options.agentId}`);
  if (options.status === 'revoked') conditions.push(sql`p.status = 'revoked'`);
  if (options.status === 'active') conditions.push(sql`p.status = 'active' AND v.valid_to > now()`);
  if (options.status === 'expired') conditions.push(sql`p.status = 'active' AND v.valid_to <= now()`);

  const found = await currentPermissions(db, sql.join(conditions, sql` AND `), PAGE_SIZE + 1);
  const page = found.slice(0, PAGE_SIZE);
  return {
    items: await Promise.all(page.map((permission) => withRemaining(db, permission))),
    nextCursor: found.length > PAGE_SIZE ? (page.at(-1)?.id ?? null) : null,
  };
}

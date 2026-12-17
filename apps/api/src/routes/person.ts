// The person's routes: agents, permissions, stop, approvals, payments, merchants (specs/api.md).
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { getAgent, issueAgentToken, listAgents, parseInput, registerAgent, type AuthenticationResponseJSON } from '#identity';
import {
  activateStop,
  approvalOptions,
  changePermission,
  disableAgentAndCancel,
  getApproval,
  getPayment,
  getPermission,
  getStopView,
  grantPermission,
  listApprovals,
  listPayments,
  listPermissions,
  releaseStop,
  resolveApproval,
  revokePermission,
  searchMerchants,
} from '#policy';
import { CATEGORIES, permissionListQuerySchema } from '#shared';
import { confirm, withoutAssertion, type ApiContext } from '../context.ts';

const idParams = z.strictObject({ id: z.string().max(100) });
const agentBody = z.strictObject({ name: z.string().max(400) });
const tokenBody = z.strictObject({ ttlDays: z.number().int().optional() });
const stopBody = z.strictObject({ agentId: z.string().max(100).optional() });
const cursorQuery = z.strictObject({ cursor: z.string().max(200).optional() });
const decisionBody = z.discriminatedUnion('decision', [
  z.strictObject({ decision: z.literal('reject') }),
  z.strictObject({ decision: z.literal('approve'), assertion: z.looseObject({ id: z.string().max(1024) }) }),
]);

const idOf = (request: FastifyRequest) => parseInput(idParams, request.params, 'Path').id;
/** A POST with no body arrives as undefined. */
const bodyOf = (request: FastifyRequest): unknown => request.body ?? {};

export function personRoutes(app: FastifyInstance, context: ApiContext): void {
  const person = async (request: FastifyRequest) => (await context.session(request)).personId;

  // Agents
  app.get('/agents', async (request) => ({ items: await listAgents(context.db, await person(request)), nextCursor: null }));

  app.post('/agents', async (request, reply) => {
    const personId = await person(request);
    const { name } = parseInput(agentBody, request.body, 'Agent');
    return reply.code(201).send(await context.tx((tx) => registerAgent(tx, personId, name)));
  });

  app.post('/agents/:id/token', async (request) => {
    const personId = await person(request);
    const agentId = idOf(request);
    const { rest, assertion } = withoutAssertion(bodyOf(request));
    const body = parseInput(tokenBody, rest, 'Token request');
    const issued = await context.tx(async (tx) => {
      await confirm(context, tx, { personId, purpose: 'agent.token', target: agentId, body: rest, assertion });
      return issueAgentToken(tx, personId, agentId, body.ttlDays === undefined ? {} : { ttlDays: body.ttlDays });
    });
    // Shown once. Only its hash is stored.
    return { token: issued.token, expiresAt: issued.expiresAt.toISOString() };
  });

  // Disabling an agent is like a stop: no passkey, it only takes power away.
  app.post('/agents/:id/disable', async (request) => {
    const personId = await person(request);
    const agentId = idOf(request);
    await context.tx((tx) => disableAgentAndCancel(tx, personId, agentId));
    return getAgent(context.db, personId, agentId);
  });

  // Catalogue
  app.get('/merchants', async (request) => ({ items: await searchMerchants(context.db, await person(request), request.query), nextCursor: null }));
  app.get('/categories', async (request) => {
    await person(request);
    return { items: [...CATEGORIES] };
  });

  // Permissions
  app.get('/permissions', async (request) => {
    const personId = await person(request);
    const query = parseInput(permissionListQuerySchema, request.query, 'Query');
    return listPermissions(context.db, personId, {
      ...(query.status !== undefined && { status: query.status }),
      ...(query.cursor !== undefined && { cursor: query.cursor }),
    });
  });

  app.post('/permissions', async (request, reply) => {
    const personId = await person(request);
    const { rest, assertion } = withoutAssertion(request.body);
    const view = await context.tx(async (tx) => {
      await confirm(context, tx, { personId, purpose: 'permission.grant', target: null, body: rest, assertion });
      return grantPermission(tx, personId, rest);
    });
    return reply.code(201).send(view);
  });

  app.get('/permissions/:id', async (request) => getPermission(context.db, await person(request), idOf(request)));

  app.post('/permissions/:id/versions', async (request) => {
    const personId = await person(request);
    const permissionId = idOf(request);
    const { rest, assertion } = withoutAssertion(request.body);
    return context.tx(async (tx) => {
      await confirm(context, tx, { personId, purpose: 'permission.change', target: permissionId, body: rest, assertion });
      return changePermission(tx, personId, permissionId, rest);
    });
  });

  app.post('/permissions/:id/revoke', async (request) => {
    const personId = await person(request);
    const permissionId = idOf(request);
    return context.tx((tx) => revokePermission(tx, personId, permissionId));
  });

  // Kill switch: stopping needs nothing but the session; lifting it needs the passkey.
  app.get('/stop', async (request) => {
    const personId = await person(request);
    const { agentId } = parseInput(stopBody, request.query, 'Query');
    return getStopView(context.db, personId, agentId === undefined ? {} : { agentId });
  });

  app.post('/stop', async (request) => {
    const personId = await person(request);
    const { agentId } = parseInput(stopBody, bodyOf(request), 'Stop');
    return context.tx((tx) => activateStop(tx, personId, agentId === undefined ? {} : { agentId }));
  });

  app.post('/stop/release', async (request) => {
    const personId = await person(request);
    const { rest, assertion } = withoutAssertion(bodyOf(request));
    const { agentId } = parseInput(stopBody, rest, 'Release');
    return context.tx(async (tx) => {
      await confirm(context, tx, { personId, purpose: 'stop.release', target: agentId ?? null, body: rest, assertion });
      return releaseStop(tx, personId, agentId === undefined ? {} : { agentId });
    });
  });

  // Approvals
  app.get('/approvals', async (request) => listApprovals(context.db, await person(request)));
  app.get('/approvals/:id', async (request) => getApproval(context.db, await person(request), idOf(request)));

  app.post('/approvals/:id/options', async (request) => {
    const personId = await person(request);
    const approvalId = idOf(request);
    return context.tx((tx) => approvalOptions(tx, context.rp, personId, approvalId));
  });

  app.post('/approvals/:id', async (request) => {
    const personId = await person(request);
    const approvalId = idOf(request);
    const body = parseInput(decisionBody, request.body, 'Decision');
    return context.tx((tx) =>
      resolveApproval(
        tx,
        context.rp,
        personId,
        approvalId,
        body.decision === 'approve' ? { decision: 'approve', assertion: body.assertion as unknown as AuthenticationResponseJSON } : body,
      ),
    );
  });

  // History
  app.get('/payments', async (request) => {
    const personId = await person(request);
    const { cursor } = parseInput(cursorQuery, request.query, 'Query');
    return listPayments(context.db, personId, cursor === undefined ? {} : { cursor });
  });
  app.get('/payments/:id', async (request) => getPayment(context.db, await person(request), idOf(request)));
}

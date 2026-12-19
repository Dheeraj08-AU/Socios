// Routes with no sign-in: evidence checks, public keys, CSP reports and health.
import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { publicJwks, verifyEvidence } from '#evidence';
import { parseInput } from '#identity';
import type { ApiContext } from '../context.ts';

const verifyBody = z.strictObject({
  token: z.string().max(4096),
  consume: z.boolean().optional(),
  expected: z
    .strictObject({
      paymentId: z.string().max(100).optional(),
      merchantRef: z.string().max(200).optional(),
      amount: z.strictObject({ value: z.number().int(), currency: z.string().max(3) }).optional(),
    })
    .optional(),
});

/** Under /v1. */
export function publicRoutes(app: FastifyInstance, context: ApiContext): void {
  const machine = { config: { browser: false } } as const;

  // Simulated bank-side check (FR-013). `consume: true` uses the evidence up.
  app.post('/verify', machine, async (request) => {
    context.limiter.hit('verify', request.ip, ...context.limits.verify);
    const body = parseInput(verifyBody, request.body, 'Verification');
    const expected = body.expected && {
      ...(body.expected.paymentId !== undefined && { paymentId: body.expected.paymentId }),
      ...(body.expected.merchantRef !== undefined && { merchantRef: body.expected.merchantRef }),
      ...(body.expected.amount !== undefined && { amount: body.expected.amount }),
    };
    return verifyEvidence(context.db, body.token, { ...(body.consume !== undefined && { consume: body.consume }), ...(expected && { expected }) });
  });

  // Browsers send these without credentials; only a count is logged, never the report's content.
  app.post('/csp-reports', { ...machine, bodyLimit: 16 * 1024 }, async (request, reply) => {
    context.limiter.hit('csp', request.ip, ...context.limits.cspReports);
    const reports = Array.isArray(request.body) ? request.body.length : 1;
    request.log.info({ reports }, 'csp report');
    return reply.code(204).send();
  });

  app.get('/health', machine, async () => {
    await context.db.execute(sql`SELECT 1`);
    return { ok: true };
  });
}

/** At the root, outside /v1. */
export function wellKnownRoutes(app: FastifyInstance): void {
  app.get('/.well-known/jwks.json', { config: { browser: false } }, async (_request, reply) => {
    void reply.header('cache-control', 'public, max-age=300');
    return publicJwks();
  });
}

// The agent interface (specs/api.md): scoped bearer token, no way to approve, change rules or lift a stop.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { parseInput } from '#identity';
import { agentScope, cancelByAgent, paymentDecision, requestPayment } from '#policy';
import { HiabError } from '#shared';
import type { ApiContext } from '../context.ts';

const idParams = z.strictObject({ id: z.string().max(100) });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function agentRoutes(app: FastifyInstance, context: ApiContext): void {
  const agent = async (request: FastifyRequest, bucket: 'agentReads' | 'agentPayments' = 'agentReads') => {
    const auth = await context.agent(request);
    context.limiter.hit(bucket, auth.agentId, ...context.limits[bucket]);
    return auth;
  };
  const machine = { config: { browser: false } } as const;

  app.get('/agent/scope', machine, async (request) => agentScope(context.db, await agent(request)));

  app.post('/agent/payments', machine, async (request) => {
    const auth = await agent(request, 'agentPayments');
    return requestPayment(context.db, auth, request.body, request.headers['idempotency-key'], { memory: context.memory });
  });

  app.get('/agent/payments/:id', machine, async (request) => {
    const auth = await agent(request);
    const { id } = parseInput(idParams, request.params, 'Path');
    if (!UUID.test(id)) throw new HiabError('NOT_FOUND', 'Payment not found');
    return paymentDecision(context.db, auth.agentId, id);
  });

  app.post('/agent/payments/:id/cancel', machine, async (request) => {
    const auth = await agent(request);
    const { id } = parseInput(idParams, request.params, 'Path');
    return context.tx((tx) => cancelByAgent(tx, auth, id));
  });
}

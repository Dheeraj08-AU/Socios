// Sign-in, the person's account and passkey confirmations (specs/api.md, Person interface).
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  beginConfirmation,
  beginLogin,
  beginRegistration,
  endSession,
  finishLogin,
  finishRegistration,
  getPerson,
  parseInput,
  setMemoryEnabled,
  startSession,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from '#identity';
import { closeAccountWithStop } from '#policy';
import type { MeView } from '#shared';
import {
  CONFIRMABLE,
  clearSessionCookie,
  confirm,
  confirmationBinding,
  setSessionCookie,
  withoutAssertion,
  type ApiContext,
} from '../context.ts';

const credential = z.looseObject({ id: z.string().max(1024), response: z.looseObject({}) });
const registerOptionsBody = z.strictObject({ email: z.string().max(320), displayName: z.string().max(400) });
const registerBody = registerOptionsBody.extend({ response: credential });
const loginBody = z.strictObject({ response: credential });
const confirmBody = z.strictObject({
  purpose: z.enum(CONFIRMABLE),
  target: z.string().max(100).nullable().optional(),
  body: z.unknown().optional(),
});
const meBody = z.strictObject({ memoryEnabled: z.boolean() });

async function meView(context: ApiContext, personId: string): Promise<MeView> {
  const person = await getPerson(context.db, personId);
  return { id: person.id, email: person.email, displayName: person.displayName, memoryEnabled: person.memoryEnabled };
}

export function accountRoutes(app: FastifyInstance, context: ApiContext): void {
  const signInLimit = (ip: string) => {
    context.limiter.hit('sign-in', ip, ...context.limits.signIn);
  };

  app.post('/auth/register/options', async (request) => {
    signInLimit(request.ip);
    const body = parseInput(registerOptionsBody, request.body, 'Name and email');
    return context.tx((tx) => beginRegistration(tx, context.rp, body));
  });

  app.post('/auth/register', async (request, reply) => {
    signInLimit(request.ip);
    const body = parseInput(registerBody, request.body, 'Registration');
    const session = await context.tx(async (tx) => {
      const { personId } = await finishRegistration(tx, context.rp, {
        email: body.email,
        displayName: body.displayName,
        response: body.response as unknown as RegistrationResponseJSON,
      });
      return { personId, ...(await startSession(tx, personId)) };
    });
    setSessionCookie(context, reply, session.token, session.expiresAt);
    return reply.code(201).send(await meView(context, session.personId));
  });

  app.post('/auth/login/options', async (request) => {
    signInLimit(request.ip);
    return context.tx((tx) => beginLogin(tx, context.rp));
  });

  app.post('/auth/login', async (request, reply) => {
    signInLimit(request.ip);
    const body = parseInput(loginBody, request.body, 'Sign-in');
    const session = await context.tx(async (tx) => {
      const { personId } = await finishLogin(tx, context.rp, body.response as unknown as AuthenticationResponseJSON);
      return { personId, ...(await startSession(tx, personId)) };
    });
    setSessionCookie(context, reply, session.token, session.expiresAt);
    return meView(context, session.personId);
  });

  app.post('/auth/logout', async (request, reply) => {
    const token = request.cookies[context.cookieName];
    if (token) await endSession(context.db, token);
    clearSessionCookie(context, reply);
    return reply.code(204).send();
  });

  // Options for a fresh passkey answer to one risky action. The action's request must then carry
  // the same target and body, plus `assertion`.
  app.post('/auth/confirm/options', async (request) => {
    const { personId } = await context.session(request);
    const body = parseInput(confirmBody, request.body, 'Confirmation');
    return context.tx((tx) =>
      beginConfirmation(tx, context.rp, {
        personId,
        purpose: body.purpose,
        binding: confirmationBinding(personId, body.purpose, body.target ?? null, body.body ?? {}),
      }),
    );
  });

  app.get('/me', async (request) => meView(context, (await context.session(request)).personId));

  app.patch('/me', async (request) => {
    const { personId } = await context.session(request);
    const body = parseInput(meBody, request.body, 'Settings');
    await context.tx((tx) => setMemoryEnabled(tx, personId, body.memoryEnabled));
    return meView(context, personId);
  });

  // Closing stops everything first, then ends every session and token (FR-024 and account closure).
  app.delete('/me', async (request, reply) => {
    const { personId } = await context.session(request);
    const { rest, assertion } = withoutAssertion(request.body);
    await context.tx(async (tx) => {
      await confirm(context, tx, { personId, purpose: 'account.close', target: null, body: rest, assertion });
      await closeAccountWithStop(tx, personId);
    });
    clearSessionCookie(context, reply);
    return reply.code(204).send();
  });
}

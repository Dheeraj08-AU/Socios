// The HIAB API (specs/api.md): one Fastify app, JSON under /v1, plus the public key set.
import { randomUUID } from 'node:crypto';
import cookie from '@fastify/cookie';
import Fastify, { type FastifyInstance } from 'fastify';
import { createContext, type ApiContext, type ApiOptions } from './context.ts';
import { handleError, sendError } from './http.ts';
import { accountRoutes } from './routes/account.ts';
import { agentRoutes } from './routes/agent.ts';
import { personRoutes } from './routes/person.ts';
import { publicRoutes, wellKnownRoutes } from './routes/public.ts';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export async function buildApi(options: ApiOptions): Promise<{ app: FastifyInstance; context: ApiContext }> {
  const context = createContext(options);
  const app = Fastify({
    logger: options.logger === true ? { redact: ['req.headers.cookie', 'req.headers.authorization'] } : false,
    genReqId: () => `req_${randomUUID()}`,
    requestIdHeader: false,
    bodyLimit: 64 * 1024,
    trustProxy: options.trustProxy ?? false,
    return503OnClosing: true,
  });

  await app.register(cookie);
  // Browsers post CSP reports with these types.
  app.addContentTypeParser(['application/csp-report', 'application/reports+json'], { parseAs: 'string', bodyLimit: 16 * 1024 }, (_request, body, done) => {
    try {
      done(null, JSON.parse(body as string));
    } catch {
      done(null, {});
    }
  });

  app.setErrorHandler(handleError);
  app.setNotFoundHandler((request, reply) => sendError(request, reply, 'NOT_FOUND', 'Not found'));

  app.addHook('onRequest', async (request, reply) => {
    context.limiter.hit('ip', request.ip, ...context.limits.perIp);
    // Session routes accept state changes only from the web app's own pages (cookies are also
    // SameSite=Strict). Machine routes (agents, webhooks, verification) carry no cookie.
    if (!SAFE_METHODS.has(request.method) && request.routeOptions.config.browser !== false) {
      const origin = request.headers.origin;
      if (origin === undefined || !context.rp.origins.includes(origin)) {
        return sendError(request, reply, 'FORBIDDEN', 'This request must come from the HIAB web app');
      }
    }
  });

  app.addHook('onSend', async (request, reply) => {
    if (!reply.hasHeader('cache-control')) void reply.header('cache-control', 'no-store');
    void reply.header('x-content-type-options', 'nosniff');
    void reply.header('referrer-policy', 'no-referrer');
    void reply.header('content-security-policy', "default-src 'none'; frame-ancestors 'none'");
    void reply.header('x-request-id', request.id);
  });

  wellKnownRoutes(app);
  await app.register(
    async (v1) => {
      accountRoutes(v1, context);
      personRoutes(v1, context);
      agentRoutes(v1, context);
      publicRoutes(v1, context);
      for (const plugin of options.plugins ?? []) {
        await v1.register(async (scope) => {
          await plugin(scope, context);
        });
      }
    },
    { prefix: '/v1' },
  );
  return { app, context };
}

import Fastify, { type FastifyInstance } from 'fastify';
import rateLimit from '@fastify/rate-limit';
import type { AppContext } from './context.js';
import { messageRoutes } from './routes/messages.js';
import { templateRoutes } from './routes/templates.js';
import { accountRoutes } from './routes/account.js';
import { adminRoutes } from './routes/admin.js';
import { metaWebhookRoutes } from './routes/meta-webhook.js';
import { onboardingRoutes } from './routes/onboarding.js';

export async function buildServer(ctx: AppContext, opts: { logger?: boolean } = {}): Promise<FastifyInstance> {
  const app = Fastify({
    logger: opts.logger ?? true,
    bodyLimit: 1024 * 1024,
    trustProxy: true,
  });

  // Per API key (or IP) limit; tune per plan later.
  await app.register(rateLimit, {
    max: 600,
    timeWindow: '1 minute',
    keyGenerator: (req) => (req.headers.authorization ?? (req.headers['x-api-key'] as string | undefined) ?? req.ip).slice(-32),
    allowList: (req) => req.url.startsWith('/webhooks/meta'),
  });

  app.get('/health', async () => {
    await ctx.db.query('SELECT 1');
    return { ok: true };
  });

  for (const routes of [messageRoutes, templateRoutes, accountRoutes, adminRoutes, metaWebhookRoutes, onboardingRoutes]) {
    await app.register(async (scope) => routes(scope, ctx));
  }
  return app;
}

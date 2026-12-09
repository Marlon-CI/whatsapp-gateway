import Fastify, { type FastifyInstance } from 'fastify';
import rateLimit from '@fastify/rate-limit';
import cookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AppContext } from './context.js';
import { messageRoutes } from './routes/messages.js';
import { templateRoutes } from './routes/templates.js';
import { accountRoutes } from './routes/account.js';
import { adminRoutes } from './routes/admin.js';
import { metaWebhookRoutes } from './routes/meta-webhook.js';
import { onboardingRoutes } from './routes/onboarding.js';
import { ycloudWebhookRoutes } from './routes/ycloud-webhook.js';
import { authRoutes } from './routes/auth.js';
import { teamRoutes } from './routes/team.js';
import { orgRoutes } from './routes/org.js';
import { inboxRoutes } from './routes/inbox.js';
import { broadcastRoutes } from './routes/broadcasts.js';
import { chatbotRoutes } from './routes/chatbots.js';
import { billingAdminRoutes, billingRoutes } from './routes/billing.js';
import { reportRoutes } from './routes/reports.js';
import { aiSettingsRoutes } from './routes/ai-settings.js';

const WEB_DIST = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../web/dist');

export async function buildServer(ctx: AppContext, opts: { logger?: boolean } = {}): Promise<FastifyInstance> {
  const app = Fastify({
    logger: opts.logger ?? true,
    bodyLimit: 1024 * 1024,
    trustProxy: true,
  });

  await app.register(cookie);

  // Per API key (or IP) limit; tune per plan later.
  await app.register(rateLimit, {
    max: 600,
    timeWindow: '1 minute',
    keyGenerator: (req) => (req.headers.authorization ?? (req.headers['x-api-key'] as string | undefined) ?? req.cookies?.gw_session ?? req.ip).slice(-32),
    allowList: (req) => req.url.startsWith('/webhooks/meta') || req.url.startsWith('/webhooks/ycloud'),
  });

  app.get('/health', async () => {
    await ctx.db.query('SELECT 1');
    return { ok: true };
  });

  for (const routes of [messageRoutes, templateRoutes, accountRoutes, teamRoutes, orgRoutes, inboxRoutes, broadcastRoutes, chatbotRoutes, billingRoutes, reportRoutes, aiSettingsRoutes, billingAdminRoutes, adminRoutes, authRoutes, metaWebhookRoutes, ycloudWebhookRoutes, onboardingRoutes]) {
    await app.register(async (scope) => routes(scope, ctx));
  }

  // The dashboard: a single-page app built into web/dist (npm run build:web).
  if (existsSync(WEB_DIST)) {
    await app.register(fastifyStatic, { root: WEB_DIST, prefix: '/app/' });
    app.get('/', async (_req, reply) => reply.redirect('/app/'));
  }

  app.addHook('onSend', async (_req, reply, payload) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'same-origin');
    if (!reply.getHeader('Content-Security-Policy')) {
      reply.header('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'");
    }
    return payload;
  });
  return app;
}

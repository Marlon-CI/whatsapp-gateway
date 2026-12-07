import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../context.js';
import { verifyMetaSignature } from '../lib/crypto.js';
import { parseMetaWebhook } from '../services/meta-events.js';
import { handleEvent } from '../services/handle-events.js';

/** The single endpoint Meta calls for every connected client. Configure it in the Meta app dashboard. */
export async function metaWebhookRoutes(app: FastifyInstance, ctx: AppContext) {
  // Keep the raw body: Meta signs the exact bytes it sends.
  app.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_req, body, done) => done(null, body));

  app.get<{ Querystring: Record<string, string> }>('/webhooks/meta', async (req, reply) => {
    const q = req.query;
    if (q['hub.mode'] === 'subscribe' && ctx.config.META_WEBHOOK_VERIFY_TOKEN && q['hub.verify_token'] === ctx.config.META_WEBHOOK_VERIFY_TOKEN) {
      return reply.type('text/plain').send(q['hub.challenge'] ?? '');
    }
    return reply.code(403).send({ error: 'verification_failed' });
  });

  app.post('/webhooks/meta', async (req, reply) => {
    const raw = req.body as Buffer;
    if (!verifyMetaSignature(ctx.config.META_APP_SECRET, raw, req.headers['x-hub-signature-256'] as string | undefined)) {
      return reply.code(401).send({ error: 'invalid_signature' });
    }
    let events;
    try {
      events = parseMetaWebhook(JSON.parse(raw.toString('utf8')));
    } catch {
      return reply.code(400).send({ error: 'invalid_json' });
    }
    // Answer only after the events are stored, so Meta retries if the database is down.
    for (const ev of events) await handleEvent(ctx, ev, req.log);
    return reply.code(200).send({ received: events.length });
  });
}

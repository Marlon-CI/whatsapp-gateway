import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../context.js';
import { verifyYCloudSignature } from '../lib/ycloud.js';
import { handleEvent } from '../services/handle-events.js';
import { connectYCloudAccount } from '../services/onboarding.js';
import { phoneByE164, tenantForWaba } from '../services/tenants.js';
import { parseYCloudEvent, type YCloudEvent } from '../services/ycloud-events.js';

/**
 * The endpoint YCloud calls for every company on the YCloud backend.
 * In the YCloud console: Developers > Webhooks, URL <PUBLIC_BASE_URL>/webhooks/ycloud, subscribe to the
 * whatsapp.* events, and put the endpoint's signing secret in YCLOUD_WEBHOOK_SECRET.
 */
export async function ycloudWebhookRoutes(app: FastifyInstance, ctx: AppContext) {
  // YCloud signs the exact bytes it sends.
  app.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_req, body, done) => done(null, body));

  app.post('/webhooks/ycloud', async (req, reply) => {
    if (!ctx.config.YCLOUD_WEBHOOK_SECRET) return reply.code(503).send({ error: 'ycloud_not_configured' });
    const raw = req.body as Buffer;
    if (!verifyYCloudSignature(ctx.config.YCLOUD_WEBHOOK_SECRET, raw, req.headers['ycloud-signature'] as string | undefined)) {
      return reply.code(401).send({ error: 'invalid_signature' });
    }
    let event: YCloudEvent;
    try {
      event = JSON.parse(raw.toString('utf8'));
    } catch {
      return reply.code(400).send({ error: 'invalid_json' });
    }
    if (!event?.id || !event.type) return reply.code(400).send({ error: 'invalid_event' });
    if ((await ctx.db.query('SELECT 1 FROM ycloud_events WHERE id = $1', [event.id])).rowCount) return { received: 0, duplicate: true };

    // Handle first, remember after: if the database fails, YCloud retries and every step is safe to repeat.
    await handleYCloudEvent(ctx, event, req.log);
    await ctx.db.query('INSERT INTO ycloud_events (id, type) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING', [event.id, event.type]);
    return { received: 1 };
  });
}

export async function handleYCloudEvent(ctx: AppContext, event: YCloudEvent, log: { warn: (o: object, m: string) => void }) {
  const p = parseYCloudEvent(event);
  switch (p.kind) {
    case 'inbound': {
      const phone = await phoneByE164(ctx.db, p.to);
      if (!phone) return log.warn({ to: p.to }, 'YCloud message for a number no company owns');
      return handleEvent(ctx, { ...p.event, phoneNumberId: phone.phoneNumberId }, log);
    }
    case 'status': {
      // ChatShout sends its own message id as externalId; it also finds messages sent before the wamid was known.
      const byExternal = p.externalId && /^[0-9a-f-]{36}$/i.test(p.externalId)
        ? (await ctx.db.query<{ id: string; phone_number_id: string; wa_message_id: string | null }>(
            'SELECT id, phone_number_id, wa_message_id FROM messages WHERE id = $1', [p.externalId])).rows[0]
        : undefined;
      const known = byExternal ?? (await ctx.db.query<{ id: string; phone_number_id: string; wa_message_id: string | null }>(
        'SELECT id, phone_number_id, wa_message_id FROM messages WHERE wa_message_id = ANY($1)', [[p.wamid ?? '', `ycloud:${p.ycloudId}`]])).rows[0];
      if (!known) return;
      let waMessageId = known.wa_message_id ?? p.wamid ?? `ycloud:${p.ycloudId}`;
      if (p.wamid && known.wa_message_id !== p.wamid) {
        await ctx.db.query('UPDATE messages SET wa_message_id = $2 WHERE id = $1', [known.id, p.wamid]);
        waMessageId = p.wamid;
      }
      return handleEvent(ctx, { ...p.event, phoneNumberId: known.phone_number_id, waMessageId }, log);
    }
    case 'partner_added':
      await connectYCloudAccount(ctx, p.partnerCustomerId, p.wabaId, 'ycloud_signup', p.paymentMethodAttached);
      return;
    case 'account': {
      if (!(await tenantForWaba(ctx.db, p.wabaId))) return;
      return handleEvent(ctx, { type: 'account.update', field: p.field, wabaId: p.wabaId, value: p.value }, log);
    }
    default:
      return;
  }
}

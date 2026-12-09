import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { requireApiKey } from '../auth.js';
import { resolveSender } from '../services/tenants.js';
import { previewOf, touchConversation } from '../services/conversations.js';
import { hasCredit } from '../services/billing.js';
import { templateDisabled } from './templates.js';
import { failureReason, messageText } from '../lib/failure-reasons.js';

const MESSAGE_TYPES = ['text', 'template', 'image', 'document', 'audio', 'video', 'sticker', 'location', 'contacts', 'interactive', 'reaction'] as const;

/**
 * The body follows Meta's own message format, so Meta's docs apply directly:
 * { "to": "5978123456", "type": "text", "text": { "body": "Hello" } }
 */
export const sendMessageSchema = z
  .object({
    to: z.string().regex(/^\+?\d{6,15}$/, 'to must be a phone number in international format'),
    type: z.enum(MESSAGE_TYPES),
    phone_number_id: z.string().optional(),
    client_reference: z.string().max(200).optional(),
    context: z.object({ message_id: z.string() }).optional(),
  })
  .passthrough()
  .refine((b) => typeof (b as Record<string, unknown>)[b.type] === 'object', { message: 'body must include an object named after the message type' });

export async function messageRoutes(app: FastifyInstance, ctx: AppContext) {
  app.post('/v1/messages', { preHandler: requireApiKey(ctx.db, 'messages:write') }, async (req, reply) => {
    const parsed = sendMessageSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request', issues: parsed.error.issues });
    const body = parsed.data as z.infer<typeof sendMessageSchema> & Record<string, unknown>;
    const tenantId = req.tenantId!;

    if (body.type === 'template') {
      const tp = body.template as { name?: string; language?: { code?: string } };
      if (tp?.name && tp.language?.code && (await templateDisabled(ctx.db, tenantId, tp.name, tp.language.code))) {
        return reply.code(409).send({ error: 'template_disabled', message: 'Your company switched this template off.' });
      }
    }
    if (!(await hasCredit(ctx.db, tenantId))) return reply.code(402).send({ error: 'no_credit', message: 'Your prepaid messages are used up. Ask for a new bundle under Billing.' });
    const sender = await resolveSender(ctx.db, ctx.config.ENCRYPTION_KEY, tenantId, body.phone_number_id, req.user?.office_id ?? null);
    if (!sender) return reply.code(409).send({ error: 'no_whatsapp_number', message: 'Connect a WhatsApp number before sending.' });

    const to = body.to.replace(/^\+/, '');
    const payload: Record<string, unknown> = { to, type: body.type, [body.type]: body[body.type] };
    if (body.context) payload.context = body.context;

    const conversationId = await touchConversation(ctx.db, {
      tenantId, phoneNumberId: sender.phoneNumberId, waId: to, direction: 'outbound', preview: previewOf(body.type, payload),
    });
    const { rows } = await ctx.db.query<{ id: string; created_at: Date }>(
      `INSERT INTO messages (tenant_id, phone_number_id, direction, contact_wa_id, type, payload, status, client_reference, conversation_id, source, sent_by)
       VALUES ($1, $2, 'outbound', $3, $4, $5, 'queued', $6, $7, $8, $9) RETURNING id, created_at`,
      [tenantId, sender.phoneNumberId, to, body.type, payload, body.client_reference ?? null, conversationId, req.user ? 'inbox' : 'api', req.user?.id ?? null],
    );
    const msg = rows[0]!;
    await ctx.queues.send.add('send', { messageId: msg.id }, { jobId: msg.id });
    return reply.code(202).send({ id: msg.id, status: 'queued', created_at: msg.created_at });
  });

  app.get<{ Params: { id: string } }>('/v1/messages/:id', { preHandler: requireApiKey(ctx.db, 'messages:read') }, async (req, reply) => {
    if (!z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i).safeParse(req.params.id).success) return reply.code(404).send({ error: 'not_found' });
    const { rows } = await ctx.db.query(
      `SELECT id, direction, wa_message_id, contact_wa_id, type, payload, status, error, pricing_category,
              client_reference, created_at, updated_at
         FROM messages WHERE id = $1 AND tenant_id = $2
          AND ($3::uuid IS NULL OR phone_number_id IN (SELECT phone_number_id FROM phone_numbers WHERE office_id = $3))`,
      [req.params.id, req.tenantId, req.user?.office_id ?? null],
    );
    return rows[0] ?? reply.code(404).send({ error: 'not_found' });
  });

  app.get<{ Querystring: { limit?: string; before?: string; contact?: string; direction?: string; status?: string } }>(
    '/v1/messages',
    { preHandler: requireApiKey(ctx.db, 'messages:read') },
    async (req) => {
      const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 200);
      const before = req.query.before ? new Date(req.query.before) : new Date();
      const { rows } = await ctx.db.query(
        `SELECT id, direction, wa_message_id, contact_wa_id, type, payload, status, error, pricing_category, client_reference, created_at
           FROM messages
          WHERE tenant_id = $1 AND created_at < $2
            AND ($4::text IS NULL OR contact_wa_id = $4)
            AND ($5::text IS NULL OR direction = $5)
            AND ($6::text IS NULL OR status = $6)
            AND ($7::uuid IS NULL OR phone_number_id IN (SELECT phone_number_id FROM phone_numbers WHERE office_id = $7))
          ORDER BY created_at DESC LIMIT $3`,
        [req.tenantId, before, limit, req.query.contact?.replace(/^\+/, '') || null, req.query.direction || null, req.query.status || null, req.user?.office_id ?? null],
      );
      return { data: rows.map((r) => (r.status === 'failed' ? { ...r, failure: failureReason(r.error) } : r)) };
    },
  );

  /**
   * Failed messages as a CSV, with the reason, so they can be sent again by SMS (SMSShout).
   * One row per number (its latest failure); from/to are dates (YYYY-MM-DD), default the last 7 days.
   */
  app.get<{ Querystring: { from?: string; to?: string; office_id?: string } }>(
    '/v1/messages/failed.csv',
    { preHandler: requireApiKey(ctx.db, 'messages:read') },
    async (req, reply) => {
      const day = /^\d{4}-\d{2}-\d{2}$/;
      const to = day.test(req.query.to ?? '') ? req.query.to! : new Date().toISOString().slice(0, 10);
      const from = day.test(req.query.from ?? '') ? req.query.from! : new Date(Date.now() - 6 * 86_400_000).toISOString().slice(0, 10);
      const { rows } = await ctx.db.query<{ contact_wa_id: string; type: string; payload: unknown; error: unknown; created_at: Date; display_phone: string | null }>(
        `SELECT DISTINCT ON (m.contact_wa_id) m.contact_wa_id, m.type, m.payload, m.error, m.created_at, p.display_phone
           FROM messages m LEFT JOIN phone_numbers p ON p.phone_number_id = m.phone_number_id
          WHERE m.tenant_id = $1 AND m.direction = 'outbound' AND m.status = 'failed'
            AND m.created_at >= $2::date AND m.created_at < $3::date + 1
            AND ($4::uuid IS NULL OR p.office_id = $4)
          ORDER BY m.contact_wa_id, m.created_at DESC`,
        [req.tenantId, from, to, req.user?.office_id ?? (z.string().uuid().safeParse(req.query.office_id).success ? req.query.office_id : null)],
      );
      const cell = (v: unknown) => {
        const x = String(v ?? '');
        return /[",\r\n]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x;
      };
      const lines = ['number,failed_at,reason,error_code,send_by_sms,from_whatsapp_number,message'];
      for (const r of rows) {
        const f = failureReason(r.error);
        lines.push([r.contact_wa_id, r.created_at.toISOString(), f?.reason ?? '', f?.code ?? '', f?.sms === false ? 'no' : 'yes', r.display_phone ?? '', messageText(r.type, r.payload)].map(cell).join(','));
      }
      return reply
        .header('content-type', 'text/csv; charset=utf-8')
        .header('content-disposition', `attachment; filename="chatshout-failed-${from}-${to}.csv"`)
        .send('\ufeff' + lines.join('\r\n'));
    },
  );
}

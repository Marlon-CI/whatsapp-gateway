import type { FastifyInstance, FastifyRequest } from 'fastify';
import { hasCredit } from '../services/billing.js';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { requireTenant } from '../auth.js';
import { audit } from '../db.js';
import { previewOf, windowOpen } from '../services/conversations.js';
import { resolveSender } from '../services/tenants.js';
import { templateDisabled } from './templates.js';
import { stopBots } from '../services/chatbots.js';

const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
const actor = (req: FastifyRequest) => (req.user ? `user:${req.user.id}` : 'api_key');

/**
 * Who sees which conversation. Params $1..$4 are always: tenant, office, user, restricted.
 * Users tied to an office see that office only. Users without inbox.all_departments see conversations
 * of their own departments, conversations with no department yet, and those assigned to them.
 */
const VISIBLE = `c.tenant_id = $1 AND ($2::uuid IS NULL OR c.office_id = $2)
  AND (NOT $4::boolean OR c.department_id IS NULL OR c.assignee_id = $3
       OR c.department_id IN (SELECT department_id FROM user_departments WHERE user_id = $3))`;

function visibility(req: FastifyRequest): [string, string | null, string | null, boolean] {
  const u = req.user;
  return [req.tenantId!, u?.office_id ?? null, u?.id ?? null, !!u && !u.permissions.includes('inbox.all_departments')];
}

const sendSchema = z.union([
  z.object({ text: z.string().trim().min(1).max(4096), reply_to: z.string().optional() }),
  z.object({
    template: z.object({
      name: z.string().min(1),
      language: z.string().min(2),
      components: z.array(z.record(z.string(), z.unknown())).optional(),
    }),
  }),
]);

/** The shared inbox: conversations per customer, assignment to departments and people, notes and saved replies. */
export async function inboxRoutes(app: FastifyInstance, ctx: AppContext) {
  const db = ctx.db;

  async function findVisible(req: FastifyRequest, id: string) {
    if (!uuid.safeParse(id).success) return null;
    const { rows } = await db.query(
      `SELECT c.*, ct.wa_id, ct.name AS contact_name, ct.tags, ct.id AS contact_id, o.name AS office_name, o.country_code
         FROM conversations c JOIN contacts ct ON ct.id = c.contact_id LEFT JOIN offices o ON o.id = c.office_id
        WHERE ${VISIBLE} AND c.id = $5`,
      [...visibility(req), id],
    );
    return rows[0] ?? null;
  }

  app.get<{ Querystring: { status?: string; view?: string; department_id?: string; q?: string; before?: string; limit?: string } }>(
    '/v1/conversations',
    { preHandler: requireTenant(db, 'inbox:read') },
    async (req) => {
      const q = req.query;
      const limit = Math.min(Math.max(Number(q.limit) || 50, 1), 200);
      const status = ['open', 'pending', 'closed'].includes(q.status ?? '') ? q.status! : q.status === 'all' ? null : 'open';
      const view = ['mine', 'unassigned'].includes(q.view ?? '') ? q.view! : 'all';
      const vis = visibility(req);
      const { rows } = await db.query(
        `SELECT c.id, c.status, c.unread, c.last_message_at, c.last_inbound_at, c.last_preview, c.phone_number_id,
                c.department_id, d.name AS department_name, c.office_id, o.name AS office_name, o.country_code,
                c.assignee_id, u.name AS assignee_name, ct.id AS contact_id, ct.wa_id, ct.name AS contact_name, ct.tags
           FROM conversations c
           JOIN contacts ct ON ct.id = c.contact_id
           LEFT JOIN departments d ON d.id = c.department_id
           LEFT JOIN offices o ON o.id = c.office_id
           LEFT JOIN users u ON u.id = c.assignee_id
          WHERE ${VISIBLE}
            AND ($5::text IS NULL OR c.status = $5)
            AND ($6 <> 'mine' OR c.assignee_id = $3)
            AND ($6 <> 'unassigned' OR c.assignee_id IS NULL)
            AND ($7::uuid IS NULL OR c.department_id = $7)
            AND ($8::text IS NULL OR ct.wa_id LIKE '%' || $8 || '%' OR ct.name ILIKE '%' || $8 || '%')
            AND c.last_message_at < $9
          ORDER BY c.last_message_at DESC LIMIT $10`,
        [
          ...vis,
          status,
          view,
          uuid.safeParse(q.department_id).success ? q.department_id : null,
          q.q?.trim().replace(/^\+/, '') || null,
          q.before ? new Date(q.before) : new Date(Date.now() + 60_000),
          limit,
        ],
      );
      const counts = await db.query<{ open: number; mine: number; unassigned: number; unread: number }>(
        `SELECT count(*) FILTER (WHERE c.status = 'open')::int AS open,
                count(*) FILTER (WHERE c.status <> 'closed' AND c.assignee_id = $3)::int AS mine,
                count(*) FILTER (WHERE c.status <> 'closed' AND c.assignee_id IS NULL)::int AS unassigned,
                coalesce(sum(c.unread) FILTER (WHERE c.status <> 'closed'), 0)::int AS unread
           FROM conversations c WHERE ${VISIBLE}`,
        vis,
      );
      const now = new Date();
      return {
        data: rows.map((r) => ({ ...r, window_open: windowOpen(r.last_inbound_at, now) })),
        counts: counts.rows[0],
        next: rows.length === limit ? rows[rows.length - 1].last_message_at : null,
      };
    },
  );

  app.get<{ Params: { id: string } }>('/v1/conversations/:id', { preHandler: requireTenant(db, 'inbox:read') }, async (req, reply) => {
    const c = await findVisible(req, req.params.id);
    if (!c) return reply.code(404).send({ error: 'not_found' });
    const [messages, notes] = await Promise.all([
      db.query(
        `SELECT * FROM (
           SELECT m.id, m.direction, m.type, m.payload, m.status, m.error, m.source, m.created_at, u.name AS sent_by_name
             FROM messages m LEFT JOIN users u ON u.id = m.sent_by
            WHERE m.conversation_id = $1 ORDER BY m.created_at DESC LIMIT 200) x
          ORDER BY created_at`,
        [c.id],
      ),
      db.query(
        `SELECT n.id, n.body, n.created_at, u.name AS author_name FROM conversation_notes n
           LEFT JOIN users u ON u.id = n.user_id WHERE n.conversation_id = $1 ORDER BY n.created_at`,
        [c.id],
      ),
    ]);
    return {
      ...c,
      window_open: windowOpen(c.last_inbound_at),
      window_closes_at: c.last_inbound_at ? new Date(new Date(c.last_inbound_at).getTime() + 24 * 3600_000) : null,
      messages: messages.rows.map((m) => ({ ...m, preview: previewOf(m.type, m.payload) })),
      notes: notes.rows,
    };
  });

  /** Reply from the inbox. Free text only inside the 24-hour window; otherwise an approved template. */
  app.post<{ Params: { id: string } }>('/v1/conversations/:id/messages', { preHandler: requireTenant(db, 'inbox:write') }, async (req, reply) => {
    const c = await findVisible(req, req.params.id);
    if (!c) return reply.code(404).send({ error: 'not_found' });
    const parsed = sendSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request', issues: parsed.error.issues });
    const body = parsed.data;
    if ('text' in body && !windowOpen(c.last_inbound_at)) {
      return reply.code(409).send({ error: 'window_closed', message: 'The customer last wrote more than 24 hours ago. Send an approved template instead.' });
    }
    if ('template' in body && (await templateDisabled(db, req.tenantId!, body.template.name, body.template.language))) {
      return reply.code(409).send({ error: 'template_disabled', message: 'Your company switched this template off.' });
    }
    if (!(await hasCredit(db, req.tenantId!))) return reply.code(402).send({ error: 'no_credit', message: 'Your prepaid messages are used up. Ask for a new bundle under Billing.' });
    const sender = await resolveSender(db, ctx.config.ENCRYPTION_KEY, req.tenantId!, c.phone_number_id);
    if (!sender) return reply.code(409).send({ error: 'no_whatsapp_number' });

    const payload: Record<string, unknown> =
      'text' in body
        ? { to: c.wa_id, type: 'text', text: { body: body.text, preview_url: true }, ...(body.reply_to ? { context: { message_id: body.reply_to } } : {}) }
        : { to: c.wa_id, type: 'template', template: { name: body.template.name, language: { code: body.template.language }, components: body.template.components ?? [] } };
    const type = payload.type as string;
    const { rows } = await db.query<{ id: string; created_at: Date }>(
      `INSERT INTO messages (tenant_id, phone_number_id, direction, contact_wa_id, type, payload, status, conversation_id, source, sent_by)
       VALUES ($1, $2, 'outbound', $3, $4, $5, 'queued', $6, 'inbox', $7) RETURNING id, created_at`,
      [req.tenantId, sender.phoneNumberId, c.wa_id, type, payload, c.id, req.user?.id ?? null],
    );
    // Replying takes the conversation if nobody has it yet, and marks it read.
    await db.query(
      `UPDATE conversations SET last_message_at = now(), last_preview = $2, unread = 0,
              assignee_id = COALESCE(assignee_id, $3), status = CASE WHEN status = 'closed' THEN 'open' ELSE status END
        WHERE id = $1`,
      [c.id, previewOf(type, payload), req.user?.id ?? null],
    );
    // A colleague answering takes over from a running chatbot.
    await stopBots(ctx, c.id);
    await ctx.queues.send.add('send', { messageId: rows[0]!.id }, { jobId: rows[0]!.id });
    return reply.code(202).send({ id: rows[0]!.id, status: 'queued', created_at: rows[0]!.created_at });
  });

  app.patch<{ Params: { id: string } }>('/v1/conversations/:id', { preHandler: requireTenant(db, 'inbox:write') }, async (req, reply) => {
    const c = await findVisible(req, req.params.id);
    if (!c) return reply.code(404).send({ error: 'not_found' });
    const parsed = z
      .object({ status: z.enum(['open', 'pending', 'closed']).optional(), assignee_id: uuid.nullable().optional(), department_id: uuid.nullable().optional() })
      .refine((b) => Object.keys(b).length > 0)
      .safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request' });
    const b = parsed.data;
    if (b.assignee_id) {
      // The new owner must be an active member who can reply and works for this conversation's office.
      const { rows } = await db.query(
        `SELECT 1 FROM users WHERE id = $1 AND tenant_id = $2 AND disabled_at IS NULL AND COALESCE(permissions->>'inbox.reply', 'true') <> 'false'
            AND (office_id IS NULL OR $3::uuid IS NULL OR office_id = $3)`,
        [b.assignee_id, req.tenantId, c.office_id],
      );
      if (!rows.length) return reply.code(400).send({ error: 'invalid_assignee' });
    }
    if (b.department_id) {
      const { rows } = await db.query('SELECT 1 FROM departments WHERE id = $1 AND tenant_id = $2 AND ($3::uuid IS NULL OR office_id = $3)', [
        b.department_id,
        req.tenantId,
        c.office_id,
      ]);
      if (!rows.length) return reply.code(400).send({ error: 'invalid_department' });
    }
    await db.query(
      `UPDATE conversations SET
          status = COALESCE($2, status),
          assignee_id = CASE WHEN $4 THEN $3 ELSE assignee_id END,
          department_id = CASE WHEN $6 THEN $5 ELSE department_id END,
          unread = CASE WHEN $2 = 'closed' THEN 0 ELSE unread END
        WHERE id = $1`,
      [c.id, b.status ?? null, b.assignee_id ?? null, b.assignee_id !== undefined, b.department_id ?? null, b.department_id !== undefined],
    );
    await audit(db, actor(req), 'conversation.updated', req.tenantId!, { id: c.id, ...b });
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>('/v1/conversations/:id/read', { preHandler: requireTenant(db, 'inbox:read') }, async (req, reply) => {
    const c = await findVisible(req, req.params.id);
    if (!c) return reply.code(404).send({ error: 'not_found' });
    await db.query('UPDATE conversations SET unread = 0 WHERE id = $1', [c.id]);
    return { ok: true };
  });

  /** Internal notes: only the team sees them, never the customer. */
  app.post<{ Params: { id: string } }>('/v1/conversations/:id/notes', { preHandler: requireTenant(db, 'inbox:write') }, async (req, reply) => {
    const c = await findVisible(req, req.params.id);
    if (!c) return reply.code(404).send({ error: 'not_found' });
    const parsed = z.object({ body: z.string().trim().min(1).max(4000) }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request' });
    const { rows } = await db.query('INSERT INTO conversation_notes (conversation_id, user_id, body) VALUES ($1, $2, $3) RETURNING id, body, created_at', [
      c.id,
      req.user?.id ?? null,
      parsed.data.body,
    ]);
    return reply.code(201).send({ ...rows[0], author_name: req.user?.name ?? null });
  });

  /** People a conversation can be handed to. */
  app.get('/v1/members', { preHandler: requireTenant(db, 'inbox:read') }, async (req) => {
    const office = req.user?.office_id ?? null;
    const { rows } = await db.query(
      `SELECT u.id, u.name, u.office_id,
              coalesce(array_agg(ud.department_id) FILTER (WHERE ud.department_id IS NOT NULL), '{}') AS department_ids
         FROM users u LEFT JOIN user_departments ud ON ud.user_id = u.id
        WHERE u.tenant_id = $1 AND u.disabled_at IS NULL AND COALESCE(u.permissions->>'inbox.reply', 'true') <> 'false'
          AND ($2::uuid IS NULL OR u.office_id IS NULL OR u.office_id = $2)
        GROUP BY u.id ORDER BY u.name`,
      [req.tenantId, office],
    );
    return { data: rows };
  });

  // Saved replies -------------------------------------------------------------------------------

  app.get('/v1/saved-replies', { preHandler: requireTenant(db, 'inbox:read') }, async (req) => {
    const [tenant, office, user, restricted] = visibility(req);
    const { rows } = await db.query(
      `SELECT r.id, r.shortcut, r.body, r.office_id, r.department_id, d.name AS department_name
         FROM saved_replies r LEFT JOIN departments d ON d.id = r.department_id
        WHERE r.tenant_id = $1 AND ($2::uuid IS NULL OR r.office_id IS NULL OR r.office_id = $2)
          AND (NOT $4::boolean OR r.department_id IS NULL OR r.department_id IN (SELECT department_id FROM user_departments WHERE user_id = $3))
        ORDER BY r.shortcut`,
      [tenant, office, user, restricted],
    );
    return { data: rows };
  });

  app.post('/v1/saved-replies', { preHandler: requireTenant(db, 'replies:manage') }, async (req, reply) => {
    const parsed = z
      .object({ shortcut: z.string().regex(/^[a-z0-9_-]{1,30}$/), body: z.string().trim().min(1).max(4096), department_id: uuid.nullable().optional() })
      .safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request', issues: parsed.error.issues });
    const b = parsed.data;
    const office = req.user?.office_id ?? null;
    if (b.department_id) {
      const ok = await db.query('SELECT 1 FROM departments WHERE id = $1 AND tenant_id = $2 AND ($3::uuid IS NULL OR office_id = $3)', [b.department_id, req.tenantId, office]);
      if (!ok.rowCount) return reply.code(400).send({ error: 'invalid_department' });
    }
    try {
      const { rows } = await db.query(
        'INSERT INTO saved_replies (tenant_id, office_id, department_id, shortcut, body) VALUES ($1, $2, $3, $4, $5) RETURNING id, shortcut, body, office_id, department_id',
        [req.tenantId, office, b.department_id ?? null, b.shortcut, b.body],
      );
      return reply.code(201).send(rows[0]);
    } catch (err) {
      if ((err as { code?: string }).code === '23505') return reply.code(409).send({ error: 'shortcut_taken' });
      throw err;
    }
  });

  app.delete<{ Params: { id: string } }>('/v1/saved-replies/:id', { preHandler: requireTenant(db, 'replies:manage') }, async (req, reply) => {
    if (!uuid.safeParse(req.params.id).success) return reply.code(404).send({ error: 'not_found' });
    const { rowCount } = await db.query('DELETE FROM saved_replies WHERE id = $1 AND tenant_id = $2 AND ($3::uuid IS NULL OR office_id = $3)', [
      req.params.id,
      req.tenantId,
      req.user?.office_id ?? null,
    ]);
    return rowCount ? reply.code(204).send() : reply.code(404).send({ error: 'not_found' });
  });

  // Contacts ------------------------------------------------------------------------------------

  app.get<{ Querystring: { q?: string; tag?: string; limit?: string; offset?: string } }>(
    '/v1/contacts',
    { preHandler: requireTenant(db, 'inbox:read') },
    async (req) => {
      const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 500);
      const offset = Math.max(Number(req.query.offset) || 0, 0);
      const { rows } = await db.query(
        `SELECT id, wa_id, name, tags, opted_in_at, opted_out_at, created_at FROM contacts
          WHERE tenant_id = $1 AND ($2::text IS NULL OR wa_id LIKE '%' || $2 || '%' OR name ILIKE '%' || $2 || '%')
            AND ($3::text IS NULL OR $3 = ANY(tags))
          ORDER BY created_at DESC LIMIT $4 OFFSET $5`,
        [req.tenantId, req.query.q?.trim().replace(/^\+/, '') || null, req.query.tag || null, limit, offset],
      );
      return { data: rows };
    },
  );

  app.patch<{ Params: { id: string } }>('/v1/contacts/:id', { preHandler: requireTenant(db, 'contacts:write') }, async (req, reply) => {
    if (!uuid.safeParse(req.params.id).success) return reply.code(404).send({ error: 'not_found' });
    const parsed = z
      .object({ name: z.string().trim().max(200).nullable().optional(), tags: z.array(z.string().trim().min(1).max(40)).max(30).optional() })
      .safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request' });
    const b = parsed.data;
    const { rows } = await db.query(
      `UPDATE contacts SET name = CASE WHEN $3 THEN $4 ELSE name END, tags = COALESCE($5, tags)
        WHERE id = $1 AND tenant_id = $2 RETURNING id, wa_id, name, tags`,
      [req.params.id, req.tenantId, b.name !== undefined, b.name ?? null, b.tags ?? null],
    );
    return rows[0] ?? reply.code(404).send({ error: 'not_found' });
  });
}

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { hasCredit } from '../services/billing.js';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { requireTenant } from '../auth.js';
import { audit } from '../db.js';
import { broadcastCounts, createBroadcast } from '../services/broadcasts.js';
import { templateDisabled } from './templates.js';

const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const actor = (req: FastifyRequest) => (req.user ? `user:${req.user.id}` : 'api_key');
const canApprove = (req: FastifyRequest) => (req.user ? req.user.permissions.includes('broadcasts.approve') : !!req.scopes?.includes('broadcasts:approve'));

const createSchema = z.object({
  name: z.string().trim().min(1).max(120),
  phone_number_id: z.string().optional(),
  department_id: uuid.nullable().optional(),
  template: z.object({ name: z.string().regex(/^[a-z0-9_]{1,512}$/), language: z.string().min(2).max(10), category: z.string().nullable().optional() }),
  phone_column: z.string().min(1),
  name_column: z.string().nullable().optional(),
  variables: z.record(z.string().regex(/^\d{1,2}$/), z.string()).default({}),
  opt_in_column: z.string().nullable().optional(),
  require_opt_in: z.boolean().optional(),
  rows: z.array(z.record(z.string(), z.unknown())).min(1).max(50_000),
  scheduled_at: z.string().datetime({ offset: true }).nullable().optional(),
  quiet_start: hhmm.optional(),
  quiet_end: hhmm.optional(),
  sms_fallback: z.boolean().optional(),
  sms_text: z.string().max(918).nullable().optional(),
  followup: z
    .object({
      after_hours: z.number().int().min(1).max(24 * 14),
      when: z.enum(['not_read', 'no_reply']),
      template_name: z.string().regex(/^[a-z0-9_]{1,512}$/),
      template_language: z.string().min(2).max(10),
    })
    .nullable()
    .optional(),
});

/** Broadcasts: a template sent to a list from Excel or CSV, with approval, quiet hours, follow-ups and SMS fallback. */
export async function broadcastRoutes(app: FastifyInstance, ctx: AppContext) {
  const db = ctx.db;

  async function load(req: FastifyRequest, reply: FastifyReply, id: string) {
    if (!uuid.safeParse(id).success) return void reply.code(404).send({ error: 'not_found' });
    const { rows } = await db.query(
      `SELECT b.*, o.name AS office_name, o.country_code, o.timezone, d.name AS department_name,
              cu.name AS created_by_name, au.name AS approved_by_name
         FROM broadcasts b LEFT JOIN offices o ON o.id = b.office_id LEFT JOIN departments d ON d.id = b.department_id
         LEFT JOIN users cu ON cu.id = b.created_by LEFT JOIN users au ON au.id = b.approved_by
        WHERE b.id = $1 AND b.tenant_id = $2 AND ($3::uuid IS NULL OR b.office_id = $3)`,
      [id, req.tenantId, req.user?.office_id ?? null],
    );
    if (!rows[0]) return void reply.code(404).send({ error: 'not_found' });
    return rows[0];
  }

  app.post('/v1/broadcasts', { preHandler: requireTenant(db, 'broadcasts:write'), bodyLimit: 25 * 1024 * 1024 }, async (req, reply) => {
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request', issues: parsed.error.issues.slice(0, 5) });
    const b = parsed.data;
    const office = req.user?.office_id ?? null;
    const { rows: nums } = await db.query<{ phone_number_id: string; office_id: string | null; country_code: string | null }>(
      `SELECT p.phone_number_id, p.office_id, o.country_code FROM phone_numbers p LEFT JOIN offices o ON o.id = p.office_id
        WHERE p.tenant_id = $1 AND ($2::text IS NULL OR p.phone_number_id = $2) AND ($3::uuid IS NULL OR p.office_id = $3)
        ORDER BY p.is_default DESC, p.created_at LIMIT 1`,
      [req.tenantId, b.phone_number_id ?? null, office],
    );
    const num = nums[0];
    if (!num) return reply.code(409).send({ error: 'no_whatsapp_number', message: 'Connect a WhatsApp number for this office first.' });
    if (await templateDisabled(db, req.tenantId!, b.template.name, b.template.language)) return reply.code(409).send({ error: 'template_disabled' });
    for (const col of [b.phone_column, b.name_column, b.opt_in_column, ...Object.values(b.variables)]) {
      if (col && !(col in b.rows[0]!)) return reply.code(400).send({ error: 'unknown_column', message: `Column "${col}" is not in the file.` });
    }
    if (b.department_id) {
      const ok = await db.query('SELECT 1 FROM departments WHERE id = $1 AND tenant_id = $2', [b.department_id, req.tenantId]);
      if (!ok.rowCount) return reply.code(400).send({ error: 'invalid_department' });
    }
    // Meta requires opt-in for marketing; ChatShout enforces it for marketing templates.
    const marketing = (b.template.category ?? '').toUpperCase() === 'MARKETING';
    const created = await createBroadcast(db, {
      tenantId: req.tenantId!,
      officeId: num.office_id,
      departmentId: b.department_id ?? null,
      countryCode: num.country_code ?? 'SR',
      name: b.name,
      phoneNumberId: num.phone_number_id,
      template: b.template,
      phoneColumn: b.phone_column,
      nameColumn: b.name_column,
      variables: b.variables,
      optInColumn: b.opt_in_column,
      requireOptIn: marketing || !!b.require_opt_in,
      rows: b.rows,
      scheduledAt: b.scheduled_at ? new Date(b.scheduled_at) : null,
      quietStart: b.quiet_start,
      quietEnd: b.quiet_end,
      smsFallback: b.sms_fallback,
      smsText: b.sms_text,
      followup: b.followup ?? null,
      createdBy: req.user?.id ?? null,
    });
    await audit(db, actor(req), 'broadcast.created', req.tenantId!, { id: created.id, name: b.name, recipients: created.recipients });
    return reply.code(201).send({
      id: created.id,
      recipients: created.recipients,
      duplicates: created.duplicates,
      invalid_count: created.invalid.length,
      invalid: created.invalid.slice(0, 50),
      counts: await broadcastCounts(db, created.id),
    });
  });

  app.get<{ Querystring: { status?: string } }>('/v1/broadcasts', { preHandler: requireTenant(db, 'broadcasts:read') }, async (req) => {
    const { rows } = await db.query(
      `SELECT b.id, b.name, b.status, b.template_name, b.template_language, b.scheduled_at, b.created_at, b.started_at, b.finished_at,
              o.name AS office_name, o.country_code, cu.name AS created_by_name,
              (SELECT json_build_object(
                  'total', count(*), 'skipped', count(*) FILTER (WHERE r.status = 'skipped'),
                  'sent', count(*) FILTER (WHERE r.status IN ('accepted','sent','delivered','read')),
                  'delivered', count(*) FILTER (WHERE r.status IN ('delivered','read')),
                  'read', count(*) FILTER (WHERE r.status = 'read'), 'failed', count(*) FILTER (WHERE r.status = 'failed'),
                  'replied', count(r.replied_at))
                 FROM broadcast_recipients r WHERE r.broadcast_id = b.id) AS counts
         FROM broadcasts b LEFT JOIN offices o ON o.id = b.office_id LEFT JOIN users cu ON cu.id = b.created_by
        WHERE b.tenant_id = $1 AND ($2::uuid IS NULL OR b.office_id = $2) AND ($3::text IS NULL OR b.status = $3)
        ORDER BY b.created_at DESC LIMIT 200`,
      [req.tenantId, req.user?.office_id ?? null, req.query.status || null],
    );
    return { data: rows };
  });

  app.get<{ Params: { id: string }; Querystring: { status?: string } }>('/v1/broadcasts/:id', { preHandler: requireTenant(db, 'broadcasts:read') }, async (req, reply) => {
    const b = await load(req, reply, req.params.id);
    if (!b) return;
    const recips = await db.query(
      `SELECT wa_id, name, params, status, skip_reason, replied_at IS NOT NULL AS replied, followup_message_id IS NOT NULL AS followed_up, sms_status, updated_at
         FROM broadcast_recipients WHERE broadcast_id = $1 AND ($2::text IS NULL OR status = $2) ORDER BY updated_at DESC LIMIT 100`,
      [b.id, req.query.status || null],
    );
    return { ...b, counts: await broadcastCounts(db, b.id), recipients: recips.rows, can_approve: canApprove(req) };
  });

  /** A full report per number, for Excel. */
  app.get<{ Params: { id: string } }>('/v1/broadcasts/:id/report.csv', { preHandler: requireTenant(db, 'broadcasts:read') }, async (req, reply) => {
    const b = await load(req, reply, req.params.id);
    if (!b) return;
    const { rows } = await db.query(
      `SELECT wa_id, name, status, skip_reason, replied_at, followup_message_id IS NOT NULL AS followed_up, sms_status, updated_at
         FROM broadcast_recipients WHERE broadcast_id = $1 ORDER BY wa_id`,
      [b.id],
    );
    const esc = (v: unknown) => {
      const s = v == null ? '' : v instanceof Date ? v.toISOString() : String(v);
      // Keep spreadsheet programs from running a cell as a formula.
      const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
      return /[",;\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
    };
    const lines = [['number', 'name', 'status', 'skip_reason', 'replied_at', 'follow_up', 'sms', 'updated_at'].join(',')];
    for (const r of rows) lines.push([`+${r.wa_id}`, r.name, r.status, r.skip_reason, r.replied_at, r.followed_up ? 'yes' : '', r.sms_status, r.updated_at].map(esc).join(','));
    const file = `${String(b.name).replace(/[^\w-]+/g, '_').slice(0, 60)}.csv`;
    return reply.header('content-type', 'text/csv; charset=utf-8').header('content-disposition', `attachment; filename="${file}"`).send('﻿' + lines.join('\r\n'));
  });

  async function transition(req: FastifyRequest, reply: FastifyReply, id: string, from: string[], to: string, action: string, extra: Record<string, unknown> = {}) {
    const b = await load(req, reply, id);
    if (!b) return;
    if (!from.includes(b.status)) return reply.code(409).send({ error: 'wrong_status', status: b.status });
    if (to === 'approved' || to === 'sending') {
      const c = await broadcastCounts(db, b.id);
      const left = c.pending ?? 0;
      if (!(await hasCredit(db, req.tenantId!, Math.max(1, left)))) {
        return reply.code(402).send({ error: 'no_credit', message: `This broadcast needs ${left} messages; your prepaid balance is too low. Ask for a bundle under Billing.` });
      }
    }
    await db.query(
      `UPDATE broadcasts SET status = $2,
          approved_by = CASE WHEN $2 = 'approved' AND approved_by IS NULL THEN $3 ELSE approved_by END,
          approved_at = CASE WHEN $2 = 'approved' AND approved_at IS NULL THEN now() ELSE approved_at END,
          rejected_reason = COALESCE($4, rejected_reason),
          finished_at = CASE WHEN $2 IN ('cancelled', 'rejected') THEN now() ELSE finished_at END
        WHERE id = $1`,
      [b.id, to, req.user?.id ?? null, (extra.reason as string) ?? null],
    );
    if (to === 'cancelled') await db.query("UPDATE broadcast_recipients SET status = 'skipped', skip_reason = 'cancelled' WHERE broadcast_id = $1 AND status = 'pending'", [b.id]);
    await audit(db, actor(req), action, req.tenantId!, { id: b.id, name: b.name, ...extra });
    return { id: b.id, status: to };
  }

  /** Send for approval. Someone who may approve broadcasts approves their own straight away. */
  app.post<{ Params: { id: string } }>('/v1/broadcasts/:id/submit', { preHandler: requireTenant(db, 'broadcasts:write') }, (req, reply) =>
    transition(req, reply, req.params.id, ['draft', 'rejected'], canApprove(req) ? 'approved' : 'pending_approval', 'broadcast.submitted'),
  );
  app.post<{ Params: { id: string } }>('/v1/broadcasts/:id/approve', { preHandler: requireTenant(db, 'broadcasts:approve') }, (req, reply) =>
    transition(req, reply, req.params.id, ['pending_approval'], 'approved', 'broadcast.approved'),
  );
  app.post<{ Params: { id: string } }>('/v1/broadcasts/:id/reject', { preHandler: requireTenant(db, 'broadcasts:approve') }, (req, reply) => {
    const reason = z.object({ reason: z.string().trim().min(1).max(500) }).safeParse(req.body);
    if (!reason.success) return reply.code(400).send({ error: 'invalid_request', message: 'Give a reason.' });
    return transition(req, reply, req.params.id, ['pending_approval'], 'rejected', 'broadcast.rejected', { reason: reason.data.reason });
  });
  app.post<{ Params: { id: string } }>('/v1/broadcasts/:id/pause', { preHandler: requireTenant(db, 'broadcasts:write') }, (req, reply) =>
    transition(req, reply, req.params.id, ['approved', 'sending'], 'paused', 'broadcast.paused'),
  );
  app.post<{ Params: { id: string } }>('/v1/broadcasts/:id/resume', { preHandler: requireTenant(db, 'broadcasts:write') }, (req, reply) =>
    transition(req, reply, req.params.id, ['paused'], 'sending', 'broadcast.resumed'),
  );
  app.post<{ Params: { id: string } }>('/v1/broadcasts/:id/cancel', { preHandler: requireTenant(db, 'broadcasts:write') }, (req, reply) =>
    transition(req, reply, req.params.id, ['draft', 'pending_approval', 'approved', 'sending', 'paused', 'rejected'], 'cancelled', 'broadcast.cancelled'),
  );
}

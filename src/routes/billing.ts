import { tenantProvider } from '../services/tenants.js';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { requireAdmin, requireTenant } from '../auth.js';
import { audit } from '../db.js';
import { metaMarkup } from '../services/settings.js';
import {
  aiPrices, aiUsage, approveCreditRequest, billingTenant, buildMonthlyInvoices, bundleOptions, chatbotLimit, generateMonthlyInvoices, monthRange,
} from '../services/billing.js';

const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
const monthRe = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const actor = (req: FastifyRequest) => (req.user ? `user:${req.user.id}` : 'api_key');
const thisMonth = () => new Date().toISOString().slice(0, 7);
const prevMonth = (d = new Date()) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1)).toISOString().slice(0, 7);

/** YCloud companies get Meta's charges on the ChatShout invoice; Meta-direct companies pay Meta themselves. */
async function metaOnInvoice(ctx: AppContext, tenantId: string, lines?: { description: string }[]) {
  return (lines ?? []).some((l) => l.description.startsWith('WhatsApp charges by Meta'))
    || (await tenantProvider(ctx.db, tenantId, ctx.config.MESSAGING_PROVIDER)) === 'ycloud'
    || !!(await ctx.db.query("SELECT 1 FROM waba_accounts WHERE tenant_id = $1 AND provider = 'ycloud' LIMIT 1", [tenantId])).rowCount;
}

/** What a company sees under Billing: its plan, this month so far, invoices and prepaid bundles. */
export async function billingRoutes(app: FastifyInstance, ctx: AppContext) {
  const db = ctx.db;

  app.get('/v1/billing', { preHandler: requireTenant(db, 'billing:read') }, async (req) => {
    const t = (await billingTenant(db, req.tenantId!))!;
    // An office admin sees only their own office: its messages, and its invoice when the office is billed separately.
    const office = req.user?.office_id ?? null;
    const month = thisMonth();
    const { start, end } = monthRange(month);
    const [sent, bots, offices, numbers, requests] = await Promise.all([
      db.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM messages WHERE tenant_id = $1 AND direction = 'outbound' AND status IN ('accepted', 'sent', 'delivered', 'read') AND created_at >= $2 AND created_at < $3
            AND ($4::uuid IS NULL OR phone_number_id IN (SELECT phone_number_id FROM phone_numbers WHERE office_id = $4))`,
        [req.tenantId, start, end, office],
      ),
      db.query<{ n: number }>('SELECT count(*)::int AS n FROM chatbots WHERE tenant_id = $1 AND enabled', [req.tenantId]),
      db.query<{ n: number }>('SELECT count(*)::int AS n FROM offices WHERE tenant_id = $1', [req.tenantId]),
      db.query<{ n: number }>('SELECT count(*)::int AS n FROM phone_numbers WHERE tenant_id = $1', [req.tenantId]),
      db.query(
        `SELECT r.id, r.messages, r.price_cents, r.status, r.created_at, r.decided_at, r.invoice_id, u.name AS requested_by_name
           FROM credit_requests r LEFT JOIN users u ON u.id = r.requested_by WHERE r.tenant_id = $1 ORDER BY r.created_at DESC LIMIT 20`,
        [req.tenantId],
      ),
    ]);
    const allEstimates = await buildMonthlyInvoices(db, req.tenantId!, month, await metaMarkup(db, ctx.config));
    const estimate = office ? allEstimates.filter((i) => i.office_id === office) : allEstimates;
    return {
      tenant: { name: t.name, currency: t.currency, billing_mode: t.billing_mode, chatbot_addon: t.chatbot_addon, ai_agent: t.ai_agent, prepaid_balance: t.prepaid_balance, billing_email: t.billing_email, billing_address: t.billing_address },
      plan: t.plan,
      month,
      usage: {
        sent: sent.rows[0]!.n,
        chatbots_on: bots.rows[0]!.n,
        chatbot_limit: chatbotLimit(t),
        offices: offices.rows[0]!.n,
        numbers: numbers.rows[0]!.n,
        ai: t.ai_agent ? { ...(await aiUsage(db, req.tenantId!, monthRange(month).startDate)), own_key: t.ai_own_key, ...aiPrices(t) } : null,
      },
      estimate,
      // YCloud companies get Meta's charges on the ChatShout invoice; Meta-direct companies pay Meta themselves.
      meta_charges_on_invoice: await metaOnInvoice(ctx, req.tenantId!),
      credit_requests: office ? [] : requests.rows,
      bundles: t.billing_mode === 'prepaid' && !office ? bundleOptions(t) : [],
      office_scope: office ? { own_invoice: estimate.length > 0 } : null,
    };
  });

  app.patch('/v1/billing', { preHandler: requireTenant(db, 'billing:write') }, async (req, reply) => {
    const parsed = z.object({ billing_email: z.string().email().max(200).nullable().optional(), billing_address: z.string().max(500).nullable().optional() }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request', issues: parsed.error.issues });
    await db.query('UPDATE tenants SET billing_email = COALESCE($2, billing_email), billing_address = COALESCE($3, billing_address) WHERE id = $1', [
      req.tenantId, parsed.data.billing_email ?? null, parsed.data.billing_address ?? null,
    ]);
    await audit(db, actor(req), 'billing.details_updated', req.tenantId!, parsed.data);
    return { ok: true };
  });

  app.get('/v1/invoices', { preHandler: requireTenant(db, 'billing:read') }, async (req) => {
    const { rows } = await db.query(
      `SELECT i.id, i.number, i.kind, i.period_start, i.period_end, i.status, i.currency, i.total_cents, i.issued_at, i.due_at, i.paid_at, o.name AS office_name
         FROM invoices i LEFT JOIN offices o ON o.id = i.office_id
        WHERE i.tenant_id = $1 AND i.status <> 'draft' AND ($2::uuid IS NULL OR i.office_id = $2)
        ORDER BY i.created_at DESC`,
      [req.tenantId, req.user?.office_id ?? null],
    );
    return { data: rows };
  });

  app.get<{ Params: { id: string } }>('/v1/invoices/:id', { preHandler: requireTenant(db, 'billing:read') }, async (req, reply) => {
    if (!uuid.safeParse(req.params.id).success) return reply.code(404).send({ error: 'not_found' });
    const { rows } = await db.query(
      `SELECT i.*, o.name AS office_name, t.name AS tenant_name, t.billing_address, t.billing_email
         FROM invoices i JOIN tenants t ON t.id = i.tenant_id LEFT JOIN offices o ON o.id = i.office_id
        WHERE i.id = $1 AND i.tenant_id = $2 AND i.status <> 'draft' AND ($3::uuid IS NULL OR i.office_id = $3)`,
      [req.params.id, req.tenantId, req.user?.office_id ?? null],
    );
    if (!rows[0]) return reply.code(404).send({ error: 'not_found' });
    return { ...rows[0], meta_charges_on_invoice: await metaOnInvoice(ctx, rows[0].tenant_id, rows[0].lines) };
  });

  /** A prepaid company asks for a bundle; Lucelence approves it after payment. */
  app.post('/v1/credit-requests', { preHandler: requireTenant(db, 'billing:write') }, async (req, reply) => {
    const parsed = z.object({ messages: z.number().int().min(100).max(1_000_000), note: z.string().max(500).optional() }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request', issues: parsed.error.issues });
    if (req.user?.office_id) return reply.code(403).send({ error: 'group_admin_only', message: 'Your group admin asks for bundles.' });
    const t = (await billingTenant(db, req.tenantId!))!;
    if (t.billing_mode !== 'prepaid') return reply.code(409).send({ error: 'not_prepaid', message: 'Your company pays monthly afterwards; bundles are for prepaid companies.' });
    const open = await db.query("SELECT 1 FROM credit_requests WHERE tenant_id = $1 AND status = 'requested'", [req.tenantId]);
    if (open.rowCount) return reply.code(409).send({ error: 'request_open', message: 'There is already a request waiting for Lucelence.' });
    const rate = t.plan ? Number(t.plan.overage_cents) : 10;
    const { rows } = await db.query(
      'INSERT INTO credit_requests (tenant_id, messages, price_cents, note, requested_by) VALUES ($1, $2, $3, $4, $5) RETURNING *',
      [req.tenantId, parsed.data.messages, Math.round(parsed.data.messages * rate), parsed.data.note ?? null, req.user?.id ?? null],
    );
    await audit(db, actor(req), 'credit.requested', req.tenantId!, { messages: parsed.data.messages });
    return reply.code(201).send(rows[0]);
  });
}

/** Lucelence admin: plans, plan per company, bundle approvals and invoices. */
export async function billingAdminRoutes(app: FastifyInstance, ctx: AppContext) {
  const db = ctx.db;
  app.addHook('preHandler', requireAdmin(ctx.config.ADMIN_TOKEN, ctx.db));
  const who = (req: FastifyRequest) => (req.user ? `user:${req.user.id}` : 'admin');

  app.get('/admin/plans', async () => ({ data: (await db.query('SELECT * FROM plans ORDER BY sort, name')).rows }));

  const planSchema = z.object({
    name: z.string().trim().min(1).max(60),
    monthly_fee_cents: z.number().int().min(0),
    included_messages: z.number().int().min(0),
    overage_cents: z.number().min(0).max(1000),
    max_chatbots: z.number().int().min(0).nullable(),
    chatbots_per_office: z.boolean().default(false),
    addon_chatbots: z.number().int().min(0),
    chatbot_addon_cents: z.number().int().min(0),
    multi_country: z.boolean(),
    included_offices: z.number().int().min(1),
    extra_office_cents: z.number().int().min(0),
    included_numbers: z.number().int().min(0),
    extra_number_cents: z.number().int().min(0),
    ai_answer_cents: z.number().min(0).max(1000),
    ai_addon_cents: z.number().int().min(0).default(0),
    ai_included_answers: z.number().int().min(0).default(0),
    ai_own_addon_cents: z.number().int().min(0).default(0),
    ai_own_answer_cents: z.number().min(0).max(1000).default(0),
    ai_monthly_limit: z.number().int().min(0).nullable().default(null),
    active: z.boolean(),
  });
  app.put<{ Params: { id: string } }>('/admin/plans/:id', async (req, reply) => {
    if (!uuid.safeParse(req.params.id).success) return reply.code(404).send({ error: 'not_found' });
    const parsed = planSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request', issues: parsed.error.issues });
    const p = parsed.data;
    const { rows } = await db.query(
      `UPDATE plans SET name = $2, monthly_fee_cents = $3, included_messages = $4, overage_cents = $5, max_chatbots = $6, addon_chatbots = $7,
              chatbot_addon_cents = $8, multi_country = $9, included_offices = $10, extra_office_cents = $11, included_numbers = $12,
              extra_number_cents = $13, ai_answer_cents = $14, active = $15, ai_addon_cents = $16, ai_included_answers = $17,
              ai_own_addon_cents = $18, ai_own_answer_cents = $19, ai_monthly_limit = $20, chatbots_per_office = $21
        WHERE id = $1 RETURNING *`,
      [req.params.id, p.name, p.monthly_fee_cents, p.included_messages, p.overage_cents, p.max_chatbots, p.addon_chatbots, p.chatbot_addon_cents,
        p.multi_country, p.included_offices, p.extra_office_cents, p.included_numbers, p.extra_number_cents, p.ai_answer_cents, p.active,
        p.ai_addon_cents, p.ai_included_answers, p.ai_own_addon_cents, p.ai_own_answer_cents, p.ai_monthly_limit, p.chatbots_per_office],
    );
    if (!rows[0]) return reply.code(404).send({ error: 'not_found' });
    await audit(db, who(req), 'plan.updated', null, { id: req.params.id, ...p });
    return rows[0];
  });

  app.patch<{ Params: { id: string } }>('/admin/tenants/:id/billing', async (req, reply) => {
    if (!uuid.safeParse(req.params.id).success) return reply.code(404).send({ error: 'not_found' });
    const parsed = z
      .object({
        plan_id: uuid.nullable().optional(),
        billing_mode: z.enum(['postpaid', 'prepaid']).optional(),
        chatbot_addon: z.boolean().optional(),
        prepaid_adjust: z.number().int().min(-1_000_000).max(1_000_000).optional(),
        // Special AI prices for this company; null goes back to the plan's price.
        ai_custom: z
          .object({
            addon_cents: z.number().int().min(0).nullable(),
            included: z.number().int().min(0).nullable(),
            answer_cents: z.number().min(0).max(1000).nullable(),
            own_addon_cents: z.number().int().min(0).nullable(),
            own_answer_cents: z.number().min(0).max(1000).nullable(),
            limit: z.number().int().min(0).nullable(),
          })
          .optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request', issues: parsed.error.issues });
    const b = parsed.data;
    const { rows } = await db.query(
      `UPDATE tenants SET plan_id = CASE WHEN $2 THEN $3::uuid ELSE plan_id END, billing_mode = COALESCE($4, billing_mode),
              chatbot_addon = COALESCE($5, chatbot_addon), prepaid_balance = prepaid_balance + $6
        WHERE id = $1 RETURNING id, plan_id, billing_mode, chatbot_addon, prepaid_balance`,
      [req.params.id, b.plan_id !== undefined, b.plan_id ?? null, b.billing_mode ?? null, b.chatbot_addon ?? null, b.prepaid_adjust ?? 0],
    );
    if (!rows[0]) return reply.code(404).send({ error: 'not_found' });
    if (b.ai_custom) {
      const a = b.ai_custom;
      await db.query(
        `UPDATE tenants SET ai_custom_addon_cents = $2, ai_custom_included = $3, ai_custom_answer_cents = $4, ai_custom_own_addon_cents = $5,
                ai_custom_own_answer_cents = $6, ai_custom_limit = $7 WHERE id = $1`,
        [req.params.id, a.addon_cents, a.included, a.answer_cents, a.own_addon_cents, a.own_answer_cents, a.limit],
      );
    }
    await audit(db, who(req), 'tenant.billing_updated', req.params.id, b);
    return rows[0];
  });

  /** The client's AI: prices that count, use and cost this month, and its own key (never the key itself). */
  app.get<{ Params: { id: string } }>('/admin/tenants/:id/ai', async (req, reply) => {
    if (!uuid.safeParse(req.params.id).success) return reply.code(404).send({ error: 'not_found' });
    const t = await billingTenant(db, req.params.id);
    if (!t) return reply.code(404).send({ error: 'not_found' });
    const key = (await db.query('SELECT last4, status, error, failed_at, updated_at FROM tenant_ai_keys WHERE tenant_id = $1', [req.params.id])).rows[0] ?? null;
    return {
      ai_agent: t.ai_agent,
      own_key: key,
      prices: aiPrices(t),
      custom: {
        addon_cents: t.ai_custom_addon_cents, included: t.ai_custom_included, answer_cents: t.ai_custom_answer_cents === null ? null : Number(t.ai_custom_answer_cents),
        own_addon_cents: t.ai_custom_own_addon_cents, own_answer_cents: t.ai_custom_own_answer_cents === null ? null : Number(t.ai_custom_own_answer_cents), limit: t.ai_custom_limit,
      },
      usage: await aiUsage(db, req.params.id, monthRange(thisMonth()).startDate),
    };
  });

  app.delete<{ Params: { id: string } }>('/admin/tenants/:id/ai-key', async (req, reply) => {
    if (!uuid.safeParse(req.params.id).success) return reply.code(404).send({ error: 'not_found' });
    const { rowCount } = await db.query('DELETE FROM tenant_ai_keys WHERE tenant_id = $1', [req.params.id]);
    if (rowCount) await audit(db, who(req), 'ai.own_key_removed', req.params.id, null);
    return { ok: true };
  });

  app.get('/admin/credit-requests', async () => {
    const { rows } = await db.query(
      `SELECT r.*, t.name AS tenant_name, u.name AS requested_by_name, t.prepaid_balance
         FROM credit_requests r JOIN tenants t ON t.id = r.tenant_id LEFT JOIN users u ON u.id = r.requested_by
        ORDER BY (r.status = 'requested') DESC, r.created_at DESC LIMIT 200`,
    );
    return { data: rows };
  });

  app.post<{ Params: { id: string } }>('/admin/credit-requests/:id/approve', async (req, reply) => {
    if (!uuid.safeParse(req.params.id).success) return reply.code(404).send({ error: 'not_found' });
    const parsed = z.object({ price_cents: z.number().int().min(0).optional() }).safeParse(req.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request', issues: parsed.error.issues });
    const res = await approveCreditRequest(db, req.params.id, req.user?.id ?? null, parsed.data.price_cents);
    if (!res) return reply.code(409).send({ error: 'not_open' });
    const r = (await db.query('SELECT tenant_id, messages FROM credit_requests WHERE id = $1', [req.params.id])).rows[0];
    await audit(db, who(req), 'credit.approved', r.tenant_id, { id: req.params.id, messages: r.messages });
    return res;
  });

  app.post<{ Params: { id: string } }>('/admin/credit-requests/:id/reject', async (req, reply) => {
    if (!uuid.safeParse(req.params.id).success) return reply.code(404).send({ error: 'not_found' });
    const { rows } = await db.query(
      "UPDATE credit_requests SET status = 'rejected', decided_by = $2, decided_at = now() WHERE id = $1 AND status = 'requested' RETURNING tenant_id",
      [req.params.id, req.user?.id ?? null],
    );
    if (!rows[0]) return reply.code(409).send({ error: 'not_open' });
    await audit(db, who(req), 'credit.rejected', rows[0].tenant_id, { id: req.params.id });
    return { ok: true };
  });

  app.get<{ Querystring: { status?: string; tenant_id?: string } }>('/admin/invoices', async (req) => {
    const { rows } = await db.query(
      `SELECT i.id, i.number, i.kind, i.period_start, i.status, i.currency, i.total_cents, i.issued_at, i.paid_at, i.created_at,
              t.name AS tenant_name, o.name AS office_name, i.tenant_id
         FROM invoices i JOIN tenants t ON t.id = i.tenant_id LEFT JOIN offices o ON o.id = i.office_id
        WHERE ($1::text IS NULL OR i.status = $1) AND ($2::uuid IS NULL OR i.tenant_id = $2)
        ORDER BY i.created_at DESC LIMIT 500`,
      [req.query.status ?? null, uuid.safeParse(req.query.tenant_id).success ? req.query.tenant_id : null],
    );
    return { data: rows, last_month: prevMonth() };
  });

  app.get<{ Params: { id: string } }>('/admin/invoices/:id', async (req, reply) => {
    if (!uuid.safeParse(req.params.id).success) return reply.code(404).send({ error: 'not_found' });
    const { rows } = await db.query(
      `SELECT i.*, o.name AS office_name, t.name AS tenant_name, t.billing_address, t.billing_email
         FROM invoices i JOIN tenants t ON t.id = i.tenant_id LEFT JOIN offices o ON o.id = i.office_id WHERE i.id = $1`,
      [req.params.id],
    );
    if (!rows[0]) return reply.code(404).send({ error: 'not_found' });
    return { ...rows[0], meta_charges_on_invoice: await metaOnInvoice(ctx, rows[0].tenant_id, rows[0].lines) };
  });

  app.post('/admin/invoices/generate', async (req, reply) => {
    const parsed = z.object({ month: monthRe, tenant_id: uuid.optional() }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request', issues: parsed.error.issues });
    if (parsed.data.month >= thisMonth()) return reply.code(409).send({ error: 'month_not_over', message: 'Invoices are made after the month has ended.' });
    const made = await generateMonthlyInvoices(db, parsed.data.month, parsed.data.tenant_id, await metaMarkup(db, ctx.config));
    await audit(db, who(req), 'invoices.generated', parsed.data.tenant_id ?? null, { month: parsed.data.month, made });
    return { made };
  });

  /** draft -> sent -> paid, or void. A draft can still be voided and made again. */
  app.patch<{ Params: { id: string } }>('/admin/invoices/:id', async (req, reply) => {
    if (!uuid.safeParse(req.params.id).success) return reply.code(404).send({ error: 'not_found' });
    const parsed = z.object({ status: z.enum(['sent', 'paid', 'void']) }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request', issues: parsed.error.issues });
    const allowed: Record<string, string[]> = { sent: ['draft'], paid: ['sent'], void: ['draft', 'sent'] };
    const { rows } = await db.query(
      `UPDATE invoices SET status = $2,
              issued_at = CASE WHEN $2 = 'sent' THEN now() ELSE issued_at END,
              due_at = CASE WHEN $2 = 'sent' THEN now() + interval '14 days' ELSE due_at END,
              paid_at = CASE WHEN $2 = 'paid' THEN now() ELSE paid_at END
        WHERE id = $1 AND status = ANY($3) RETURNING id, tenant_id, number, status`,
      [req.params.id, parsed.data.status, allowed[parsed.data.status]],
    );
    if (!rows[0]) return reply.code(409).send({ error: 'wrong_status' });
    await audit(db, who(req), `invoice.${parsed.data.status}`, rows[0].tenant_id, { number: rows[0].number });
    return rows[0];
  });
}

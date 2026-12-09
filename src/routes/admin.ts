import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { requireAdmin } from '../auth.js';
import { CLIENT_ROLES } from '../permissions.js';
import { audit } from '../db.js';
import { generateApiKey } from '../lib/crypto.js';
import { connectWhatsApp, createOnboardingToken, syncYCloudNumbers } from '../services/onboarding.js';
import { GraphError } from '../lib/graph.js';
import { usageReport } from './account.js';
import { buildMonthlyInvoices } from '../services/billing.js';
import { createUser, DuplicateEmailError, newUserSchema } from '../services/users.js';
import { getSettings, metaMarkup, saveSettings } from '../services/settings.js';

const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);

/** Operator routes for running the platform: tenants, keys, onboarding and billing data. */
export async function adminRoutes(app: FastifyInstance, ctx: AppContext) {
  app.addHook('preHandler', requireAdmin(ctx.config.ADMIN_TOKEN, ctx.db));

  app.post('/admin/tenants', async (req, reply) => {
    const parsed = z
      .object({
        name: z.string().min(1).max(200),
        monthly_fee_cents: z.number().int().min(0).default(0),
        per_message_fee_cents: z.number().min(0).default(0),
        currency: z.string().length(3).default('USD'),
        plan_id: uuid.optional(),
        billing_mode: z.enum(['postpaid', 'prepaid']).default('postpaid'),
        first_office: z
          .object({ name: z.string().min(1).max(100), country_code: z.string().regex(/^[A-Z]{2}$/), languages: z.array(z.enum(['nl', 'en', 'pap', 'es'])).min(1) })
          .optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request', issues: parsed.error.issues });
    const b = parsed.data;
    const { rows } = await ctx.db.query(
      'INSERT INTO tenants (name, monthly_fee_cents, per_message_fee_cents, currency, plan_id, billing_mode) VALUES ($1, $2, $3, $4, $5, $6) RETURNING *',
      [b.name, b.monthly_fee_cents, b.per_message_fee_cents, b.currency.toUpperCase(), b.plan_id ?? null, b.billing_mode],
    );
    await ctx.db.query('INSERT INTO offices (tenant_id, name, country_code, languages) VALUES ($1, $2, $3, $4)', [
      rows[0].id,
      b.first_office?.name ?? 'Suriname',
      b.first_office?.country_code ?? 'SR',
      b.first_office?.languages ?? ['nl', 'en'],
    ]);
    await audit(ctx.db, 'admin', 'tenant.created', rows[0].id, b);
    return reply.code(201).send(rows[0]);
  });

  app.get('/admin/tenants', async () => {
    const { rows } = await ctx.db.query(
      `SELECT t.*, (SELECT count(*) FROM phone_numbers p WHERE p.tenant_id = t.id)::int AS phone_numbers
         FROM tenants t ORDER BY t.created_at DESC`,
    );
    return { data: rows };
  });

  app.patch<{ Params: { id: string } }>('/admin/tenants/:id', async (req, reply) => {
    if (!uuid.safeParse(req.params.id).success) return reply.code(404).send({ error: 'not_found' });
    const parsed = z
      .object({
        name: z.string().min(1).max(200).optional(),
        status: z.enum(['active', 'suspended']).optional(),
        monthly_fee_cents: z.number().int().min(0).optional(),
        per_message_fee_cents: z.number().min(0).optional(),
        ai_agent: z.boolean().optional(),
        // null: use the platform default (MESSAGING_PROVIDER).
        messaging_provider: z.enum(['meta', 'ycloud']).nullable().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request', issues: parsed.error.issues });
    const b = parsed.data;
    const { rows } = await ctx.db.query(
      `UPDATE tenants SET name = COALESCE($2, name), status = COALESCE($3, status),
              monthly_fee_cents = COALESCE($4, monthly_fee_cents), per_message_fee_cents = COALESCE($5, per_message_fee_cents),
              ai_agent = COALESCE($6, ai_agent),
              messaging_provider = CASE WHEN $7 THEN $8 ELSE messaging_provider END
        WHERE id = $1 RETURNING *`,
      [req.params.id, b.name ?? null, b.status ?? null, b.monthly_fee_cents ?? null, b.per_message_fee_cents ?? null, b.ai_agent ?? null,
       b.messaging_provider !== undefined, b.messaging_provider ?? null],
    );
    if (!rows[0]) return reply.code(404).send({ error: 'not_found' });
    await audit(ctx.db, 'admin', 'tenant.updated', req.params.id, b);
    return rows[0];
  });

  app.post<{ Params: { id: string } }>('/admin/tenants/:id/api-keys', async (req, reply) => {
    if (!uuid.safeParse(req.params.id).success) return reply.code(404).send({ error: 'not_found' });
    const parsed = z.object({ name: z.string().min(1).max(100), scopes: z.array(z.string()).optional() }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request', issues: parsed.error.issues });
    const k = generateApiKey();
    const tenant = await ctx.db.query('SELECT 1 FROM tenants WHERE id = $1', [req.params.id]);
    if (!tenant.rowCount) return reply.code(404).send({ error: 'not_found' });
    const { scopes } = parsed.data;
    const { rows } = scopes
      ? await ctx.db.query(
          'INSERT INTO api_keys (tenant_id, name, prefix, key_hash, scopes) VALUES ($1, $2, $3, $4, $5) RETURNING id, name, prefix, scopes, created_at',
          [req.params.id, parsed.data.name, k.prefix, k.hash, scopes],
        )
      : await ctx.db.query(
          'INSERT INTO api_keys (tenant_id, name, prefix, key_hash) VALUES ($1, $2, $3, $4) RETURNING id, name, prefix, scopes, created_at',
          [req.params.id, parsed.data.name, k.prefix, k.hash],
        );
    if (!rows[0]) return reply.code(404).send({ error: 'not_found' });
    await audit(ctx.db, 'admin', 'api_key.created', req.params.id, { id: rows[0].id, name: parsed.data.name });
    // The full key is only ever returned here.
    return reply.code(201).send({ ...rows[0], key: k.key });
  });

  app.delete<{ Params: { keyId: string } }>('/admin/api-keys/:keyId', async (req, reply) => {
    if (!uuid.safeParse(req.params.keyId).success) return reply.code(404).send({ error: 'not_found' });
    const { rows } = await ctx.db.query('UPDATE api_keys SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL RETURNING tenant_id', [
      req.params.keyId,
    ]);
    if (!rows[0]) return reply.code(404).send({ error: 'not_found' });
    await audit(ctx.db, 'admin', 'api_key.revoked', rows[0].tenant_id, { id: req.params.keyId });
    return reply.code(204).send();
  });

  app.get('/admin/overview', async () => {
    const month = new Date().toISOString().slice(0, 7);
    const { rows } = await ctx.db.query(
      `SELECT t.id, t.name, t.status, t.monthly_fee_cents, t.per_message_fee_cents, t.currency, t.billing_mode, t.prepaid_balance, p.name AS plan_name,
              (SELECT count(*) FROM phone_numbers p WHERE p.tenant_id = t.id)::int AS phone_numbers,
              COALESCE((SELECT count FROM usage_counters u WHERE u.tenant_id = t.id AND u.month = $1 AND u.metric = 'sent'), 0)::int AS sent,
              COALESCE((SELECT count FROM usage_counters u WHERE u.tenant_id = t.id AND u.month = $1 AND u.metric = 'inbound'), 0)::int AS inbound
         FROM tenants t LEFT JOIN plans p ON p.id = t.plan_id ORDER BY t.name`,
      [`${month}-01`],
    );
    // Fees so far: what the plan's invoice for this month would be today; older clients without a plan keep their own fees.
    for (const t of rows) {
      const inv = await buildMonthlyInvoices(ctx.db, t.id, month, await metaMarkup(ctx.db, ctx.config));
      t.fees_cents = inv.length ? inv.reduce((a, i) => a + i.total_cents, 0) : t.monthly_fee_cents + Math.round(t.sent * Number(t.per_message_fee_cents));
    }
    const revenue = rows.reduce((sum: number, t: any) => sum + (t.status === 'active' ? t.fees_cents : 0), 0);
    return { month, tenants: rows, estimated_revenue_cents: revenue };
  });

  app.get<{ Params: { id: string } }>('/admin/tenants/:id', async (req, reply) => {
    if (!uuid.safeParse(req.params.id).success) return reply.code(404).send({ error: 'not_found' });
    const [tenant, numbers, users, keys] = await Promise.all([
      ctx.db.query('SELECT * FROM tenants WHERE id = $1', [req.params.id]),
      ctx.db.query(
        `SELECT p.phone_number_id, p.display_phone, p.verified_name, p.is_default, p.created_at, w.provider
           FROM phone_numbers p JOIN waba_accounts w ON w.id = p.waba_account_id WHERE p.tenant_id = $1 ORDER BY p.created_at`,
        [req.params.id],
      ),
      ctx.db.query('SELECT id, email, name, role, disabled_at, last_login_at FROM users WHERE tenant_id = $1 ORDER BY created_at', [req.params.id]),
      ctx.db.query('SELECT id, name, prefix, last_used_at, revoked_at, created_at FROM api_keys WHERE tenant_id = $1 ORDER BY created_at DESC', [req.params.id]),
    ]);
    if (!tenant.rows[0]) return reply.code(404).send({ error: 'not_found' });
    const t = tenant.rows[0];
    return {
      tenant: { ...t, effective_provider: t.messaging_provider ?? ctx.config.MESSAGING_PROVIDER },
      phone_numbers: numbers.rows,
      users: users.rows,
      api_keys: keys.rows,
    };
  });

  /** Creates a dashboard login for a client. A password is generated and returned once if none is given. */
  app.post<{ Params: { id: string } }>('/admin/tenants/:id/users', async (req, reply) => {
    if (!uuid.safeParse(req.params.id).success) return reply.code(404).send({ error: 'not_found' });
    const parsed = newUserSchema.extend({ role: z.enum(CLIENT_ROLES).default('company_admin') }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request', issues: parsed.error.issues });
    const exists = await ctx.db.query('SELECT 1 FROM tenants WHERE id = $1', [req.params.id]);
    if (!exists.rowCount) return reply.code(404).send({ error: 'not_found' });
    try {
      const created = await createUser(ctx.db, { ...parsed.data, tenantId: req.params.id });
      await audit(ctx.db, 'admin', 'user.created', req.params.id, { id: created.user.id, role: parsed.data.role });
      return reply.code(201).send(created);
    } catch (err) {
      if (err instanceof DuplicateEmailError) return reply.code(409).send({ error: 'email_taken', message: err.message });
      throw err;
    }
  });

  /** A link the client opens to connect their WhatsApp number through Meta's Embedded Signup. */
  app.post<{ Params: { id: string } }>('/admin/tenants/:id/onboarding-link', async (req, reply) => {
    if (!uuid.safeParse(req.params.id).success) return reply.code(404).send({ error: 'not_found' });
    const token = createOnboardingToken(ctx.config.ENCRYPTION_KEY, req.params.id);
    return { url: `${ctx.config.PUBLIC_BASE_URL}/onboarding?token=${encodeURIComponent(token)}`, expires_in_days: 7 };
  });

  /** Manual connect, when the operator runs Embedded Signup on the client's behalf. */
  app.post<{ Params: { id: string } }>('/admin/tenants/:id/whatsapp', async (req, reply) => {
    if (!uuid.safeParse(req.params.id).success) return reply.code(404).send({ error: 'not_found' });
    const parsed = connectSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request', issues: parsed.error.issues });
    return connectWhatsApp(ctx, req.params.id, parsed.data, 'admin');
  });

  /** Pulls a YCloud company's numbers again, for example after it added a number in Meta. */
  app.post<{ Params: { id: string } }>('/admin/tenants/:id/ycloud/sync-numbers', async (req, reply) => {
    if (!uuid.safeParse(req.params.id).success) return reply.code(404).send({ error: 'not_found' });
    if (!ctx.ycloud) return reply.code(409).send({ error: 'ycloud_not_configured', message: 'Set YCLOUD_API_KEY on the server first.' });
    try {
      return { synced: await syncYCloudNumbers(ctx, req.params.id) };
    } catch (err) {
      if (err instanceof GraphError) return reply.code(502).send({ error: 'ycloud_error', message: err.message });
      throw err;
    }
  });

  /** Lucelence's prepaid YCloud balance, from which Meta's charges are paid. */
  app.get('/admin/ycloud/balance', async (_req, reply) => {
    if (!ctx.ycloud) return { configured: false };
    try {
      const b = await ctx.ycloud.balance();
      const threshold = (await getSettings(ctx.db, ctx.config)).ycloud_low_balance_usd;
      return { configured: true, amount: b.amount, currency: b.currency, low: b.amount < threshold, threshold };
    } catch (err) {
      if (err instanceof GraphError) return reply.code(502).send({ configured: true, error: 'ycloud_error', message: err.message });
      throw err;
    }
  });

  /** Lucelence-wide settings: margin on Meta's charges and the low YCloud balance warning. */
  app.get('/admin/settings', async () => getSettings(ctx.db, ctx.config));
  app.put('/admin/settings', async (req, reply) => {
    const parsed = z
      .object({ meta_markup_pct: z.number().min(0).max(100).optional(), ycloud_low_balance_usd: z.number().min(0).max(100000).optional() })
      .strict()
      .safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request', issues: parsed.error.issues });
    const by = req.user ? `user:${req.user.id}` : 'admin';
    const before = await getSettings(ctx.db, ctx.config);
    await saveSettings(ctx.db, parsed.data, by);
    await audit(ctx.db, by, 'settings.updated', null, { before, after: parsed.data });
    return getSettings(ctx.db, ctx.config);
  });

  app.get<{ Params: { id: string }; Querystring: { month?: string } }>('/admin/tenants/:id/usage', async (req, reply) => {
    if (!uuid.safeParse(req.params.id).success) return reply.code(404).send({ error: 'not_found' });
    const month = req.query.month ?? new Date().toISOString().slice(0, 7);
    return usageReport(ctx, req.params.id, month);
  });
}

export const connectSchema = z.object({
  code: z.string().min(1),
  waba_id: z.string().regex(/^\d+$/),
  phone_number_id: z.string().regex(/^\d+$/),
  pin: z.string().regex(/^\d{6}$/).optional(),
});

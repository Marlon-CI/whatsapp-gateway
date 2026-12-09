import { buildMonthlyInvoices } from '../services/billing.js';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { requireApiKey } from '../auth.js';
import { generateSecret } from '../lib/crypto.js';
import { audit } from '../db.js';
import { metaMarkup } from '../services/settings.js';

export function webhookUrlSchema(production: boolean) {
  return z
    .string()
    .url()
    .refine((u) => !production || u.startsWith('https://'), 'webhook URL must use https');
}

export async function accountRoutes(app: FastifyInstance, ctx: AppContext) {
  const production = ctx.config.NODE_ENV === 'production';

  app.get('/v1/webhook-endpoint', { preHandler: requireApiKey(ctx.db, 'webhooks:write') }, async (req) => {
    const { rows } = await ctx.db.query('SELECT url, enabled, updated_at FROM webhook_endpoints WHERE tenant_id = $1', [req.tenantId]);
    return rows[0] ?? { url: null };
  });

  /** Sets the URL the gateway forwards events to. The signing secret is returned when created or rotated. */
  app.put('/v1/webhook-endpoint', { preHandler: requireApiKey(ctx.db, 'webhooks:write') }, async (req, reply) => {
    const parsed = z
      .object({ url: webhookUrlSchema(production), enabled: z.boolean().default(true), rotate_secret: z.boolean().default(false) })
      .safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request', issues: parsed.error.issues });
    const { url, enabled, rotate_secret } = parsed.data;
    const existing = await ctx.db.query('SELECT 1 FROM webhook_endpoints WHERE tenant_id = $1', [req.tenantId]);
    const secret = !existing.rowCount || rotate_secret ? generateSecret() : null;
    await ctx.db.query(
      `INSERT INTO webhook_endpoints (tenant_id, url, secret, enabled) VALUES ($1, $2, $3, $4)
       ON CONFLICT (tenant_id) DO UPDATE SET url = EXCLUDED.url, enabled = EXCLUDED.enabled, updated_at = now(),
         secret = COALESCE($5, webhook_endpoints.secret)`,
      [req.tenantId, url, secret ?? generateSecret(), enabled, secret],
    );
    await audit(ctx.db, 'api_key', 'webhook_endpoint.updated', req.tenantId!, { url, rotated: Boolean(secret) });
    return { url, enabled, ...(secret ? { secret } : {}) };
  });

  app.get<{ Querystring: { month?: string } }>('/v1/usage', { preHandler: requireApiKey(ctx.db, 'usage:read') }, async (req, reply) => {
    const month = req.query.month ?? new Date().toISOString().slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(month)) return reply.code(400).send({ error: 'month must be YYYY-MM' });
    return usageReport(ctx, req.tenantId!, month);
  });
}

export async function usageReport(ctx: AppContext, tenantId: string, month: string) {
  const [counters, tenant] = await Promise.all([
    ctx.db.query<{ metric: string; count: string }>('SELECT metric, count FROM usage_counters WHERE tenant_id = $1 AND month = $2', [
      tenantId,
      `${month}-01`,
    ]),
    ctx.db.query<{ monthly_fee_cents: number; per_message_fee_cents: string; currency: string }>(
      'SELECT monthly_fee_cents, per_message_fee_cents, currency FROM tenants WHERE id = $1',
      [tenantId],
    ),
  ]);
  const metrics = Object.fromEntries(counters.rows.map((r) => [r.metric, Number(r.count)]));
  const t = tenant.rows[0]!;
  const sent = metrics.sent ?? 0;
  const messageFees = Math.round(sent * Number(t.per_message_fee_cents));
  // With a plan, the fees are what the plan's invoice for this month would be today.
  const planInvoices = await buildMonthlyInvoices(ctx.db, tenantId, month, await metaMarkup(ctx.db, ctx.config));
  if (planInvoices.length) {
    const lines = planInvoices.flatMap((i) => i.lines);
    return {
      month,
      metrics,
      gateway_fees: {
        currency: t.currency,
        monthly_fee_cents: 0,
        messages_sent: sent,
        per_message_fee_cents: 0,
        message_fees_cents: 0,
        total_cents: planInvoices.reduce((a, i) => a + i.total_cents, 0),
        lines,
      },
      note: 'WhatsApp message charges are billed to you directly by Meta and are not included in gateway_fees.',
    };
  }
  return {
    month,
    metrics,
    gateway_fees: {
      currency: t.currency,
      monthly_fee_cents: t.monthly_fee_cents,
      messages_sent: sent,
      per_message_fee_cents: Number(t.per_message_fee_cents),
      message_fees_cents: messageFees,
      total_cents: t.monthly_fee_cents + messageFees,
    },
    note: 'WhatsApp message charges are billed to you directly by Meta and are not included in gateway_fees.',
  };
}

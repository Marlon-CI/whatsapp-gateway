import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { requireAdmin } from '../auth.js';
import { audit } from '../db.js';
import { generateApiKey } from '../lib/crypto.js';
import { connectWhatsApp, createOnboardingToken } from '../services/onboarding.js';
import { usageReport } from './account.js';

const uuid = z.string().uuid();

/** Operator routes for running the platform: tenants, keys, onboarding and billing data. */
export async function adminRoutes(app: FastifyInstance, ctx: AppContext) {
  app.addHook('preHandler', requireAdmin(ctx.config.ADMIN_TOKEN));

  app.post('/admin/tenants', async (req, reply) => {
    const parsed = z
      .object({
        name: z.string().min(1).max(200),
        monthly_fee_cents: z.number().int().min(0).default(0),
        per_message_fee_cents: z.number().min(0).default(0),
        currency: z.string().length(3).default('USD'),
      })
      .safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request', issues: parsed.error.issues });
    const b = parsed.data;
    const { rows } = await ctx.db.query(
      'INSERT INTO tenants (name, monthly_fee_cents, per_message_fee_cents, currency) VALUES ($1, $2, $3, $4) RETURNING *',
      [b.name, b.monthly_fee_cents, b.per_message_fee_cents, b.currency.toUpperCase()],
    );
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
      })
      .safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request', issues: parsed.error.issues });
    const b = parsed.data;
    const { rows } = await ctx.db.query(
      `UPDATE tenants SET name = COALESCE($2, name), status = COALESCE($3, status),
              monthly_fee_cents = COALESCE($4, monthly_fee_cents), per_message_fee_cents = COALESCE($5, per_message_fee_cents)
        WHERE id = $1 RETURNING *`,
      [req.params.id, b.name ?? null, b.status ?? null, b.monthly_fee_cents ?? null, b.per_message_fee_cents ?? null],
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

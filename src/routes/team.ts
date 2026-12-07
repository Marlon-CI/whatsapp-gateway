import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { requireTenant } from '../auth.js';
import { audit } from '../db.js';
import { generateApiKey } from '../lib/crypto.js';
import { destroyUserSessions } from '../sessions.js';
import { createUser, DuplicateEmailError, newUserSchema } from '../services/users.js';
import { usageReport } from './account.js';

const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
const actor = (req: { user?: { id: string } }) => (req.user ? `user:${req.user.id}` : 'api_key');

/** Client self-service used by the dashboard: overview, numbers, API keys and team members. */
export async function teamRoutes(app: FastifyInstance, ctx: AppContext) {
  app.get('/v1/overview', { preHandler: requireTenant(ctx.db, 'usage:read') }, async (req) => {
    const tenantId = req.tenantId!;
    const [tenant, numbers, daily, usage] = await Promise.all([
      ctx.db.query('SELECT id, name, status, currency FROM tenants WHERE id = $1', [tenantId]),
      ctx.db.query('SELECT phone_number_id, display_phone, verified_name, is_default FROM phone_numbers WHERE tenant_id = $1 ORDER BY created_at', [tenantId]),
      ctx.db.query<{ day: string; direction: string; count: string }>(
        `SELECT to_char(date_trunc('day', created_at), 'YYYY-MM-DD') AS day, direction, count(*)
           FROM messages WHERE tenant_id = $1 AND created_at > now() - interval '14 days'
          GROUP BY 1, 2 ORDER BY 1`,
        [tenantId],
      ),
      usageReport(ctx, tenantId, new Date().toISOString().slice(0, 7)),
    ]);
    return {
      tenant: tenant.rows[0],
      phone_numbers: numbers.rows,
      daily: daily.rows.map((r) => ({ day: r.day, direction: r.direction, count: Number(r.count) })),
      usage,
    };
  });

  app.get('/v1/api-keys', { preHandler: requireTenant(ctx.db, 'keys:manage') }, async (req) => {
    const { rows } = await ctx.db.query(
      'SELECT id, name, prefix, scopes, last_used_at, revoked_at, created_at FROM api_keys WHERE tenant_id = $1 ORDER BY created_at DESC',
      [req.tenantId],
    );
    return { data: rows };
  });

  app.post('/v1/api-keys', { preHandler: requireTenant(ctx.db, 'keys:manage') }, async (req, reply) => {
    const parsed = z.object({ name: z.string().min(1).max(100) }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request', issues: parsed.error.issues });
    const k = generateApiKey();
    const { rows } = await ctx.db.query(
      'INSERT INTO api_keys (tenant_id, name, prefix, key_hash) VALUES ($1, $2, $3, $4) RETURNING id, name, prefix, scopes, created_at',
      [req.tenantId, parsed.data.name, k.prefix, k.hash],
    );
    await audit(ctx.db, actor(req), 'api_key.created', req.tenantId!, { id: rows[0].id, name: parsed.data.name });
    return reply.code(201).send({ ...rows[0], key: k.key });
  });

  app.delete<{ Params: { id: string } }>('/v1/api-keys/:id', { preHandler: requireTenant(ctx.db, 'keys:manage') }, async (req, reply) => {
    if (!uuid.safeParse(req.params.id).success) return reply.code(404).send({ error: 'not_found' });
    const { rowCount } = await ctx.db.query('UPDATE api_keys SET revoked_at = now() WHERE id = $1 AND tenant_id = $2 AND revoked_at IS NULL', [
      req.params.id,
      req.tenantId,
    ]);
    if (!rowCount) return reply.code(404).send({ error: 'not_found' });
    await audit(ctx.db, actor(req), 'api_key.revoked', req.tenantId!, { id: req.params.id });
    return reply.code(204).send();
  });

  app.get('/v1/users', { preHandler: requireTenant(ctx.db, 'users:manage') }, async (req) => {
    const { rows } = await ctx.db.query(
      'SELECT id, email, name, role, disabled_at, last_login_at, created_at FROM users WHERE tenant_id = $1 ORDER BY created_at',
      [req.tenantId],
    );
    return { data: rows };
  });

  app.post('/v1/users', { preHandler: requireTenant(ctx.db, 'users:manage') }, async (req, reply) => {
    const parsed = newUserSchema.extend({ role: z.enum(['owner', 'agent']).default('agent') }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request', issues: parsed.error.issues });
    try {
      const created = await createUser(ctx.db, { ...parsed.data, tenantId: req.tenantId! });
      await audit(ctx.db, actor(req), 'user.created', req.tenantId!, { id: created.user.id, role: parsed.data.role });
      return reply.code(201).send(created);
    } catch (err) {
      if (err instanceof DuplicateEmailError) return reply.code(409).send({ error: 'email_taken', message: err.message });
      throw err;
    }
  });

  /** Disables or re-enables a team member. Owners cannot disable themselves. */
  app.patch<{ Params: { id: string } }>('/v1/users/:id', { preHandler: requireTenant(ctx.db, 'users:manage') }, async (req, reply) => {
    if (!uuid.safeParse(req.params.id).success) return reply.code(404).send({ error: 'not_found' });
    const parsed = z.object({ disabled: z.boolean() }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request' });
    if (req.user?.id === req.params.id) return reply.code(400).send({ error: 'cannot_disable_self' });
    const { rowCount } = await ctx.db.query(
      `UPDATE users SET disabled_at = CASE WHEN $3 THEN now() ELSE NULL END WHERE id = $1 AND tenant_id = $2`,
      [req.params.id, req.tenantId, parsed.data.disabled],
    );
    if (!rowCount) return reply.code(404).send({ error: 'not_found' });
    if (parsed.data.disabled) await destroyUserSessions(ctx.db, req.params.id);
    await audit(ctx.db, actor(req), parsed.data.disabled ? 'user.disabled' : 'user.enabled', req.tenantId!, { id: req.params.id });
    return { ok: true };
  });
}

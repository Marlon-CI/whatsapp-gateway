import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { requireTenant } from '../auth.js';
import { audit } from '../db.js';
import { generateApiKey } from '../lib/crypto.js';
import { destroyUserSessions } from '../sessions.js';
import { createUser, DuplicateEmailError, newUserSchema } from '../services/users.js';
import { usageReport } from './account.js';
import { buildMonthlyInvoices } from '../services/billing.js';
import { officeScope } from './org.js';
import { CLIENT_ROLES, effectivePermissions } from '../permissions.js';
import { metaMarkup } from '../services/settings.js';

const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
const actor = (req: { user?: { id: string } }) => (req.user ? `user:${req.user.id}` : 'api_key');

/** Client self-service used by the dashboard: overview, numbers, API keys and team members. */
export async function teamRoutes(app: FastifyInstance, ctx: AppContext) {
  app.get('/v1/overview', { preHandler: requireTenant(ctx.db, 'usage:read') }, async (req) => {
    const tenantId = req.tenantId!;
    // People tied to an office (country) see only that office's numbers and messages.
    const office = officeScope(req);
    const month = new Date().toISOString().slice(0, 7);
    const inOffice = `($2::uuid IS NULL OR phone_number_id IN (SELECT phone_number_id FROM phone_numbers WHERE office_id = $2))`;
    const [tenant, numbers, daily, usage, officeMetrics] = await Promise.all([
      ctx.db.query('SELECT id, name, status, currency FROM tenants WHERE id = $1', [tenantId]),
      ctx.db.query(
        'SELECT phone_number_id, display_phone, verified_name, is_default FROM phone_numbers WHERE tenant_id = $1 AND ($2::uuid IS NULL OR office_id = $2) ORDER BY created_at',
        [tenantId, office],
      ),
      ctx.db.query<{ day: string; direction: string; count: string }>(
        `SELECT to_char(date_trunc('day', created_at), 'YYYY-MM-DD') AS day, direction, count(*)
           FROM messages WHERE tenant_id = $1 AND created_at > now() - interval '14 days' AND ${inOffice}
          GROUP BY 1, 2 ORDER BY 1`,
        [tenantId, office],
      ),
      usageReport(ctx, tenantId, month),
      office
        ? ctx.db.query<{ sent: number; delivered: number; inbound: number; failed: number }>(
            `SELECT count(*) FILTER (WHERE direction = 'outbound' AND status <> 'failed')::int AS sent,
                    count(*) FILTER (WHERE direction = 'outbound' AND status IN ('delivered', 'read'))::int AS delivered,
                    count(*) FILTER (WHERE direction = 'inbound')::int AS inbound,
                    count(*) FILTER (WHERE direction = 'outbound' AND status = 'failed')::int AS failed
               FROM messages WHERE tenant_id = $1 AND created_at >= date_trunc('month', now()) AND ${inOffice}`,
            [tenantId, office],
          )
        : null,
    ]);
    // Only company admins (billing.view) see the bill. An office admin sees it only when the office has its own invoice.
    let fees: unknown = null;
    let billNote: string | null = null;
    if (req.user?.permissions.includes('billing.view')) {
      if (!office) fees = usage.gateway_fees;
      else {
        const own = (await buildMonthlyInvoices(ctx.db, tenantId, month, await metaMarkup(ctx.db, ctx.config))).find((i) => i.office_id === office);
        if (own) fees = { currency: usage.gateway_fees.currency, monthly_fee_cents: 0, message_fees_cents: 0, per_message_fee_cents: 0, total_cents: own.total_cents, lines: own.lines };
        else billNote = 'Your office is on the group invoice. Your group admin sees the bill.';
      }
    }
    const metrics = officeMetrics ? { ...officeMetrics.rows[0] } : usage.metrics;
    return {
      tenant: tenant.rows[0],
      phone_numbers: numbers.rows,
      daily: daily.rows.map((r) => ({ day: r.day, direction: r.direction, count: Number(r.count) })),
      usage: { month: usage.month, metrics, gateway_fees: fees },
      bill_note: billNote,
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
      `SELECT u.id, u.email, u.name, u.role, u.office_id, u.permissions AS overrides, u.locale, u.disabled_at, u.last_login_at, u.created_at,
              coalesce((SELECT array_agg(ud.department_id) FROM user_departments ud WHERE ud.user_id = u.id), '{}') AS department_ids
         FROM users u WHERE u.tenant_id = $1 AND ($2::uuid IS NULL OR u.office_id = $2) ORDER BY u.created_at`,
      [req.tenantId, officeScope(req)],
    );
    return { data: rows.map((r) => ({ ...r, permissions: effectivePermissions(r.role, r.overrides) })) };
  });

  const memberSchema = z.object({
    role: z.enum(CLIENT_ROLES),
    office_id: uuid.nullable(),
    department_ids: z.array(uuid).max(50),
    permissions: z.record(z.string(), z.boolean()),
    name: z.string().min(1).max(200),
  });

  /** Checks that the office and departments belong to the company and to the editor's own office. */
  async function checkPlacement(req: FastifyRequest, officeId: string | null | undefined, departmentIds: string[] | undefined) {
    const scope = officeScope(req);
    if (scope && officeId !== undefined && officeId !== scope) return 'other_office';
    if (officeId) {
      const o = await ctx.db.query('SELECT 1 FROM offices WHERE id = $1 AND tenant_id = $2', [officeId, req.tenantId]);
      if (!o.rowCount) return 'unknown_office';
    }
    if (departmentIds?.length) {
      const d = await ctx.db.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM departments WHERE tenant_id = $1 AND id = ANY($2::uuid[])
            AND ($3::uuid IS NULL OR office_id = $3)`,
        [req.tenantId, departmentIds, officeId ?? scope],
      );
      if (d.rows[0]!.n !== new Set(departmentIds).size) return 'unknown_department';
    }
    return null;
  }

  async function setDepartments(userId: string, ids: string[]) {
    await ctx.db.query('DELETE FROM user_departments WHERE user_id = $1', [userId]);
    if (ids.length) {
      await ctx.db.query('INSERT INTO user_departments (user_id, department_id) SELECT $1, unnest($2::uuid[]) ON CONFLICT DO NOTHING', [userId, ids]);
    }
  }

  app.post('/v1/users', { preHandler: requireTenant(ctx.db, 'users:manage') }, async (req, reply) => {
    const parsed = newUserSchema
      .extend(memberSchema.omit({ name: true }).partial().shape)
      .safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request', issues: parsed.error.issues });
    const b = parsed.data;
    const role = b.role ?? 'company_user';
    const officeId = officeScope(req) ?? b.office_id ?? null;
    const bad = await checkPlacement(req, officeId, b.department_ids);
    if (bad) return reply.code(400).send({ error: bad });
    try {
      const created = await createUser(ctx.db, { email: b.email, name: b.name, password: b.password, role, tenantId: req.tenantId!, officeId });
      if (b.permissions) await ctx.db.query('UPDATE users SET permissions = $2 WHERE id = $1', [created.user.id, b.permissions]);
      if (b.department_ids) await setDepartments(created.user.id, b.department_ids);
      await audit(ctx.db, actor(req), 'user.created', req.tenantId!, { id: created.user.id, role, office_id: officeId });
      return reply.code(201).send(created);
    } catch (err) {
      if (err instanceof DuplicateEmailError) return reply.code(409).send({ error: 'email_taken', message: err.message });
      throw err;
    }
  });

  /** Changes a team member: role, office, departments, single permissions, or disables them. Nobody can change themselves here. */
  app.patch<{ Params: { id: string } }>('/v1/users/:id', { preHandler: requireTenant(ctx.db, 'users:manage') }, async (req, reply) => {
    if (!uuid.safeParse(req.params.id).success) return reply.code(404).send({ error: 'not_found' });
    const parsed = memberSchema.partial().extend({ disabled: z.boolean().optional() }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request', issues: parsed.error.issues });
    if (req.user?.id === req.params.id) return reply.code(400).send({ error: 'cannot_change_self' });
    const b = parsed.data;
    const current = await ctx.db.query<{ office_id: string | null }>(
      'SELECT office_id FROM users WHERE id = $1 AND tenant_id = $2 AND ($3::uuid IS NULL OR office_id = $3)',
      [req.params.id, req.tenantId, officeScope(req)],
    );
    if (!current.rows[0]) return reply.code(404).send({ error: 'not_found' });
    const officeId = b.office_id !== undefined ? b.office_id : current.rows[0].office_id;
    const bad = await checkPlacement(req, b.office_id, b.department_ids?.length ? b.department_ids : undefined);
    if (bad) return reply.code(400).send({ error: bad });
    if (b.department_ids && officeId) {
      const ok = await checkPlacement(req, officeId, b.department_ids);
      if (ok) return reply.code(400).send({ error: ok });
    }
    await ctx.db.query(
      `UPDATE users SET role = coalesce($3, role), office_id = CASE WHEN $4 THEN $5::uuid ELSE office_id END,
              permissions = coalesce($6, permissions), name = coalesce($7, name),
              disabled_at = CASE WHEN $8::boolean IS NULL THEN disabled_at WHEN $8 THEN now() ELSE NULL END
        WHERE id = $1 AND tenant_id = $2`,
      [req.params.id, req.tenantId, b.role ?? null, b.office_id !== undefined, b.office_id ?? null, b.permissions ?? null, b.name ?? null, b.disabled ?? null],
    );
    if (b.department_ids) await setDepartments(req.params.id, b.department_ids);
    if (b.disabled || b.role || b.permissions || b.office_id !== undefined) await destroyUserSessions(ctx.db, req.params.id);
    const action = b.disabled === true ? 'user.disabled' : b.disabled === false ? 'user.enabled' : 'user.updated';
    await audit(ctx.db, actor(req), action, req.tenantId!, { id: req.params.id, ...b });
    return { ok: true };
  });
}

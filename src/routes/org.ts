import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { requireTenant } from '../auth.js';
import { audit } from '../db.js';
import { CLIENT_ROLES, PERMISSIONS, ROLE_DEFAULTS } from '../permissions.js';
import { createOnboardingToken } from '../services/onboarding.js';

const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
const actor = (req: FastifyRequest) => (req.user ? `user:${req.user.id}` : 'api_key');
export const LANGUAGES = ['nl', 'en', 'pap', 'es'] as const;

const officeSchema = z.object({
  name: z.string().trim().min(1).max(100),
  country_code: z.string().regex(/^[A-Z]{2}$/),
  languages: z.array(z.enum(LANGUAGES)).min(1).max(4),
  billing: z.enum(['group', 'own']).default('group'),
});

/** A user tied to one office only sees and changes that office. Group admins (office_id NULL) see all. */
export function officeScope(req: FastifyRequest): string | null {
  return req.user?.office_id ?? null;
}

const pgCode = (err: unknown) => (err as { code?: string }).code;
const conflict = (reply: FastifyReply, err: unknown) => {
  if (pgCode(err) === '23505') return reply.code(409).send({ error: 'name_taken', message: 'That name is already used' });
  throw err;
};

/** Offices (one per country), departments, the permission catalogue and the audit trail. */
export async function orgRoutes(app: FastifyInstance, ctx: AppContext) {
  const db = ctx.db;

  app.get('/v1/permissions', { preHandler: requireTenant(db, 'org:read') }, async () => ({
    permissions: PERMISSIONS,
    roles: CLIENT_ROLES,
    defaults: ROLE_DEFAULTS,
    languages: LANGUAGES,
  }));

  app.get('/v1/offices', { preHandler: requireTenant(db, 'org:read') }, async (req) => {
    const scope = officeScope(req);
    const { rows } = await db.query(
      `SELECT o.id, o.name, o.country_code, o.languages, o.billing, o.created_at,
              (SELECT count(*) FROM departments d WHERE d.office_id = o.id)::int AS departments,
              (SELECT count(*) FROM users u WHERE u.office_id = o.id AND u.disabled_at IS NULL)::int AS users,
              (SELECT coalesce(json_agg(json_build_object('phone_number_id', p.phone_number_id, 'display_phone', p.display_phone, 'verified_name', p.verified_name, 'coexistence', p.coexistence, 'default_department_id', p.default_department_id)), '[]')
                 FROM phone_numbers p WHERE p.office_id = o.id) AS phone_numbers,
              (SELECT count(*) FROM messages m JOIN phone_numbers p ON p.phone_number_id = m.phone_number_id
                WHERE p.office_id = o.id AND m.direction = 'outbound' AND m.created_at >= date_trunc('month', now()))::int AS sent_this_month
         FROM offices o WHERE o.tenant_id = $1 AND ($2::uuid IS NULL OR o.id = $2) ORDER BY o.created_at`,
      [req.tenantId, scope],
    );
    return { data: rows };
  });

  app.post('/v1/offices', { preHandler: requireTenant(db, 'offices:manage') }, async (req, reply) => {
    if (officeScope(req)) return reply.code(403).send({ error: 'group_admin_only' });
    const plan = (await db.query<{ name: string; multi_country: boolean }>('SELECT p.name, p.multi_country FROM tenants t JOIN plans p ON p.id = t.plan_id WHERE t.id = $1', [req.tenantId])).rows[0];
    if (plan && !plan.multi_country) {
      const n = (await db.query<{ n: number }>('SELECT count(*)::int AS n FROM offices WHERE tenant_id = $1', [req.tenantId])).rows[0]!.n;
      if (n >= 1) return reply.code(409).send({ error: 'plan_limit', message: `More offices need the Enterprise plan. Your plan is ${plan.name}.` });
    }
    const parsed = officeSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request', issues: parsed.error.issues });
    const o = parsed.data;
    try {
      const { rows } = await db.query(
        'INSERT INTO offices (tenant_id, name, country_code, languages, billing) VALUES ($1, $2, $3, $4, $5) RETURNING *',
        [req.tenantId, o.name, o.country_code, o.languages, o.billing],
      );
      await audit(db, actor(req), 'office.created', req.tenantId!, { id: rows[0].id, ...o });
      return reply.code(201).send(rows[0]);
    } catch (err) {
      return conflict(reply, err);
    }
  });

  app.patch<{ Params: { id: string } }>('/v1/offices/:id', { preHandler: requireTenant(db, 'offices:manage') }, async (req, reply) => {
    if (!uuid.safeParse(req.params.id).success) return reply.code(404).send({ error: 'not_found' });
    const scope = officeScope(req);
    if (scope && scope !== req.params.id) return reply.code(404).send({ error: 'not_found' });
    const parsed = officeSchema.partial().safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request', issues: parsed.error.issues });
    const o = parsed.data;
    try {
      const { rows } = await db.query(
        `UPDATE offices SET name = coalesce($3, name), country_code = coalesce($4, country_code),
                languages = coalesce($5, languages), billing = coalesce($6, billing)
          WHERE id = $1 AND tenant_id = $2 RETURNING *`,
        [req.params.id, req.tenantId, o.name ?? null, o.country_code ?? null, o.languages ?? null, o.billing ?? null],
      );
      if (!rows[0]) return reply.code(404).send({ error: 'not_found' });
      await audit(db, actor(req), 'office.updated', req.tenantId!, { id: req.params.id, ...o });
      return rows[0];
    } catch (err) {
      return conflict(reply, err);
    }
  });

  app.delete<{ Params: { id: string } }>('/v1/offices/:id', { preHandler: requireTenant(db, 'offices:manage') }, async (req, reply) => {
    if (!uuid.safeParse(req.params.id).success) return reply.code(404).send({ error: 'not_found' });
    if (officeScope(req)) return reply.code(403).send({ error: 'group_admin_only' });
    const busy = await db.query('SELECT 1 FROM phone_numbers WHERE office_id = $1 LIMIT 1', [req.params.id]);
    if (busy.rowCount) return reply.code(409).send({ error: 'office_has_numbers', message: 'Move or remove the office’s WhatsApp numbers first' });
    const count = await db.query('SELECT count(*)::int AS n FROM offices WHERE tenant_id = $1', [req.tenantId]);
    if (count.rows[0].n <= 1) return reply.code(409).send({ error: 'last_office', message: 'A company needs at least one office' });
    const { rowCount } = await db.query('DELETE FROM offices WHERE id = $1 AND tenant_id = $2', [req.params.id, req.tenantId]);
    if (!rowCount) return reply.code(404).send({ error: 'not_found' });
    await audit(db, actor(req), 'office.deleted', req.tenantId!, { id: req.params.id });
    return reply.code(204).send();
  });

  app.get<{ Querystring: { office_id?: string } }>('/v1/departments', { preHandler: requireTenant(db, 'org:read') }, async (req) => {
    const office = officeScope(req) ?? (uuid.safeParse(req.query.office_id).success ? req.query.office_id! : null);
    const { rows } = await db.query(
      `SELECT d.id, d.name, d.office_id, o.name AS office_name,
              (SELECT count(*) FROM user_departments ud JOIN users u ON u.id = ud.user_id
                WHERE ud.department_id = d.id AND u.disabled_at IS NULL)::int AS users
         FROM departments d JOIN offices o ON o.id = d.office_id
        WHERE d.tenant_id = $1 AND ($2::uuid IS NULL OR d.office_id = $2) ORDER BY o.created_at, d.name`,
      [req.tenantId, office],
    );
    return { data: rows };
  });

  app.post('/v1/departments', { preHandler: requireTenant(db, 'users:manage') }, async (req, reply) => {
    const parsed = z.object({ name: z.string().trim().min(1).max(100), office_id: uuid }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request', issues: parsed.error.issues });
    const scope = officeScope(req);
    if (scope && scope !== parsed.data.office_id) return reply.code(403).send({ error: 'other_office' });
    const office = await db.query('SELECT 1 FROM offices WHERE id = $1 AND tenant_id = $2', [parsed.data.office_id, req.tenantId]);
    if (!office.rowCount) return reply.code(400).send({ error: 'unknown_office' });
    try {
      const { rows } = await db.query('INSERT INTO departments (tenant_id, office_id, name) VALUES ($1, $2, $3) RETURNING *', [
        req.tenantId,
        parsed.data.office_id,
        parsed.data.name,
      ]);
      await audit(db, actor(req), 'department.created', req.tenantId!, { id: rows[0].id, ...parsed.data });
      return reply.code(201).send(rows[0]);
    } catch (err) {
      return conflict(reply, err);
    }
  });

  app.patch<{ Params: { id: string } }>('/v1/departments/:id', { preHandler: requireTenant(db, 'users:manage') }, async (req, reply) => {
    if (!uuid.safeParse(req.params.id).success) return reply.code(404).send({ error: 'not_found' });
    const parsed = z.object({ name: z.string().trim().min(1).max(100) }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request' });
    try {
      const { rows } = await db.query(
        `UPDATE departments SET name = $3 WHERE id = $1 AND tenant_id = $2 AND ($4::uuid IS NULL OR office_id = $4) RETURNING *`,
        [req.params.id, req.tenantId, parsed.data.name, officeScope(req)],
      );
      if (!rows[0]) return reply.code(404).send({ error: 'not_found' });
      await audit(db, actor(req), 'department.renamed', req.tenantId!, { id: req.params.id, name: parsed.data.name });
      return rows[0];
    } catch (err) {
      return conflict(reply, err);
    }
  });

  app.delete<{ Params: { id: string } }>('/v1/departments/:id', { preHandler: requireTenant(db, 'users:manage') }, async (req, reply) => {
    if (!uuid.safeParse(req.params.id).success) return reply.code(404).send({ error: 'not_found' });
    const { rowCount } = await db.query('DELETE FROM departments WHERE id = $1 AND tenant_id = $2 AND ($3::uuid IS NULL OR office_id = $3)', [
      req.params.id,
      req.tenantId,
      officeScope(req),
    ]);
    if (!rowCount) return reply.code(404).send({ error: 'not_found' });
    await audit(db, actor(req), 'department.deleted', req.tenantId!, { id: req.params.id });
    return reply.code(204).send();
  });

  /** A one-day link that opens Meta's Embedded Signup for this company, for the "Set up WhatsApp" screen. */
  app.post('/v1/onboarding-link', { preHandler: requireTenant(db, 'offices:manage') }, async (req) => {
    // An office admin's link puts the new number in their own office.
    const token = createOnboardingToken(ctx.config.ENCRYPTION_KEY, req.tenantId!, 24 * 3600, Date.now(), officeScope(req));
    await audit(db, actor(req), 'onboarding_link.created', req.tenantId!, null);
    return { url: `${ctx.config.PUBLIC_BASE_URL}/onboarding?token=${encodeURIComponent(token)}`, expires_in_hours: 24 };
  });

  /** Moves a WhatsApp number to another office of the same company. */
  /** Move a number to another office, set the department new chats go to, or mark it as shared with the Business app. */
  app.patch<{ Params: { id: string } }>('/v1/phone-numbers/:id', { preHandler: requireTenant(db, 'offices:manage') }, async (req, reply) => {
    const parsed = z
      .object({ office_id: uuid.optional(), default_department_id: uuid.nullable().optional(), coexistence: z.boolean().optional() })
      .refine((b) => Object.keys(b).length > 0)
      .safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request' });
    const b = parsed.data;
    const scope = officeScope(req);
    if (scope && b.office_id && b.office_id !== scope) return reply.code(403).send({ error: 'group_admin_only' });
    const { rowCount } = await db.query(
      `UPDATE phone_numbers SET
          office_id = COALESCE($3, office_id),
          default_department_id = CASE WHEN $5 THEN $4 ELSE default_department_id END,
          coexistence = COALESCE($6, coexistence)
        WHERE phone_number_id = $1 AND tenant_id = $2
          AND ($7::uuid IS NULL OR office_id = $7)
          AND ($3::uuid IS NULL OR EXISTS (SELECT 1 FROM offices WHERE id = $3 AND tenant_id = $2))
          AND ($4::uuid IS NULL OR EXISTS (SELECT 1 FROM departments WHERE id = $4 AND tenant_id = $2))`,
      [req.params.id, req.tenantId, b.office_id ?? null, b.default_department_id ?? null, b.default_department_id !== undefined, b.coexistence ?? null, scope],
    );
    if (!rowCount) return reply.code(404).send({ error: 'not_found' });
    await audit(db, actor(req), 'phone_number.updated', req.tenantId!, { phone_number_id: req.params.id, ...b });
    return { ok: true };
  });

  /** The company's audit trail, newest first. Pass ?before=<id> for the next page. */
  app.get<{ Querystring: { before?: string; limit?: string; action?: string } }>(
    '/v1/audit',
    { preHandler: requireTenant(db, 'audit:read') },
    async (req) => {
      const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 200);
      const before = /^\d+$/.test(req.query.before ?? '') ? req.query.before : null;
      const { rows } = await db.query(
        `SELECT a.id, a.actor, a.action, a.details, a.created_at, u.name AS actor_name, u.email AS actor_email
           FROM audit_log a
           LEFT JOIN users u ON a.actor LIKE 'user:%' AND u.id::text = substring(a.actor from 6)
          WHERE a.tenant_id = $1 AND ($2::bigint IS NULL OR a.id < $2) AND ($3::text IS NULL OR a.action LIKE $3 || '%')
            AND ($5::uuid IS NULL OR u.office_id = $5)
          ORDER BY a.id DESC LIMIT $4`,
        [req.tenantId, before, req.query.action || null, limit, officeScope(req)],
      );
      return { data: rows, next: rows.length === limit ? String(rows[rows.length - 1].id) : null };
    },
  );
}

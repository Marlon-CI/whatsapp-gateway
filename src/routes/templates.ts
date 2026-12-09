import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { requireApiKey } from '../auth.js';
import { resolveWaba } from '../services/tenants.js';
import { GraphError } from '../lib/graph.js';
import { createTemplate, listTemplates } from '../services/channel.js';
import { audit, type Db } from '../db.js';

/** True when the company switched this template off in ChatShout. */
export async function templateDisabled(db: Db, tenantId: string, name: string, language: string): Promise<boolean> {
  const { rowCount } = await db.query(
    'SELECT 1 FROM template_settings WHERE tenant_id = $1 AND name = $2 AND language = $3 AND disabled_at IS NOT NULL',
    [tenantId, name, language],
  );
  return !!rowCount;
}

async function templateOffice(db: Db, tenantId: string, name: string, language: string): Promise<string | null> {
  const { rows } = await db.query<{ office_id: string | null }>('SELECT office_id FROM template_settings WHERE tenant_id = $1 AND name = $2 AND language = $3', [tenantId, name, language]);
  return rows[0]?.office_id ?? null;
}

const templateSchema = z
  .object({
    name: z.string().regex(/^[a-z0-9_]{1,512}$/, 'lowercase letters, digits and underscores only'),
    language: z.string().min(2),
    category: z.enum(['MARKETING', 'UTILITY', 'AUTHENTICATION']),
    components: z.array(z.record(z.string(), z.unknown())).min(1),
  })
  .passthrough();

export async function templateRoutes(app: FastifyInstance, ctx: AppContext) {
  app.get<{ Querystring: { after?: string } }>('/v1/templates', { preHandler: requireApiKey(ctx.db, 'templates:read') }, async (req, reply) => {
    const waba = await resolveWaba(ctx.db, ctx.config.ENCRYPTION_KEY, req.tenantId!);
    if (!waba) return reply.code(409).send({ error: 'no_whatsapp_account' });
    try {
      const list = await listTemplates(ctx, waba, req.query.after);
      const { rows } = await ctx.db.query<{ name: string; language: string; disabled: boolean; office_id: string | null; office_name: string | null; country_code: string | null }>(
        `SELECT s.name, s.language, s.disabled_at IS NOT NULL AS disabled, s.office_id, o.name AS office_name, o.country_code
           FROM template_settings s LEFT JOIN offices o ON o.id = s.office_id WHERE s.tenant_id = $1`,
        [req.tenantId],
      );
      const settings = new Map(rows.map((r) => [`${r.name}|${r.language}`, r]));
      // People tied to an office see their office's templates and the ones for every office.
      const office = req.user?.office_id ?? null;
      const data = (list.data ?? [])
        .map((tp: any) => {
          const st = settings.get(`${tp.name}|${tp.language}`);
          return { ...tp, disabled: !!st?.disabled, office_id: st?.office_id ?? null, office_name: st?.office_name ?? null, country_code: st?.country_code ?? null };
        })
        .filter((tp: any) => !office || !tp.office_id || tp.office_id === office);
      return { ...list, data };
    } catch (err) {
      if (err instanceof GraphError) return reply.code(502).send({ error: 'meta_error', message: err.message, meta: err.body });
      throw err;
    }
  });

  app.post('/v1/templates', { preHandler: requireApiKey(ctx.db, 'templates:write') }, async (req, reply) => {
    const parsed = templateSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request', issues: parsed.error.issues });
    // The office the template is for: an office admin's own office, or the one a group admin picked (none: every office).
    const { office_id: wantedOffice, ...template } = parsed.data as typeof parsed.data & { office_id?: string | null };
    const officeId = req.user?.office_id ?? (typeof wantedOffice === 'string' ? wantedOffice : null);
    if (officeId && !(await ctx.db.query('SELECT 1 FROM offices WHERE id = $1 AND tenant_id = $2', [officeId, req.tenantId])).rowCount) {
      return reply.code(400).send({ error: 'unknown_office' });
    }
    const waba = await resolveWaba(ctx.db, ctx.config.ENCRYPTION_KEY, req.tenantId!);
    if (!waba) return reply.code(409).send({ error: 'no_whatsapp_account' });
    try {
      const created = await createTemplate(ctx, waba, template);
      await ctx.db.query(
        `INSERT INTO template_settings (tenant_id, name, language, office_id) VALUES ($1, $2, $3, $4)
         ON CONFLICT (tenant_id, name, language) DO UPDATE SET office_id = EXCLUDED.office_id`,
        [req.tenantId, template.name, template.language, officeId],
      );
      await audit(ctx.db, req.user ? `user:${req.user.id}` : 'api_key', 'template.created', req.tenantId!, { name: template.name, language: template.language, office_id: officeId });
      return reply.code(201).send(created);
    } catch (err) {
      if (err instanceof GraphError) return reply.code(502).send({ error: 'meta_error', message: err.message, meta: err.body });
      throw err;
    }
  });

  /** Switch a template off or on for the whole company. Meta keeps it; ChatShout stops using it. */
  app.put<{ Params: { name: string; language: string } }>(
    '/v1/templates/:name/:language/disabled',
    { preHandler: requireApiKey(ctx.db, 'templates:write') },
    async (req, reply) => {
      const parsed = z.object({ disabled: z.boolean() }).safeParse(req.body);
      const { name, language } = req.params;
      if (!parsed.success || !/^[a-z0-9_]{1,512}$/.test(name) || !/^[A-Za-z_]{2,10}$/.test(language)) return reply.code(400).send({ error: 'invalid_request' });
      if (req.user?.office_id && (await templateOffice(ctx.db, req.tenantId!, name, language)) !== req.user.office_id) {
        return reply.code(403).send({ error: 'other_office', message: 'Only your group admin can change templates of other offices or of all offices.' });
      }
      await ctx.db.query(
        `INSERT INTO template_settings (tenant_id, name, language, disabled_at, disabled_by) VALUES ($1, $2, $3, CASE WHEN $4 THEN now() END, $5)
         ON CONFLICT (tenant_id, name, language) DO UPDATE SET disabled_at = EXCLUDED.disabled_at, disabled_by = EXCLUDED.disabled_by`,
        [req.tenantId, name, language, parsed.data.disabled, req.user?.id ?? null],
      );
      await audit(ctx.db, req.user ? `user:${req.user.id}` : 'api_key', parsed.data.disabled ? 'template.disabled' : 'template.enabled', req.tenantId!, { name, language });
      return { name, language, disabled: parsed.data.disabled };
    },
  );

  /** A group admin sets which office (country) a template belongs to. null: every office. */
  app.put<{ Params: { name: string; language: string } }>(
    '/v1/templates/:name/:language/office',
    { preHandler: requireApiKey(ctx.db, 'templates:write') },
    async (req, reply) => {
      if (req.user?.office_id) return reply.code(403).send({ error: 'group_admin_only' });
      const parsed = z.object({ office_id: z.string().uuid().nullable() }).safeParse(req.body);
      const { name, language } = req.params;
      if (!parsed.success || !/^[a-z0-9_]{1,512}$/.test(name) || !/^[A-Za-z_]{2,10}$/.test(language)) return reply.code(400).send({ error: 'invalid_request' });
      const officeId = parsed.data.office_id;
      if (officeId && !(await ctx.db.query('SELECT 1 FROM offices WHERE id = $1 AND tenant_id = $2', [officeId, req.tenantId])).rowCount) {
        return reply.code(400).send({ error: 'unknown_office' });
      }
      await ctx.db.query(
        `INSERT INTO template_settings (tenant_id, name, language, office_id) VALUES ($1, $2, $3, $4)
         ON CONFLICT (tenant_id, name, language) DO UPDATE SET office_id = EXCLUDED.office_id`,
        [req.tenantId, name, language, officeId],
      );
      await audit(ctx.db, req.user ? `user:${req.user.id}` : 'api_key', 'template.office_set', req.tenantId!, { name, language, office_id: officeId });
      return { name, language, office_id: officeId };
    },
  );
}

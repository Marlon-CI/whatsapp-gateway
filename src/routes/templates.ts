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
      const { rows } = await ctx.db.query<{ name: string; language: string }>(
        'SELECT name, language FROM template_settings WHERE tenant_id = $1 AND disabled_at IS NOT NULL',
        [req.tenantId],
      );
      const off = new Set(rows.map((r) => `${r.name}|${r.language}`));
      return { ...list, data: (list.data ?? []).map((tp: any) => ({ ...tp, disabled: off.has(`${tp.name}|${tp.language}`) })) };
    } catch (err) {
      if (err instanceof GraphError) return reply.code(502).send({ error: 'meta_error', message: err.message, meta: err.body });
      throw err;
    }
  });

  app.post('/v1/templates', { preHandler: requireApiKey(ctx.db, 'templates:write') }, async (req, reply) => {
    const parsed = templateSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request', issues: parsed.error.issues });
    const waba = await resolveWaba(ctx.db, ctx.config.ENCRYPTION_KEY, req.tenantId!);
    if (!waba) return reply.code(409).send({ error: 'no_whatsapp_account' });
    try {
      return reply.code(201).send(await createTemplate(ctx, waba, parsed.data));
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
      await ctx.db.query(
        `INSERT INTO template_settings (tenant_id, name, language, disabled_at, disabled_by) VALUES ($1, $2, $3, CASE WHEN $4 THEN now() END, $5)
         ON CONFLICT (tenant_id, name, language) DO UPDATE SET disabled_at = EXCLUDED.disabled_at, disabled_by = EXCLUDED.disabled_by`,
        [req.tenantId, name, language, parsed.data.disabled, req.user?.id ?? null],
      );
      await audit(ctx.db, req.user ? `user:${req.user.id}` : 'api_key', parsed.data.disabled ? 'template.disabled' : 'template.enabled', req.tenantId!, { name, language });
      return { name, language, disabled: parsed.data.disabled };
    },
  );
}

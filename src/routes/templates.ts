import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { requireApiKey } from '../auth.js';
import { resolveWaba } from '../services/tenants.js';
import { GraphError } from '../lib/graph.js';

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
      return await ctx.graph.listTemplates(waba.wabaId, waba.token, req.query.after);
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
      return reply.code(201).send(await ctx.graph.createTemplate(waba.wabaId, waba.token, parsed.data));
    } catch (err) {
      if (err instanceof GraphError) return reply.code(502).send({ error: 'meta_error', message: err.message, meta: err.body });
      throw err;
    }
  });
}

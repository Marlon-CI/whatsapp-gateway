import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { requireTenant } from '../auth.js';
import { audit, monthStart } from '../db.js';
import { encrypt } from '../lib/crypto.js';
import { AI_MODEL, checkAiKey } from '../services/ai-agent.js';
import { aiPrices, aiUsage, billingTenant } from '../services/billing.js';

const actor = (req: FastifyRequest) => (req.user ? `user:${req.user.id}` : 'api_key');

/**
 * The company's AI settings (API & webhooks page): its AI use this month, and its own Claude key.
 * With its own key the company still has the AI add-on, and pays a small fee per AI reply instead
 * of the included replies and extra-reply fee. The key is stored encrypted and never shown again.
 */
export async function aiSettingsRoutes(app: FastifyInstance, ctx: AppContext) {
  const db = ctx.db;

  async function state(tenantId: string) {
    const t = (await billingTenant(db, tenantId))!;
    const key = (
      await db.query<{ last4: string; status: string; error: string | null; failed_at: string | null; created_at: string; updated_at: string }>(
        'SELECT last4, status, error, failed_at, created_at, updated_at FROM tenant_ai_keys WHERE tenant_id = $1',
        [tenantId],
      )
    ).rows[0];
    const p = aiPrices(t);
    return {
      ai_agent: t.ai_agent,
      model: AI_MODEL,
      own_key: key ?? null,
      prices: t.ai_own_key
        ? { addon_cents: p.own_addon_cents, per_reply_cents: p.own_answer_cents, included: 0, extra_cents: 0 }
        : { addon_cents: p.addon_cents, per_reply_cents: 0, included: p.included, extra_cents: p.answer_cents },
      own_key_prices: { addon_cents: p.own_addon_cents, per_reply_cents: p.own_answer_cents },
      limit: p.limit,
      usage: await aiUsage(db, tenantId, monthStart()),
    };
  }

  app.get('/v1/ai-settings', { preHandler: requireTenant(db, 'ai:manage') }, async (req) => state(req.tenantId!));

  app.put('/v1/ai-settings/key', { preHandler: requireTenant(db, 'ai:manage') }, async (req, reply) => {
    const parsed = z.object({ api_key: z.string().trim().min(20).max(300).regex(/^sk-ant-[A-Za-z0-9_-]+$/, 'This is not a Claude (Anthropic) API key. It starts with sk-ant-.') }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request', message: parsed.error.issues[0]?.message, issues: parsed.error.issues });
    const key = parsed.data.api_key;
    const problem = await (ctx.checkAiKey ?? checkAiKey)(key);
    if (problem) return reply.code(422).send({ error: 'key_not_working', message: problem });
    await db.query(
      `INSERT INTO tenant_ai_keys (tenant_id, key_enc, last4, added_by) VALUES ($1, $2, $3, $4)
       ON CONFLICT (tenant_id) DO UPDATE SET key_enc = EXCLUDED.key_enc, last4 = EXCLUDED.last4, added_by = EXCLUDED.added_by,
         status = 'ok', error = NULL, failed_at = NULL, updated_at = now()`,
      [req.tenantId, encrypt(key, ctx.config.ENCRYPTION_KEY), key.slice(-4), req.user?.id ?? null],
    );
    await audit(db, actor(req), 'ai.own_key_set', req.tenantId!, { last4: key.slice(-4) });
    return state(req.tenantId!);
  });

  app.delete('/v1/ai-settings/key', { preHandler: requireTenant(db, 'ai:manage') }, async (req) => {
    const { rowCount } = await db.query('DELETE FROM tenant_ai_keys WHERE tenant_id = $1', [req.tenantId]);
    if (rowCount) await audit(db, actor(req), 'ai.own_key_removed', req.tenantId!, null);
    return state(req.tenantId!);
  });
}

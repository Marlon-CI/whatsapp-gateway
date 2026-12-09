import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { listFlows } from '../services/channel.js';
import { requireTenant } from '../auth.js';
import { audit } from '../db.js';
import { flowSchema, newState, step, type BotFlow, type BotInput } from '../services/bot-engine.js';
import { aiFor, webhookSecret } from '../services/chatbots.js';
import { apiCaller } from '../services/bot-api.js';
import { resolveWaba } from '../services/tenants.js';
import { billingTenant, chatbotLimit } from '../services/billing.js';

const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
const actor = (req: FastifyRequest) => (req.user ? `user:${req.user.id}` : 'api_key');

/** A new bot starts from a small working example that the company edits. */
export function starterFlow(company: string): BotFlow {
  return {
    start: 'welcome',
    nodes: [
      {
        id: 'welcome', type: 'buttons', x: 40, y: 60,
        data: {
          text: `Welkom bij ${company}! Waarmee kunnen we u helpen?`,
          options: [
            { id: 'info', title: 'Informatie', next: 'info' },
            { id: 'agent', title: 'Medewerker', next: 'handover' },
          ],
        },
      },
      { id: 'info', type: 'message', x: 380, y: 20, data: { text: 'Wij zijn open van maandag tot en met vrijdag, van 08:00 tot 16:30.' }, next: 'end' },
      { id: 'handover', type: 'handover', x: 380, y: 200, data: { text: 'Een ogenblik alstublieft, een collega helpt u zo.' } },
      { id: 'end', type: 'end', x: 700, y: 20, data: { text: 'Bedankt voor uw bericht!' } },
    ],
  };
}

const updateSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  phone_number_id: z.string().max(40).nullable().optional(),
  office_id: uuid.nullable().optional(),
  enabled: z.boolean().optional(),
  trigger: z.enum(['new_conversation', 'keyword']).optional(),
  language: z.enum(['nl', 'en', 'pap', 'es']).optional(),
  keywords: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  flow: flowSchema.optional(),
});

const inputSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('start'), text: z.string().max(4096).optional() }),
  z.object({ kind: z.literal('text'), text: z.string().max(4096) }),
  z.object({ kind: z.literal('choice'), id: z.string().max(64), title: z.string().max(64) }),
  z.object({ kind: z.literal('flow'), data: z.record(z.string(), z.unknown()) }),
]);

/** Chatbots: the visual builder's graph, switching bots on and off, and the builder's test chat. */
export async function chatbotRoutes(app: FastifyInstance, ctx: AppContext) {
  const db = ctx.db;

  async function load(req: FastifyRequest, reply: FastifyReply, id: string) {
    if (!uuid.safeParse(id).success) return void reply.code(404).send({ error: 'not_found' });
    const { rows } = await db.query(
      'SELECT * FROM chatbots WHERE id = $1 AND tenant_id = $2 AND ($3::uuid IS NULL OR office_id = $3 OR office_id IS NULL)',
      [id, req.tenantId, req.user?.office_id ?? null],
    );
    if (!rows[0]) return void reply.code(404).send({ error: 'not_found' });
    return rows[0];
  }

  /** An office of this company, or null. */
  async function officeOf(tenantId: string, id: string | null | undefined): Promise<string | null> {
    if (!id) return null;
    return (await db.query('SELECT 1 FROM offices WHERE id = $1 AND tenant_id = $2', [id, tenantId])).rowCount ? id : null;
  }

  app.get('/v1/chatbots', { preHandler: requireTenant(db, 'chatbots:read') }, async (req) => {
    const { rows } = await db.query(
      `SELECT b.id, b.name, b.phone_number_id, b.office_id, o.name AS office_name, b.enabled, b.trigger, b.keywords, b.language, b.updated_at,
              jsonb_array_length(b.flow->'nodes') AS steps,
              (SELECT count(*)::int FROM bot_sessions s WHERE s.chatbot_id = b.id AND s.started_at > now() - interval '30 days') AS chats_30d,
              (SELECT count(*)::int FROM bot_sessions s WHERE s.chatbot_id = b.id AND s.started_at > now() - interval '30 days' AND s.status = 'done') AS solved_30d,
              (SELECT count(*)::int FROM bot_sessions s WHERE s.chatbot_id = b.id AND s.started_at > now() - interval '30 days' AND s.status = 'handover') AS handover_30d
         FROM chatbots b LEFT JOIN offices o ON o.id = b.office_id
        WHERE b.tenant_id = $1 AND ($2::uuid IS NULL OR b.office_id = $2 OR b.office_id IS NULL)
        ORDER BY b.created_at`,
      [req.tenantId, req.user?.office_id ?? null],
    );
    const t = await db.query<{ ai_agent: boolean; per_office: boolean | null; own_key: string | null }>(
      `SELECT t.ai_agent, p.chatbots_per_office AS per_office, k.status AS own_key
         FROM tenants t LEFT JOIN plans p ON p.id = t.plan_id LEFT JOIN tenant_ai_keys k ON k.tenant_id = t.id WHERE t.id = $1`,
      [req.tenantId],
    );
    const own = t.rows[0]?.own_key ?? null;
    return { data: rows, ai_agent: !!t.rows[0]?.ai_agent, per_office: !!t.rows[0]?.per_office, ai_configured: !!(ctx.ai || ctx.config.ANTHROPIC_API_KEY || own === 'ok'), ai_own_key: own };
  });

  app.post('/v1/chatbots', { preHandler: requireTenant(db, 'chatbots:write') }, async (req, reply) => {
    const parsed = z.object({ name: z.string().trim().min(1).max(120), phone_number_id: z.string().max(40).nullable().optional(), office_id: uuid.nullable().optional() }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request', issues: parsed.error.issues });
    const t = await db.query<{ name: string }>('SELECT name FROM tenants WHERE id = $1', [req.tenantId]);
    const { rows } = await db.query(
      `INSERT INTO chatbots (tenant_id, office_id, name, phone_number_id, flow, created_by) VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
      [req.tenantId, req.user?.office_id ?? (await officeOf(req.tenantId!, parsed.data.office_id)), parsed.data.name, parsed.data.phone_number_id ?? null, starterFlow(t.rows[0]?.name ?? 'us'), req.user?.id ?? null],
    );
    await audit(db, actor(req), 'chatbot.created', req.tenantId!, { id: rows[0].id, name: parsed.data.name });
    return reply.code(201).send(rows[0]);
  });

  app.get<{ Params: { id: string } }>('/v1/chatbots/:id', { preHandler: requireTenant(db, 'chatbots:read') }, async (req, reply) => {
    return load(req, reply, req.params.id);
  });

  app.put<{ Params: { id: string } }>('/v1/chatbots/:id', { preHandler: requireTenant(db, 'chatbots:write') }, async (req, reply) => {
    const bot = await load(req, reply, req.params.id);
    if (!bot) return;
    const parsed = updateSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request', issues: parsed.error.issues });
    const b = parsed.data;
    const flow: BotFlow = b.flow ?? bot.flow;
    const enabled = b.enabled ?? bot.enabled;
    const trigger = b.trigger ?? bot.trigger;
    const keywords = b.keywords ?? bot.keywords;
    if (enabled && !flow.start) return reply.code(409).send({ error: 'no_start_step', message: 'Choose a start step before switching the bot on.' });
    const officeId: string | null = req.user?.office_id ?? (b.office_id !== undefined ? b.office_id : bot.office_id);
    if (enabled && !bot.enabled) {
      const t = await billingTenant(db, req.tenantId!);
      const perOffice = !!t?.plan?.chatbots_per_office;
      if (perOffice && !officeId) {
        return reply.code(409).send({ error: 'office_required', message: 'Choose the office (country) this chatbot is for before switching it on.' });
      }
      const limit = t ? chatbotLimit(t) : null;
      if (limit !== null) {
        const on = (await db.query<{ n: number }>(
          'SELECT count(*)::int AS n FROM chatbots WHERE tenant_id = $1 AND enabled AND id <> $2 AND (NOT $3::boolean OR office_id = $4)',
          [req.tenantId, bot.id, perOffice, officeId],
        )).rows[0]!.n;
        if (on >= limit) {
          return reply.code(409).send({
            error: 'plan_limit',
            message: limit === 0
              ? `Chatbots are not in the ${t!.plan!.name} plan. Ask Lucelence for the chatbot add-on or a bigger plan.`
              : `Your ${t!.plan!.name} plan allows ${limit} chatbot(s) switched on at the same time${perOffice ? ' per office' : ''}. Switch another one off first, or ask Lucelence for a bigger plan.`,
          });
        }
      }
    }
    if (enabled && trigger === 'keyword' && !keywords.length) return reply.code(409).send({ error: 'no_keywords', message: 'Add at least one keyword.' });
    if (b.phone_number_id) {
      const n = await db.query('SELECT 1 FROM phone_numbers WHERE tenant_id = $1 AND phone_number_id = $2', [req.tenantId, b.phone_number_id]);
      if (!n.rowCount) return reply.code(400).send({ error: 'unknown_phone_number' });
    }
    if (b.office_id) {
      const o = await db.query('SELECT 1 FROM offices WHERE tenant_id = $1 AND id = $2', [req.tenantId, b.office_id]);
      if (!o.rowCount) return reply.code(400).send({ error: 'unknown_office' });
    }
    const deptIds = flow.nodes.flatMap((n) => ((n.type === 'handover' || n.type === 'ai') && n.data.department_id ? [n.data.department_id] : []));
    if (deptIds.length) {
      const d = await db.query<{ n: number }>('SELECT count(*)::int AS n FROM departments WHERE tenant_id = $1 AND id = ANY($2::uuid[])', [req.tenantId, [...new Set(deptIds)]]);
      if (d.rows[0]!.n !== new Set(deptIds).size) return reply.code(400).send({ error: 'unknown_department' });
    }
    const { rows } = await db.query(
      `UPDATE chatbots SET name = $2, phone_number_id = $3, office_id = $4, enabled = $5, trigger = $6, keywords = $7, flow = $8, language = $9, updated_at = now()
        WHERE id = $1 RETURNING *`,
      [
        bot.id, b.name ?? bot.name,
        b.phone_number_id !== undefined ? b.phone_number_id : bot.phone_number_id,
        officeId,
        enabled, trigger, keywords, flow, b.language ?? bot.language,
      ],
    );
    if (!enabled) await db.query("UPDATE bot_sessions SET status = 'stopped', updated_at = now() WHERE chatbot_id = $1 AND status = 'active'", [bot.id]);
    const what = b.enabled !== undefined && b.enabled !== bot.enabled ? (b.enabled ? 'chatbot.enabled' : 'chatbot.disabled') : 'chatbot.updated';
    await audit(db, actor(req), what, req.tenantId!, { id: bot.id, name: rows[0].name, steps: flow.nodes.length });
    return rows[0];
  });

  app.delete<{ Params: { id: string } }>('/v1/chatbots/:id', { preHandler: requireTenant(db, 'chatbots:write') }, async (req, reply) => {
    const bot = await load(req, reply, req.params.id);
    if (!bot) return;
    await db.query('DELETE FROM chatbots WHERE id = $1', [bot.id]);
    await audit(db, actor(req), 'chatbot.deleted', req.tenantId!, { id: bot.id, name: bot.name });
    return reply.code(204).send();
  });

  /** The builder's test chat: runs the (unsaved) graph without sending anything to WhatsApp. */
  app.post<{ Params: { id: string } }>('/v1/chatbots/:id/simulate', { preHandler: requireTenant(db, 'chatbots:write') }, async (req, reply) => {
    const bot = await load(req, reply, req.params.id);
    if (!bot) return;
    const parsed = z
      .object({
        flow: flowSchema.optional(),
        state: z.object({ node: z.string().nullable(), vars: z.record(z.string(), z.unknown()), status: z.enum(['active', 'handover', 'done']), retries: z.number().int(), ai_turns: z.number().int() }).optional(),
        input: inputSchema,
        language: z.enum(['nl', 'en', 'pap', 'es']).optional(),
        history: z.array(z.object({ role: z.enum(['customer', 'business']), text: z.string().max(4096) })).max(40).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request', issues: parsed.error.issues });
    const { input, history } = parsed.data;
    const result = await step(parsed.data.flow ?? bot.flow, parsed.data.state ?? newState(), input as BotInput, {
      ai: await aiFor(ctx, req.tenantId!),
      history: async () => history ?? [],
      contactName: req.user?.name ?? 'Test',
      flowToken: 'test',
      // The test chat calls the company's own system for real, so the connection can be tested.
      callApi: ctx.callApi ?? apiCaller({ secret: await webhookSecret(ctx, req.tenantId!), conversationId: 'test', waId: 'test' }),
      language: parsed.data.language ?? bot.language,
    });
    return result;
  });

  /** The WhatsApp Flows (forms) that the Flow step can open. */
  app.get('/v1/whatsapp-flows', { preHandler: requireTenant(db, 'chatbots:read') }, async (req, reply) => {
    const waba = await resolveWaba(db, ctx.config.ENCRYPTION_KEY, req.tenantId!);
    if (!waba) return { data: [] };
    try {
      const r = await listFlows(ctx, waba);
      return { data: r.data.filter((f) => f.status !== 'DEPRECATED') };
    } catch (e: any) {
      return reply.code(502).send({ error: 'meta_error', message: e.message });
    }
  });
}

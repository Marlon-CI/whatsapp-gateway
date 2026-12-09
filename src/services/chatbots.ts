import type { AppContext } from '../context.js';
import { audit, incrementUsage, monthStart } from '../db.js';
import { decrypt } from '../lib/crypto.js';
import { aiCostMicroUsd, aiKeyProblem, createAiAgent, type AiUsage } from './ai-agent.js';
import { aiPrices, aiUsage, billingTenant } from './billing.js';
import { flowSchema, inputFromMessage, newState, step, type AiTurn, type BotAction, type BotFlow, type BotInput, type BotState, type BotLanguage, type EngineDeps } from './bot-engine.js';
import { previewOf } from './conversations.js';
import { apiCaller } from './bot-api.js';

interface Inbound {
  messageId?: string;
  tenantId: string;
  conversationId: string;
  phoneNumberId: string;
  waId: string;
  contactName?: string | null;
  messageType: string;
  message: Record<string, any>;
}

interface SessionRow {
  id: string;
  chatbot_id: string;
  node_id: string | null;
  vars: Record<string, unknown>;
  retries: number;
  ai_turns: number;
  flow: BotFlow;
  enabled: boolean;
  language: BotLanguage;
}

interface BotRow {
  id: string;
  language: BotLanguage;
  flow: BotFlow;
  trigger: 'new_conversation' | 'keyword';
  keywords: string[];
}

/** Adds what one call on Lucelence's key used at Anthropic to the company's monthly counters. */
async function recordAiCost(ctx: AppContext, tenantId: string, u: AiUsage): Promise<void> {
  const rows: [string, number][] = [
    ['ai_input_tokens', u.input_tokens],
    ['ai_output_tokens', u.output_tokens],
    ['ai_cache_read_tokens', u.cache_read_tokens],
    ['ai_cache_write_tokens', u.cache_write_tokens],
    ['ai_cost_microusd', aiCostMicroUsd(u)],
  ];
  for (const [metric, n] of rows) if (n) await incrementUsage(ctx.db, tenantId, metric, n);
}

/**
 * The AI agent for a company, or none when the add-on is off or no key is available.
 * It runs on the company's own Claude key when one is connected, otherwise on Lucelence's key.
 * Every AI step is counted: replies (billed) apart from hand-overs (never billed). Above the
 * monthly limit, AI steps hand the chat to a colleague without calling the AI.
 */
export async function aiFor(ctx: AppContext, tenantId: string): Promise<EngineDeps['ai']> {
  const t = await billingTenant(ctx.db, tenantId);
  if (!t?.ai_agent) return undefined;
  const key = (
    await ctx.db.query<{ key_enc: string; status: 'ok' | 'failed' }>('SELECT key_enc, status FROM tenant_ai_keys WHERE tenant_id = $1', [tenantId])
  ).rows[0];
  const own = !!key;
  let agent: EngineDeps['ai'];
  if (ctx.ai) agent = ctx.ai;
  else if (key) agent = createAiAgent({ apiKey: decrypt(key.key_enc, ctx.config.ENCRYPTION_KEY), company: t.name });
  else if (ctx.config.ANTHROPIC_API_KEY) agent = createAiAgent({ apiKey: ctx.config.ANTHROPIC_API_KEY, company: t.name, onUsage: (u) => recordAiCost(ctx, tenantId, u) });
  if (!agent) return undefined;
  const run = agent;
  const { limit } = aiPrices(t);

  return async (node, history, vars) => {
    if (key?.status === 'failed') return { kind: 'handover', reason: "The company's own AI key does not work. A colleague answers until it is fixed." };
    if (limit !== null) {
      const used = await aiUsage(ctx.db, tenantId, monthStart());
      if (used.calls >= limit) {
        await incrementUsage(ctx.db, tenantId, 'ai_limit_hit');
        if (!used.limit_hit) await audit(ctx.db, 'system', 'ai.limit_reached', tenantId, { limit });
        return { kind: 'handover', reason: 'The AI agent reached its monthly limit. A colleague answers until next month.' };
      }
    }
    let res;
    try {
      res = await run(node, history, vars);
    } catch (e) {
      const problem = own ? aiKeyProblem(e) : null;
      if (problem) {
        await ctx.db.query("UPDATE tenant_ai_keys SET status = 'failed', error = $2, failed_at = now(), updated_at = now() WHERE tenant_id = $1", [tenantId, problem]);
        await audit(ctx.db, 'system', 'ai.own_key_failed', tenantId, { error: problem });
      }
      throw e;
    }
    await incrementUsage(ctx.db, tenantId, res.kind === 'reply' ? (own ? 'ai_answers_own' : 'ai_answers') : 'ai_handovers');
    return res;
  };
}

export async function webhookSecret(ctx: AppContext, tenantId: string): Promise<string | null> {
  const { rows } = await ctx.db.query<{ secret: string }>('SELECT secret FROM webhook_endpoints WHERE tenant_id = $1', [tenantId]);
  return rows[0]?.secret ?? null;
}

/** The last messages of a conversation, for the AI agent. */
async function historyOf(ctx: AppContext, ev: Inbound): Promise<AiTurn[]> {
  // Meta's timestamps have whole seconds, so the customer's new message is put last by hand.
  const { rows } = await ctx.db.query<{ direction: string; type: string; payload: Record<string, any> }>(
    `SELECT direction, type, payload FROM (
       SELECT direction, type, payload, created_at FROM messages
        WHERE conversation_id = $1 AND ($2::uuid IS NULL OR id <> $2) ORDER BY created_at DESC LIMIT 20
     ) m ORDER BY created_at`,
    [ev.conversationId, ev.messageId ?? null],
  );
  if (ev.messageId) rows.push({ direction: 'inbound', type: ev.messageType, payload: ev.message });
  return rows
    .map((r) => ({ role: r.direction === 'inbound' ? ('customer' as const) : ('business' as const), text: r.type === 'text' ? String(r.payload.text?.body ?? '') : previewOf(r.type, r.payload) }))
    .filter((t) => t.text);
}

function keywordMatch(bot: BotRow, input: BotInput): boolean {
  const t = input.kind === 'text' ? input.text.trim().toLowerCase() : '';
  return !!t && bot.keywords.some((k) => k.trim().toLowerCase() === t);
}

/**
 * Runs the company's chatbots for a customer message. A bot does not start on a conversation a
 * colleague has taken, and stops once it hands over; a running bot keeps going until it ends.
 * Returns true when a bot handled the message.
 */
export async function runChatbots(ctx: AppContext, ev: Inbound): Promise<boolean> {
  const { db } = ctx;
  const conv = (
    await db.query<{ assignee_id: string | null; timezone: string | null }>(
      `SELECT c.assignee_id, o.timezone FROM conversations c LEFT JOIN offices o ON o.id = c.office_id WHERE c.id = $1`,
      [ev.conversationId],
    )
  ).rows[0];
  if (!conv) return false;
  const input = inputFromMessage(ev.messageType, ev.message);

  let session: SessionRow | undefined = (
    await db.query<SessionRow>(
      `SELECT s.id, s.chatbot_id, s.node_id, s.vars, s.retries, s.ai_turns, b.flow, b.enabled, b.language
         FROM bot_sessions s JOIN chatbots b ON b.id = s.chatbot_id
        WHERE s.conversation_id = $1 AND s.status = 'active'`,
      [ev.conversationId],
    )
  ).rows[0];
  if (session && (!session.enabled || conv.assignee_id)) {
    await db.query("UPDATE bot_sessions SET status = 'stopped', updated_at = now() WHERE id = $1", [session.id]);
    session = undefined;
  }

  let flow: BotFlow;
  let language: BotLanguage;
  let state: BotState;
  let chatbotId: string;
  let sessionId: string | null = null;
  let stepInput = input;

  if (session) {
    flow = session.flow;
    language = session.language;
    chatbotId = session.chatbot_id;
    sessionId = session.id;
    state = { node: session.node_id, vars: session.vars, status: 'active', retries: session.retries, ai_turns: session.ai_turns };
  } else {
    if (conv.assignee_id) return false;
    const bots = (
      await db.query<BotRow>(
        `SELECT id, flow, trigger, keywords, language FROM chatbots
          WHERE tenant_id = $1 AND enabled AND (phone_number_id IS NULL OR phone_number_id = $2)
          ORDER BY (trigger = 'keyword') DESC, created_at`,
        [ev.tenantId, ev.phoneNumberId],
      )
    ).rows;
    const recent = (
      await db.query("SELECT 1 FROM bot_sessions WHERE conversation_id = $1 AND started_at > now() - interval '24 hours'", [ev.conversationId])
    ).rowCount;
    const bot = bots.find((b) => (b.trigger === 'keyword' ? keywordMatch(b, input) : !recent));
    if (!bot || !bot.flow.start) return false;
    flow = bot.flow;
    language = bot.language;
    chatbotId = bot.id;
    state = newState();
    stepInput = { kind: 'start', text: input.kind === 'text' ? input.text : input.kind === 'choice' ? input.title : undefined };
  }

  if (!flowSchema.safeParse(flow).success) return false;
  const result = await step(flow, state, stepInput, {
    ai: await aiFor(ctx, ev.tenantId),
    history: () => historyOf(ctx, ev),
    timezone: conv.timezone ?? undefined,
    contactName: ev.contactName,
    flowToken: `cs:${ev.conversationId}`,
    language,
    callApi: ctx.callApi ?? apiCaller({ secret: await webhookSecret(ctx, ev.tenantId), conversationId: ev.conversationId, waId: ev.waId }),
  });

  if (sessionId) {
    await db.query(
      'UPDATE bot_sessions SET node_id = $2, vars = $3, status = $4, retries = $5, ai_turns = $6, updated_at = now() WHERE id = $1',
      [sessionId, result.state.node, result.state.vars, result.state.status, result.state.retries, result.state.ai_turns],
    );
  } else {
    const ins = await db.query<{ id: string }>(
      `INSERT INTO bot_sessions (tenant_id, chatbot_id, conversation_id, node_id, vars, status, retries, ai_turns)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (conversation_id) WHERE status = 'active' DO NOTHING RETURNING id`,
      [ev.tenantId, chatbotId, ev.conversationId, result.state.node, result.state.vars, result.state.status, result.state.retries, result.state.ai_turns],
    );
    if (!ins.rowCount) return false; // Another worker started a bot on this conversation at the same moment.
  }

  await applyActions(ctx, ev, result.actions, result.state.vars);
  return true;
}

async function applyActions(ctx: AppContext, ev: Inbound, actions: BotAction[], vars: Record<string, unknown>) {
  const { db } = ctx;
  let sent = 0;
  for (const a of actions) {
    if (a.kind === 'send') {
      const type = String(a.payload.type);
      const payload = { to: ev.waId, ...a.payload };
      const { rows } = await db.query<{ id: string }>(
        `INSERT INTO messages (tenant_id, phone_number_id, direction, contact_wa_id, type, payload, status, conversation_id, source)
         VALUES ($1, $2, 'outbound', $3, $4, $5, 'queued', $6, 'bot') RETURNING id`,
        [ev.tenantId, ev.phoneNumberId, ev.waId, type, payload, ev.conversationId],
      );
      await db.query('UPDATE conversations SET last_message_at = now(), last_preview = $2 WHERE id = $1', [ev.conversationId, a.preview]);
      // Several replies in a row are spaced out so they arrive in order.
      await ctx.queues.send.add('send', { messageId: rows[0]!.id }, { jobId: rows[0]!.id, delay: sent++ * 1500 });
    } else if (a.kind === 'label') {
      await db.query(
        `UPDATE contacts SET tags = CASE WHEN $2 = ANY(tags) THEN tags ELSE array_append(tags, $2) END
          WHERE id = (SELECT contact_id FROM conversations WHERE id = $1)`,
        [ev.conversationId, a.tag],
      );
    } else {
      const answers = Object.entries(vars).filter(([k]) => k !== 'last_choice');
      const lines = answers.flatMap(([k, v]) =>
        v && typeof v === 'object' && !Array.isArray(v)
          ? Object.entries(v as Record<string, unknown>).map(([k2, v2]) => `${k}.${k2}: ${typeof v2 === 'object' ? JSON.stringify(v2) : String(v2)}`)
          : [`${k}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`],
      );
      const note = [`Chatbot handed over: ${a.reason}.`, ...lines].join('\n');
      await db.query(
        `UPDATE conversations SET department_id = COALESCE($2, department_id), status = 'open' WHERE id = $1`,
        [ev.conversationId, a.department_id],
      );
      await db.query('INSERT INTO conversation_notes (conversation_id, body) VALUES ($1, $2)', [ev.conversationId, note.slice(0, 4000)]);
    }
  }
}

/** Runs the chatbots for one stored customer message (the chatbot-runs queue). */
export async function runChatbotsForMessage(ctx: AppContext, messageId: string): Promise<boolean> {
  const { rows } = await ctx.db.query<{ tenant_id: string; conversation_id: string | null; phone_number_id: string; contact_wa_id: string; type: string; payload: Record<string, any>; name: string | null }>(
    `SELECT m.tenant_id, m.conversation_id, m.phone_number_id, m.contact_wa_id, m.type, m.payload, ct.name
       FROM messages m LEFT JOIN conversations c ON c.id = m.conversation_id LEFT JOIN contacts ct ON ct.id = c.contact_id
      WHERE m.id = $1 AND m.direction = 'inbound'`,
    [messageId],
  );
  const m = rows[0];
  if (!m?.conversation_id) return false;
  return runChatbots(ctx, {
    messageId,
    tenantId: m.tenant_id, conversationId: m.conversation_id, phoneNumberId: m.phone_number_id, waId: m.contact_wa_id,
    contactName: m.name, messageType: m.type, message: m.payload,
  });
}

/** A colleague replying from the inbox stops a running bot. */
export async function stopBots(ctx: AppContext, conversationId: string): Promise<void> {
  await ctx.db.query("UPDATE bot_sessions SET status = 'stopped', updated_at = now() WHERE conversation_id = $1 AND status = 'active'", [conversationId]);
}

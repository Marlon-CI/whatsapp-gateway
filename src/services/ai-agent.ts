import Anthropic from '@anthropic-ai/sdk';
import type { AiResult, AiTurn, BotNode } from './bot-engine.js';

export const AI_MODEL = 'claude-opus-5-5';

/** Anthropic's price for AI_MODEL in US dollars per million tokens (checked 09-12-2026). Used to show Lucelence its AI cost per company. */
export const AI_PRICE_PER_MTOK = { input: 4, output: 20, cacheWrite: 5, cacheRead: 0.2 };

export interface AiUsage {
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
}

/** What one call cost, in millionths of a US dollar (dollars per million tokens = micro-dollars per token). */
export function aiCostMicroUsd(u: AiUsage): number {
  const p = AI_PRICE_PER_MTOK;
  return Math.round(u.input_tokens * p.input + u.output_tokens * p.output + u.cache_write_tokens * p.cacheWrite + u.cache_read_tokens * p.cacheRead);
}

const HANDOVER_TOOL = {
  name: 'hand_over_to_colleague',
  description:
    'Pass the conversation to a human colleague. Use it when the customer asks for a person, is upset, wants to file a complaint or claim, ' +
    'asks about their own account, policy, balance or payment details, or asks something the instructions and knowledge do not answer.',
  input_schema: {
    type: 'object' as const,
    properties: { reason: { type: 'string', description: 'One short sentence for the colleague: what the customer needs.' } },
    required: ['reason'],
    additionalProperties: false,
  },
  strict: true,
};

function systemPrompt(node: Extract<BotNode, { type: 'ai' }>, company: string, vars: Record<string, unknown>): string {
  const known = Object.entries(vars).filter(([k]) => !k.endsWith('_choice') && k !== 'last_choice');
  return [
    `You answer customers of ${company} on WhatsApp. Keep answers short, friendly and plain: two to four sentences, no headings, no tables. ` +
      'WhatsApp shows *bold* and _italic_ only. Answer in the language the customer writes in (often Dutch or English, sometimes Sranan Tongo or Papiamentu).',
    'Only use the company instructions and knowledge below. Never invent prices, rates, policy terms, opening hours or account details. ' +
      'You cannot see customer accounts. If you cannot answer from the knowledge, or the customer wants a person, call hand_over_to_colleague.',
    'Never ask for passwords, PINs, card numbers or one-time codes. If a customer sends one, tell them not to share it and hand over.',
    node.data.instructions ? `Company instructions:\n${node.data.instructions}` : '',
    node.data.knowledge ? `Company knowledge:\n${node.data.knowledge}` : '',
    known.length ? `What the customer told the bot earlier:\n${known.map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`).join('\n')}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');
}

/** Turns the inbox history into alternating user/assistant turns, ending with the customer. */
function toMessages(history: AiTurn[]): Anthropic.Beta.BetaMessageParam[] {
  const out: Anthropic.Beta.BetaMessageParam[] = [];
  for (const turn of history.slice(-20)) {
    const role = turn.role === 'customer' ? 'user' : 'assistant';
    const last = out[out.length - 1];
    if (last && last.role === role) last.content = `${last.content as string}\n${turn.text}`;
    else out.push({ role, content: turn.text });
  }
  while (out[0]?.role === 'assistant') out.shift();
  while (out.length && out[out.length - 1]!.role === 'assistant') out.pop();
  return out;
}

/**
 * The AI agent add-on: one call to Claude per customer message. It answers from the company's
 * own instructions and knowledge, or hands the conversation to the inbox.
 */
export function createAiAgent(opts: { apiKey: string; company: string; client?: Anthropic; onUsage?: (u: AiUsage) => Promise<void> | void }) {
  const client = opts.client ?? new Anthropic({ apiKey: opts.apiKey, timeout: 60_000, maxRetries: 2 });
  return async (node: Extract<BotNode, { type: 'ai' }>, history: AiTurn[], vars: Record<string, unknown>): Promise<AiResult> => {
    const messages = toMessages(history);
    if (!messages.length) return { kind: 'handover', reason: 'No question from the customer yet' };
    const res = await client.beta.messages.create({
      model: AI_MODEL,
      max_tokens: 4000,
      thinking: { type: 'adaptive' },
      // Customer chat needs quick answers; low effort keeps replies fast and cheap.
      output_config: { effort: 'low' },
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system: [{ type: 'text', text: systemPrompt(node, opts.company, vars), cache_control: { type: 'ephemeral' } }],
      tools: [HANDOVER_TOOL],
      messages,
    } as Anthropic.Beta.MessageCreateParamsNonStreaming);
    if (opts.onUsage && res.usage) {
      await opts.onUsage({
        input_tokens: res.usage.input_tokens ?? 0,
        output_tokens: res.usage.output_tokens ?? 0,
        cache_read_tokens: res.usage.cache_read_input_tokens ?? 0,
        cache_write_tokens: res.usage.cache_creation_input_tokens ?? 0,
      });
    }

    if (res.stop_reason === 'refusal') return { kind: 'handover', reason: 'The AI agent declined this question' };
    const tool = res.content.find((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === 'tool_use' && b.name === HANDOVER_TOOL.name);
    if (tool) return { kind: 'handover', reason: String((tool.input as { reason?: string }).reason ?? 'Customer needs a colleague').slice(0, 300) };
    const text = res.content
      .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text')
      .map((b) => b.text)
      .join('\n')
      .trim();
    if (!text || res.stop_reason === 'max_tokens') return { kind: 'handover', reason: 'The AI agent had no answer' };
    return { kind: 'reply', text: text.slice(0, 4096) };
  };
}

/** Checks that a company's own Claude key works, without sending a message. Returns an error text, or null when it works. */
export async function checkAiKey(apiKey: string): Promise<string | null> {
  const client = new Anthropic({ apiKey, timeout: 20_000, maxRetries: 1 });
  try {
    await client.models.retrieve(AI_MODEL);
    return null;
  } catch (e) {
    return aiKeyProblem(e) ?? 'The key could not be checked right now. Try again in a few minutes.';
  }
}

/** A plain reason when an error means the company's own key cannot be used (wrong, no access, no credit). */
export function aiKeyProblem(e: unknown): string | null {
  if (e instanceof Anthropic.AuthenticationError) return 'Anthropic does not accept this key.';
  if (e instanceof Anthropic.PermissionDeniedError) return `This key has no access to ${AI_MODEL}.`;
  if (e instanceof Anthropic.NotFoundError) return `This key has no access to ${AI_MODEL}.`;
  // Anthropic answers a request without credit with a 400 that names the credit balance.
  if (e instanceof Anthropic.BadRequestError && /credit balance/i.test(e.message)) return 'The Anthropic account of this key has no credit left.';
  return null;
}

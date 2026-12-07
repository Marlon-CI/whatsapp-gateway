import { z } from 'zod';

/**
 * The chatbot engine. It has no database or network access: given a bot's graph, where the
 * customer is in it and what they just sent, it returns what to send and where to wait next.
 * The runtime (chatbots.ts) and the builder's test chat both use it.
 */

const id = z.string().min(1).max(64);
const next = id.nullable().optional();
const text = z.string().max(1024);

const option = z.object({ id, title: z.string().trim().min(1).max(24), description: z.string().max(72).optional(), next });

export const nodeSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('message'), id, x: z.number(), y: z.number(), data: z.object({ text: text.min(1) }), next }),
  z.object({
    type: z.literal('buttons'), id, x: z.number(), y: z.number(),
    data: z.object({ text: text.min(1), options: z.array(option.extend({ title: z.string().trim().min(1).max(20) })).min(1).max(3) }),
  }),
  z.object({
    type: z.literal('list'), id, x: z.number(), y: z.number(),
    data: z.object({ text: text.min(1), button: z.string().trim().min(1).max(20), options: z.array(option).min(1).max(10) }),
  }),
  z.object({
    type: z.literal('question'), id, x: z.number(), y: z.number(),
    data: z.object({ text: text.min(1), variable: z.string().regex(/^[a-z][a-z0-9_]{0,30}$/), validate: z.enum(['text', 'number', 'email', 'date', 'phone']).default('text') }),
    next,
  }),
  z.object({
    type: z.literal('condition'), id, x: z.number(), y: z.number(),
    data: z.object({
      variable: z.string().max(40).default(''),
      op: z.enum(['equals', 'contains', 'gt', 'lt', 'exists', 'office_hours']),
      value: z.string().max(200).default(''),
    }),
    next,
    else_next: next,
  }),
  z.object({
    type: z.literal('handover'), id, x: z.number(), y: z.number(),
    data: z.object({ text: text.optional(), department_id: z.string().uuid().nullable().optional() }),
  }),
  z.object({
    type: z.literal('ai'), id, x: z.number(), y: z.number(),
    data: z.object({
      instructions: z.string().max(4000).default(''),
      knowledge: z.string().max(20000).default(''),
      max_turns: z.number().int().min(1).max(30).default(8),
      department_id: z.string().uuid().nullable().optional(),
    }),
  }),
  z.object({
    type: z.literal('flow'), id, x: z.number(), y: z.number(),
    data: z.object({
      text: text.min(1),
      flow_id: z.string().regex(/^\d{1,30}$/),
      cta: z.string().trim().min(1).max(30),
      screen: z.string().max(64).optional(),
      variable: z.string().regex(/^[a-z][a-z0-9_]{0,30}$/),
    }),
    next,
  }),
  z.object({
    type: z.literal('api'), id, x: z.number(), y: z.number(),
    data: z.object({
      // The company's own system. ChatShout posts the answers so far and saves the JSON reply.
      url: z.string().max(500).regex(/^https:\/\/[^\s]+$/, 'Use an https:// address'),
      variable: z.string().regex(/^[a-z][a-z0-9_]{0,30}$/),
    }),
    next,
    else_next: next,
  }),
  z.object({ type: z.literal('label'), id, x: z.number(), y: z.number(), data: z.object({ tag: z.string().trim().min(1).max(40) }), next }),
  z.object({ type: z.literal('end'), id, x: z.number(), y: z.number(), data: z.object({ text: text.optional() }) }),
]);
export type BotNode = z.infer<typeof nodeSchema>;

export const flowSchema = z
  .object({ start: id.nullable(), nodes: z.array(nodeSchema).max(200) })
  .superRefine((f, c) => {
    const ids = new Set<string>();
    for (const n of f.nodes) {
      if (ids.has(n.id)) c.addIssue({ code: 'custom', message: `Two steps share the id ${n.id}` });
      ids.add(n.id);
    }
    if (f.start && !ids.has(f.start)) c.addIssue({ code: 'custom', message: 'The start step does not exist' });
    for (const n of f.nodes) {
      for (const target of targets(n)) if (!ids.has(target)) c.addIssue({ code: 'custom', message: `Step ${n.id} points to a missing step` });
    }
  });
export type BotFlow = z.infer<typeof flowSchema>;

/** The steps a node can lead to. */
export function targets(n: BotNode): string[] {
  const out: (string | null | undefined)[] = [];
  if ('next' in n) out.push(n.next);
  if (n.type === 'condition' || n.type === 'api') out.push(n.else_next);
  if (n.type === 'buttons' || n.type === 'list') out.push(...n.data.options.map((o) => o.next));
  return out.filter((t): t is string => !!t);
}

export interface BotState {
  node: string | null; // the step waiting for the customer's answer
  vars: Record<string, unknown>;
  status: 'active' | 'handover' | 'done';
  retries: number;
  ai_turns: number;
}

/** What the customer sent, simplified from Meta's message. */
export type BotInput =
  | { kind: 'start'; text?: string }
  | { kind: 'text'; text: string }
  | { kind: 'choice'; id: string; title: string }
  | { kind: 'flow'; data: Record<string, unknown> }
  | { kind: 'other'; type: string };

export type BotAction =
  | { kind: 'send'; payload: Record<string, unknown>; preview: string }
  | { kind: 'handover'; department_id: string | null; reason: string }
  | { kind: 'label'; tag: string };

export interface AiTurn {
  role: 'customer' | 'business';
  text: string;
}
export type AiResult = { kind: 'reply'; text: string } | { kind: 'handover'; reason: string };

export interface EngineDeps {
  /** The AI agent. Missing when the company has no AI add-on or no API key is set. */
  ai?: (node: Extract<BotNode, { type: 'ai' }>, history: AiTurn[], vars: Record<string, unknown>) => Promise<AiResult>;
  history?: () => Promise<AiTurn[]>;
  /** Calls the company's own system for an API step. Missing in the test chat: the step then fails. */
  callApi?: (url: string, vars: Record<string, unknown>) => Promise<unknown>;
  /** For the office-hours condition. */
  now?: Date;
  timezone?: string;
  contactName?: string | null;
  flowToken?: string;
  language?: BotLanguage;
}

const MAX_STEPS = 40;
const MAX_RETRIES = 2;

/** Converts an inbound message in Meta's format to a bot input. */
export function inputFromMessage(type: string, message: Record<string, any>): BotInput {
  if (type === 'text') return { kind: 'text', text: String(message.text?.body ?? '') };
  if (type === 'button') return { kind: 'text', text: String(message.button?.text ?? '') };
  if (type === 'interactive') {
    const i = message.interactive ?? {};
    if (i.type === 'button_reply') return { kind: 'choice', id: String(i.button_reply?.id ?? ''), title: String(i.button_reply?.title ?? '') };
    if (i.type === 'list_reply') return { kind: 'choice', id: String(i.list_reply?.id ?? ''), title: String(i.list_reply?.title ?? '') };
    if (i.type === 'nfm_reply') {
      try {
        const data = JSON.parse(String(i.nfm_reply?.response_json ?? '{}'));
        delete data.flow_token;
        return { kind: 'flow', data };
      } catch {
        return { kind: 'flow', data: {} };
      }
    }
  }
  return { kind: 'other', type };
}

export function fill(template: string, vars: Record<string, unknown>, contactName?: string | null): string {
  return template.replace(/\{\{\s*([a-z][a-z0-9_.]*)\s*\}\}/gi, (_m, key: string) => {
    if (key === 'name' || key === 'contact.name') return contactName ?? String(vars.name ?? '');
    const v = key.split('.').reduce<any>((o, k) => (o == null ? undefined : o[k]), vars);
    return v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
  });
}

const textMsg = (body: string): BotAction => ({ kind: 'send', payload: { type: 'text', text: { body, preview_url: false } }, preview: body.slice(0, 140) });

function prompt(n: BotNode, vars: Record<string, unknown>, deps: EngineDeps): BotAction | null {
  const f = (s: string) => fill(s, vars, deps.contactName);
  switch (n.type) {
    case 'buttons':
      return {
        kind: 'send',
        payload: {
          type: 'interactive',
          interactive: { type: 'button', body: { text: f(n.data.text) }, action: { buttons: n.data.options.map((o) => ({ type: 'reply', reply: { id: o.id, title: o.title } })) } },
        },
        preview: f(n.data.text).slice(0, 140),
      };
    case 'list':
      return {
        kind: 'send',
        payload: {
          type: 'interactive',
          interactive: {
            type: 'list',
            body: { text: f(n.data.text) },
            action: {
              button: n.data.button,
              sections: [{ title: n.data.button.slice(0, 24), rows: n.data.options.map((o) => ({ id: o.id, title: o.title, ...(o.description ? { description: o.description } : {}) })) }],
            },
          },
        },
        preview: f(n.data.text).slice(0, 140),
      };
    case 'question':
      return textMsg(f(n.data.text));
    case 'flow':
      return {
        kind: 'send',
        payload: {
          type: 'interactive',
          interactive: {
            type: 'flow',
            body: { text: f(n.data.text) },
            action: {
              name: 'flow',
              parameters: {
                flow_message_version: '3',
                flow_token: deps.flowToken ?? 'unused',
                flow_id: n.data.flow_id,
                flow_cta: n.data.cta,
                flow_action: 'navigate',
                ...(n.data.screen ? { flow_action_payload: { screen: n.data.screen } } : {}),
              },
            },
          },
        },
        preview: `[form] ${n.data.cta}`,
      };
    default:
      return null;
  }
}

const VALIDATORS: Record<string, (s: string) => boolean> = {
  text: (s) => s.trim().length > 0,
  number: (s) => /^-?\d+([.,]\d+)?$/.test(s.trim()),
  email: (s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.trim()),
  date: (s) => /^\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}$|^\d{4}-\d{2}-\d{2}$/.test(s.trim()),
  phone: (s) => /^\+?[\d\s-]{7,16}$/.test(s.trim()),
};
/** The bot's own fixed texts, in the bot's language. */
export const BOT_TEXT = {
  en: {
    text: 'Please type your answer.', number: 'Please answer with a number.', email: 'That does not look like an email address. Please try again.',
    date: 'Please give a date like 25-12-2026.', phone: 'Please give a phone number.', choose: 'Please choose one of the options.',
    form: 'Please use the form button above.', ask: 'Please type your question.', colleague: 'I will pass you to a colleague.',
  },
  nl: {
    text: 'Typ alstublieft uw antwoord.', number: 'Antwoord alstublieft met een getal.', email: 'Dat lijkt geen e-mailadres. Probeer het opnieuw.',
    date: 'Geef alstublieft een datum, bijvoorbeeld 25-12-2026.', phone: 'Geef alstublieft een telefoonnummer.', choose: 'Kies alstublieft een van de opties.',
    form: 'Gebruik alstublieft de formulierknop hierboven.', ask: 'Typ alstublieft uw vraag.', colleague: 'Ik geef u door aan een collega.',
  },
  pap: {
    text: 'Por fabor skirbi bo kontesta.', number: 'Por fabor kontestá ku un number.', email: 'Esei no ta parse un adrès di email. Purba atrobe.',
    date: 'Por fabor duna un fecha, por ehèmpel 25-12-2026.', phone: 'Por fabor duna un number di telefon.', choose: 'Por fabor skohe un di e opshonnan.',
    form: 'Por fabor usa e boton di formulario ariba.', ask: 'Por fabor skirbi bo pregunta.', colleague: 'Mi ta pasa bo pa un koléga.',
  },
  es: {
    text: 'Por favor escriba su respuesta.', number: 'Por favor responda con un número.', email: 'Eso no parece un correo electrónico. Inténtelo de nuevo.',
    date: 'Por favor indique una fecha, por ejemplo 25-12-2026.', phone: 'Por favor indique un número de teléfono.', choose: 'Por favor elija una de las opciones.',
    form: 'Por favor use el botón del formulario de arriba.', ask: 'Por favor escriba su pregunta.', colleague: 'Le paso con un colega.',
  },
} as const;
export type BotLanguage = keyof typeof BOT_TEXT;

function inOfficeHours(value: string, now: Date, timezone: string): boolean {
  // value: "08:00-16:30" and optional days "mon-fri".
  const m = /^(\d{2}):(\d{2})-(\d{2}):(\d{2})(?:\s+(mon-fri|mon-sat|all))?$/.exec(value.trim());
  if (!m) return false;
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour: '2-digit', minute: '2-digit', weekday: 'short', hour12: false }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  const minutes = Number(get('hour')) % 24 * 60 + Number(get('minute'));
  const day = get('weekday');
  const days = m[5] ?? 'mon-fri';
  if (days === 'mon-fri' && (day === 'Sat' || day === 'Sun')) return false;
  if (days === 'mon-sat' && day === 'Sun') return false;
  return minutes >= Number(m[1]) * 60 + Number(m[2]) && minutes < Number(m[3]) * 60 + Number(m[4]);
}

function check(n: Extract<BotNode, { type: 'condition' }>, vars: Record<string, unknown>, deps: EngineDeps): boolean {
  if (n.data.op === 'office_hours') return inOfficeHours(n.data.value, deps.now ?? new Date(), deps.timezone ?? 'America/Paramaribo');
  const raw = n.data.variable.split('.').reduce<any>((o, k) => (o == null ? undefined : o[k]), vars);
  const v = raw == null ? '' : String(raw).trim().toLowerCase();
  const want = n.data.value.trim().toLowerCase();
  switch (n.data.op) {
    case 'exists':
      return v !== '';
    case 'equals':
      return v === want;
    case 'contains':
      return want !== '' && v.includes(want);
    case 'gt':
    case 'lt': {
      const a = Number(v.replace(',', '.'));
      const b = Number(want.replace(',', '.'));
      if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
      return n.data.op === 'gt' ? a > b : a < b;
    }
  }
}

function matchOption(n: Extract<BotNode, { type: 'buttons' | 'list' }>, input: BotInput) {
  if (input.kind === 'choice') return n.data.options.find((o) => o.id === input.id) ?? n.data.options.find((o) => o.title === input.title);
  if (input.kind === 'text') {
    const t = input.text.trim().toLowerCase();
    const num = Number(t);
    if (Number.isInteger(num) && num >= 1 && num <= n.data.options.length) return n.data.options[num - 1];
    return n.data.options.find((o) => o.title.toLowerCase() === t);
  }
  return undefined;
}

/**
 * Runs the bot for one customer message. Returns the new state and the actions in order.
 * A start input begins at the flow's start step.
 */
export async function step(flow: BotFlow, state: BotState, input: BotInput, deps: EngineDeps = {}): Promise<{ state: BotState; actions: BotAction[] }> {
  const s: BotState = { ...state, vars: { ...state.vars } };
  const say = BOT_TEXT[deps.language ?? 'en'];
  const actions: BotAction[] = [];
  const byId = new Map(flow.nodes.map((n) => [n.id, n]));
  const handover = (department: string | null | undefined, reason: string, textOut?: string) => {
    if (textOut) actions.push(textMsg(fill(textOut, s.vars, deps.contactName)));
    actions.push({ kind: 'handover', department_id: department ?? null, reason });
    s.status = 'handover';
    s.node = null;
  };
  const inputText = input.kind === 'text' || (input.kind === 'start' && input.text) ? (input as { text: string }).text : input.kind === 'choice' ? input.title : '';

  async function runAi(n: Extract<BotNode, { type: 'ai' }>) {
    if (!deps.ai) return handover(n.data.department_id, 'The AI agent is not switched on for this company');
    if (s.ai_turns >= n.data.max_turns) return handover(n.data.department_id, 'The AI agent reached its limit of answers');
    s.ai_turns += 1;
    const history = deps.history ? await deps.history() : inputText ? [{ role: 'customer' as const, text: inputText }] : [];
    let res: AiResult;
    try {
      res = await deps.ai(n, history, s.vars);
    } catch {
      res = { kind: 'handover', reason: 'The AI agent could not answer' };
    }
    if (res.kind === 'handover') return handover(n.data.department_id, `AI agent: ${res.reason}`);
    actions.push(textMsg(res.text));
    s.node = n.id;
  }

  // 1. Handle the answer to the step the bot is waiting on.
  let cursor: string | null | undefined = null;
  if (input.kind === 'start') {
    cursor = flow.start;
  } else {
    const waiting = s.node ? byId.get(s.node) : undefined;
    if (!waiting) return { state: { ...s, status: 'done', node: null }, actions };
    let ok = true;
    switch (waiting.type) {
      case 'buttons':
      case 'list': {
        const o = matchOption(waiting, input);
        if (o) {
          s.vars[`${waiting.id}_choice`] = o.title;
          s.vars.last_choice = o.title;
          cursor = o.next;
        } else ok = false;
        break;
      }
      case 'question': {
        const t = input.kind === 'text' ? input.text : input.kind === 'choice' ? input.title : '';
        if (VALIDATORS[waiting.data.validate]!(t)) {
          s.vars[waiting.data.variable] = t.trim();
          cursor = waiting.next;
        } else ok = false;
        break;
      }
      case 'flow': {
        if (input.kind === 'flow') {
          s.vars[waiting.data.variable] = input.data;
          cursor = waiting.next;
        } else ok = false;
        break;
      }
      case 'ai': {
        if (!inputText) {
          actions.push(textMsg(say.ask));
          return { state: s, actions };
        }
        await runAi(waiting);
        return { state: s, actions };
      }
      default:
        cursor = null;
    }
    if (!ok) {
      s.retries += 1;
      if (s.retries > MAX_RETRIES) {
        handover(null, 'The customer did not give a valid answer', say.colleague);
        return { state: s, actions };
      }
      const why = waiting.type === 'question' ? say[waiting.data.validate] : waiting.type === 'flow' ? say.form : say.choose;
      actions.push(textMsg(why));
      const again = prompt(waiting, s.vars, deps);
      if (again) actions.push(again);
      return { state: s, actions };
    }
    s.retries = 0;
  }

  // 2. Walk the graph until a step waits for the customer or the bot ends.
  for (let i = 0; i < MAX_STEPS; i++) {
    const n = cursor ? byId.get(cursor) : undefined;
    if (!n) {
      s.status = 'done';
      s.node = null;
      return { state: s, actions };
    }
    switch (n.type) {
      case 'message':
        actions.push(textMsg(fill(n.data.text, s.vars, deps.contactName)));
        cursor = n.next;
        continue;
      case 'condition':
        cursor = check(n, s.vars, deps) ? n.next : n.else_next;
        continue;
      case 'label':
        actions.push({ kind: 'label', tag: n.data.tag });
        cursor = n.next;
        continue;
      case 'api': {
        const url = n.data.url.replace(/\{\{\s*([a-z][a-z0-9_.]*)\s*\}\}/gi, (_m, k: string) => encodeURIComponent(fill(`{{${k}}}`, s.vars, deps.contactName)));
        try {
          if (!deps.callApi) throw new Error('No connection in the test chat');
          s.vars[n.data.variable] = await deps.callApi(url, s.vars);
          cursor = n.next;
        } catch {
          cursor = n.else_next;
        }
        continue;
      }
      case 'buttons':
      case 'list':
      case 'question':
      case 'flow':
        actions.push(prompt(n, s.vars, deps)!);
        s.node = n.id;
        s.status = 'active';
        return { state: s, actions };
      case 'ai':
        await runAi(n);
        return { state: s, actions };
      case 'handover':
        handover(n.data.department_id, 'the customer reached a hand-over step', n.data.text);
        return { state: s, actions };
      case 'end':
        if (n.data.text) actions.push(textMsg(fill(n.data.text, s.vars, deps.contactName)));
        s.status = 'done';
        s.node = null;
        return { state: s, actions };
    }
  }
  handover(null, 'The bot went round in a loop');
  return { state: s, actions };
}

export const newState = (): BotState => ({ node: null, vars: {}, status: 'active', retries: 0, ai_turns: 0 });

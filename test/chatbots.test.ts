/**
 * Chatbots: the engine (buttons, questions, conditions, Flows forms, AI agent, handover) and the
 * runtime on customer messages. The database part runs when TEST_DATABASE_URL is set.
 */
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { loadConfig } from '../src/config.js';
import { createDb, migrate, type Db } from '../src/db.js';
import { GraphClient } from '../src/lib/graph.js';
import { encrypt } from '../src/lib/crypto.js';
import { buildServer } from '../src/server.js';
import { handleEvent } from '../src/services/handle-events.js';
import { flowSchema, inputFromMessage, newState, step, type BotFlow } from '../src/services/bot-engine.js';
import { runChatbotsForMessage } from '../src/services/chatbots.js';
import { apiCaller, isPrivateAddress } from '../src/services/bot-api.js';
import type { AppContext } from '../src/context.js';

const DB_URL = process.env.TEST_DATABASE_URL;
const CSRF = { 'x-requested-with': 'gateway' };
const ADMIN = { authorization: 'Bearer admin-token-for-tests-0123456789' };
const log = { warn: () => {} };

const flow: BotFlow = flowSchema.parse({
  start: 'menu',
  nodes: [
    { id: 'menu', type: 'buttons', x: 0, y: 0, data: { text: 'Hi {{name}}, what do you need?', options: [
      { id: 'claim', title: 'Report damage', next: 'policy' },
      { id: 'q', title: 'A question', next: 'ai' },
      { id: 'form', title: 'Fill in a form', next: 'form' },
    ] } },
    { id: 'policy', type: 'question', x: 0, y: 0, data: { text: 'What is your policy number?', variable: 'policy', validate: 'number' }, next: 'big' },
    { id: 'big', type: 'condition', x: 0, y: 0, data: { variable: 'policy', op: 'gt', value: '500000' }, next: 'vip', else_next: 'claims' },
    { id: 'vip', type: 'handover', x: 0, y: 0, data: { text: 'A senior colleague will help you.' } },
    { id: 'claims', type: 'handover', x: 0, y: 0, data: { text: 'Thanks, policy {{policy}}. A claims colleague will answer.' } },
    { id: 'ai', type: 'ai', x: 0, y: 0, data: { instructions: 'Answer about car insurance.', knowledge: 'Office hours 8-16.', max_turns: 2 } },
    { id: 'form', type: 'flow', x: 0, y: 0, data: { text: 'Please fill in the form.', flow_id: '123456', cta: 'Open form', variable: 'claim_form' }, next: 'thanks' },
    { id: 'thanks', type: 'end', x: 0, y: 0, data: { text: 'Received, {{claim_form.plate}}.' } },
  ],
});

describe('chatbot engine', () => {
  it('rejects a graph that points to a missing step', () => {
    expect(flowSchema.safeParse({ start: 'a', nodes: [{ id: 'a', type: 'message', x: 0, y: 0, data: { text: 'x' }, next: 'zz' }] }).success).toBe(false);
  });

  it('asks, validates, stores answers and branches to the right handover', async () => {
    let r = await step(flow, newState(), { kind: 'start', text: 'hallo' }, { contactName: 'Anita' });
    expect(r.actions[0]).toMatchObject({ kind: 'send', payload: { type: 'interactive', interactive: { type: 'button', body: { text: 'Hi Anita, what do you need?' } } } });
    expect(r.state).toMatchObject({ node: 'menu', status: 'active' });

    r = await step(flow, r.state, inputFromMessage('interactive', { interactive: { type: 'button_reply', button_reply: { id: 'claim', title: 'Report damage' } } }));
    expect(r.state.node).toBe('policy');
    r = await step(flow, r.state, { kind: 'text', text: 'weet ik niet' });
    expect(r.actions.map((a) => a.kind === 'send' && a.preview)).toEqual(['Please answer with a number.', 'What is your policy number?']);
    r = await step(flow, r.state, { kind: 'text', text: '1234' });
    expect(r.state).toMatchObject({ status: 'handover', vars: { policy: '1234' } });
    expect(r.actions).toEqual([
      expect.objectContaining({ preview: 'Thanks, policy 1234. A claims colleague will answer.' }),
      { kind: 'handover', department_id: null, reason: 'the customer reached a hand-over step' },
    ]);
  });

  it('accepts a typed number for a button and hands over after repeated wrong answers', async () => {
    let r = await step(flow, newState(), { kind: 'start' });
    r = await step(flow, r.state, { kind: 'text', text: '1' });
    expect(r.state.node).toBe('policy');
    for (let i = 0; i < 3; i++) r = await step(flow, r.state, { kind: 'text', text: 'abc' });
    expect(r.state.status).toBe('handover');
  });

  it('sends a WhatsApp Flows form and stores the answers', async () => {
    let r = await step(flow, newState(), { kind: 'start' }, { flowToken: 'cs:1' });
    r = await step(flow, r.state, { kind: 'choice', id: 'form', title: 'Fill in a form' }, { flowToken: 'cs:1' });
    expect(r.actions[0]).toMatchObject({ payload: { interactive: { type: 'flow', action: { name: 'flow', parameters: { flow_id: '123456', flow_cta: 'Open form', flow_token: 'cs:1', flow_message_version: '3' } } } } });
    const reply = inputFromMessage('interactive', { interactive: { type: 'nfm_reply', nfm_reply: { name: 'flow', response_json: '{"flow_token":"cs:1","plate":"PA-12-34"}' } } });
    r = await step(flow, r.state, reply);
    expect(r.state).toMatchObject({ status: 'done', vars: { claim_form: { plate: 'PA-12-34' } } });
    expect(r.actions[0]).toMatchObject({ preview: 'Received, PA-12-34.' });
  });

  it('lets the AI agent answer, then hands over at its limit or when it has no AI', async () => {
    const ai = async (_n: any, history: any[]) => ({ kind: 'reply' as const, text: `AI: ${history.at(-1)?.text}` });
    let r = await step(flow, newState(), { kind: 'start' });
    r = await step(flow, r.state, { kind: 'choice', id: 'q', title: 'A question' }, { ai, history: async () => [{ role: 'customer', text: 'A question' }] });
    expect(r.actions[0]).toMatchObject({ preview: 'AI: A question' });
    r = await step(flow, r.state, { kind: 'text', text: 'When are you open?' }, { ai, history: async () => [{ role: 'customer', text: 'When are you open?' }] });
    expect(r.actions[0]).toMatchObject({ preview: 'AI: When are you open?' });
    r = await step(flow, r.state, { kind: 'text', text: 'And Saturday?' }, { ai });
    expect(r.state.status).toBe('handover');

    let s = await step(flow, newState(), { kind: 'start' });
    s = await step(flow, s.state, { kind: 'choice', id: 'q', title: 'A question' });
    expect(s.actions).toEqual([{ kind: 'handover', department_id: null, reason: 'The AI agent is not switched on for this company' }]);
  });

  it('looks up data in the company system, labels the contact, and takes the else route on failure', async () => {
    const f = flowSchema.parse({
      start: 'q',
      nodes: [
        { id: 'q', type: 'question', x: 0, y: 0, data: { text: 'Policy?', variable: 'policy', validate: 'number' }, next: 'tag' },
        { id: 'tag', type: 'label', x: 0, y: 0, data: { tag: 'claims' }, next: 'look' },
        { id: 'look', type: 'api', x: 0, y: 0, data: { url: 'https://api.example.com/claims?policy={{policy}}', variable: 'claim' }, next: 'ok', else_next: 'fail' },
        { id: 'ok', type: 'end', x: 0, y: 0, data: { text: 'Your claim is {{claim.status}}.' } },
        { id: 'fail', type: 'handover', x: 0, y: 0, data: { text: 'We cannot look it up now.' } },
      ],
    });
    let urlSeen = '';
    const callApi = async (url: string) => ((urlSeen = url), { status: 'approved' });
    let r = await step(f, newState(), { kind: 'start' });
    r = await step(f, r.state, { kind: 'text', text: '42 ' }, { callApi });
    expect(urlSeen).toBe('https://api.example.com/claims?policy=42');
    expect(r.actions).toEqual([{ kind: 'label', tag: 'claims' }, expect.objectContaining({ preview: 'Your claim is approved.' })]);
    r = await step(f, newState(), { kind: 'start' });
    r = await step(f, r.state, { kind: 'text', text: '42' });
    expect(r.state.status).toBe('handover');
  });

  it('refuses to call private addresses', async () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '::1', 'fd00::1', '::ffff:10.0.0.1']) expect(isPrivateAddress(ip)).toBe(true);
    expect(isPrivateAddress('8.8.8.8')).toBe(false);
    const call = apiCaller({ conversationId: 'c', waId: 'w', resolve: async () => ['10.0.0.5'], fetchImpl: async () => new Response('{}') });
    await expect(call('https://intranet.example/x', {})).rejects.toThrow('Address not allowed');
    await expect(call('http://example.com/x', {})).rejects.toThrow();
    const ok = apiCaller({ conversationId: 'c', waId: 'w', secret: 's', resolve: async () => ['93.184.216.34'], fetchImpl: async (_u, init) => new Response(JSON.stringify({ sig: (init!.headers as any)['X-Gateway-Signature'].slice(0, 2) })) });
    expect(await ok('https://example.com/x', { a: 1 })).toEqual({ sig: 't=' });
  });

  it('checks office hours in the office time zone', async () => {
    const f = flowSchema.parse({
      start: 'c',
      nodes: [
        { id: 'c', type: 'condition', x: 0, y: 0, data: { variable: '', op: 'office_hours', value: '08:00-16:30 mon-fri' }, next: 'open', else_next: 'closed' },
        { id: 'open', type: 'end', x: 0, y: 0, data: { text: 'open' } },
        { id: 'closed', type: 'end', x: 0, y: 0, data: { text: 'closed' } },
      ],
    });
    // Monday 7 Dec 2026, 12:00 in Paramaribo is 15:00 UTC.
    const at = (iso: string) => step(f, newState(), { kind: 'start' }, { now: new Date(iso), timezone: 'America/Paramaribo' });
    expect((await at('2026-12-07T15:00:00Z')).actions[0]).toMatchObject({ preview: 'open' });
    expect((await at('2026-12-07T21:00:00Z')).actions[0]).toMatchObject({ preview: 'closed' });
    expect((await at('2026-12-12T15:00:00Z')).actions[0]).toMatchObject({ preview: 'closed' });
  });
});

describe.skipIf(!DB_URL)('chatbots on customer messages', () => {
  let db: Db;
  let app: FastifyInstance;
  let ctx: AppContext;
  const sent: string[] = [];
  const botJobs: string[] = [];

  beforeAll(async () => {
    db = createDb(DB_URL!);
    await db.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrate(db);
    const config = loadConfig({ NODE_ENV: 'test', ADMIN_TOKEN: 'admin-token-for-tests-0123456789', ENCRYPTION_KEY: randomBytes(32).toString('base64') });
    const send = { add: async (_n: string, d: { messageId: string }) => void sent.push(d.messageId), close: async () => {} };
    const bots = { add: async (_n: string, d: { messageId: string }) => void botJobs.push(d.messageId), close: async () => {} };
    const noop = { add: async () => {}, close: async () => {} };
    ctx = {
      config, db, graph: new GraphClient({ baseUrl: 'https://graph.test', version: 'v25.0' }), queues: { send, delivery: noop, bots } as any,
      ai: async (_n, history) => (/mens|person/i.test(history.at(-1)?.text ?? '') ? { kind: 'handover', reason: 'Customer asks for a person' } : { kind: 'reply', text: 'We are open 8 to 4.' }),
    };
    app = await buildServer(ctx, { logger: false });
  });
  afterAll(async () => {
    await app?.close();
    await db?.end();
  });

  async function login(email: string, password: string) {
    const res = await app.inject({ method: 'POST', url: '/auth/login', payload: { email, password } });
    const c = res.cookies.find((x) => x.name === 'gw_session');
    return { cookie: `gw_session=${c?.value}`, ...CSRF };
  }
  /** A customer message arrives and the queued bot job runs. */
  async function customer(from: string, id: string, message: Record<string, any>) {
    await handleEvent(ctx, { type: 'message.received', phoneNumberId: 'PN1', waMessageId: id, from, contactName: 'Kavita', messageType: message.type, timestamp: String(Math.floor(Date.now() / 1000)), message }, log);
    const job = botJobs.pop();
    return job ? runChatbotsForMessage(ctx, job) : false;
  }
  const text = (body: string) => ({ type: 'text', text: { body } });

  it('builds, switches on, runs and hands over to a department', async () => {
    const tenant = (await app.inject({ method: 'POST', url: '/admin/tenants', headers: ADMIN, payload: { name: 'Demo Verzekeringen' } })).json();
    const admin = (await app.inject({ method: 'POST', url: `/admin/tenants/${tenant.id}/users`, headers: ADMIN, payload: { name: 'Admin', email: 'admin@verz.sr' } })).json();
    const a = await login('admin@verz.sr', admin.password);
    const office = (await app.inject({ method: 'GET', url: '/v1/offices', headers: a })).json().data[0];
    const waba = await db.query<{ id: string }>('INSERT INTO waba_accounts (tenant_id, waba_id, business_token_enc) VALUES ($1, $2, $3) RETURNING id', [tenant.id, 'WABA1', encrypt('token', ctx.config.ENCRYPTION_KEY)]);
    await db.query("INSERT INTO phone_numbers (tenant_id, waba_account_id, phone_number_id, display_phone, office_id) VALUES ($1, $2, 'PN1', '+597 555 0000', $3)", [tenant.id, waba.rows[0]!.id, office.id]);
    const claims = (await app.inject({ method: 'POST', url: '/v1/departments', headers: a, payload: { name: 'Claims', office_id: office.id } })).json();

    // A company user without the chatbot permission can look but not change.
    const user = (await app.inject({ method: 'POST', url: '/v1/users', headers: a, payload: { name: 'Agent', email: 'agent@verz.sr', role: 'company_user' } })).json();
    const u = await login('agent@verz.sr', user.password);
    expect((await app.inject({ method: 'POST', url: '/v1/chatbots', headers: u, payload: { name: 'x' } })).statusCode).toBe(403);

    const bot = (await app.inject({ method: 'POST', url: '/v1/chatbots', headers: a, payload: { name: 'Welkom' } })).json();
    expect(bot.flow.nodes.length).toBeGreaterThan(2);
    expect(bot.enabled).toBe(false);

    const graph = structuredClone(flow);
    (graph.nodes.find((n) => n.id === 'claims') as any).data.department_id = claims.id;
    (graph.nodes.find((n) => n.id === 'ai') as any).data.department_id = claims.id;
    const bad = await app.inject({ method: 'PUT', url: `/v1/chatbots/${bot.id}`, headers: a, payload: { flow: { start: 'nope', nodes: [] } } });
    expect(bad.statusCode).toBe(400);
    const saved = await app.inject({ method: 'PUT', url: `/v1/chatbots/${bot.id}`, headers: a, payload: { flow: graph, enabled: true } });
    expect(saved.statusCode).toBe(200);

    // Test chat in the builder: nothing is sent.
    const sim = (await app.inject({ method: 'POST', url: `/v1/chatbots/${bot.id}/simulate`, headers: a, payload: { input: { kind: 'start', text: 'hoi' } } })).json();
    expect(sim.state.node).toBe('menu');
    expect(sent).toHaveLength(0);

    // A customer writes: the bot answers with buttons.
    expect(await customer('5978001111', 'wamid.1', text('Goedemorgen'))).toBe(true);
    expect(sent).toHaveLength(1);
    const conv = (await app.inject({ method: 'GET', url: '/v1/conversations', headers: a })).json().data[0];
    await customer('5978001111', 'wamid.2', { type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: 'claim', title: 'Report damage' } } });
    await customer('5978001111', 'wamid.3', text('1234'));
    const detail = (await app.inject({ method: 'GET', url: `/v1/conversations/${conv.id}`, headers: a })).json();
    expect(detail.department_id).toBe(claims.id);
    expect(detail.messages.filter((m: any) => m.source === 'bot')).toHaveLength(3);
    expect(detail.notes[0].body).toContain('policy: 1234');

    // After a handover the bot stays out of this conversation for 24 hours.
    expect(await customer('5978001111', 'wamid.4', text('Hallo?'))).toBe(false);

    // The AI agent: off for the company until the Lucelence admin switches it on.
    await customer('5978002222', 'wamid.5', text('Hoi'));
    await customer('5978002222', 'wamid.6', { type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: 'q', title: 'A question' } } });
    let s = (await db.query("SELECT status FROM bot_sessions ORDER BY started_at DESC LIMIT 1")).rows[0];
    expect(s.status).toBe('handover');

    await app.inject({ method: 'PATCH', url: `/admin/tenants/${tenant.id}`, headers: ADMIN, payload: { ai_agent: true } });
    await customer('5978003333', 'wamid.7', text('Hoi'));
    await customer('5978003333', 'wamid.8', { type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: 'q', title: 'A question' } } });
    const c3 = (await db.query<{ id: string }>("SELECT c.id FROM conversations c JOIN contacts ct ON ct.id = c.contact_id WHERE ct.wa_id = '5978003333'")).rows[0]!.id;
    const last = await db.query("SELECT payload FROM messages WHERE conversation_id = $1 AND source = 'bot' ORDER BY created_at DESC LIMIT 1", [c3]);
    expect(last.rows[0].payload.text.body).toBe('We are open 8 to 4.');
    await customer('5978003333', 'wamid.9', text('Ik wil een mens spreken'));
    s = (await db.query("SELECT status FROM bot_sessions s WHERE conversation_id = $1", [c3])).rows[0];
    expect(s.status).toBe('handover');
    const note = await db.query('SELECT body FROM conversation_notes WHERE conversation_id = $1', [c3]);
    expect(note.rows[0].body).toContain('AI agent: Customer asks for a person');
    // One AI reply is billable; the hand-over is counted apart and never billed.
    const counters = await db.query<{ metric: string; count: string }>("SELECT metric, count FROM usage_counters WHERE tenant_id = $1 AND metric LIKE 'ai_%'", [tenant.id]);
    expect(Object.fromEntries(counters.rows.map((r) => [r.metric, Number(r.count)]))).toEqual({ ai_answers: 1, ai_handovers: 1 });

    // A colleague replying stops a running bot.
    await customer('5978004444', 'wamid.10', text('Hoi'));
    const c4 = (await app.inject({ method: 'GET', url: '/v1/conversations', headers: a })).json().data.find((c: any) => c.contact_wa_id === '5978004444' || c.wa_id === '5978004444');
    expect((await app.inject({ method: 'POST', url: `/v1/conversations/${c4.id}/messages`, headers: a, payload: { text: 'Ik help u verder.' } })).statusCode).toBe(202);
    expect(await customer('5978004444', 'wamid.11', text('1'))).toBe(false);

    const list = (await app.inject({ method: 'GET', url: '/v1/chatbots', headers: u })).json();
    expect(list.data[0]).toMatchObject({ name: 'Welkom', enabled: true, chats_30d: 4, handover_30d: 3 });
    expect(list.ai_agent).toBe(true);
  });
});

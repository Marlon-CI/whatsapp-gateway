/**
 * Shared inbox: conversations from webhooks, department visibility, the 24-hour window, assignment,
 * notes, saved replies and coexistence echoes. Runs when TEST_DATABASE_URL is set.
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
import { parseMetaWebhook } from '../src/services/meta-events.js';
import { previewOf, windowOpen } from '../src/services/conversations.js';
import type { AppContext } from '../src/context.js';

const DB_URL = process.env.TEST_DATABASE_URL;
const CSRF = { 'x-requested-with': 'gateway' };
const ADMIN = { authorization: 'Bearer admin-token-for-tests-0123456789' };
const log = { warn: () => {} };

describe('inbox helpers', () => {
  it('opens the window for 24 hours after the customer writes', () => {
    const now = new Date('2026-12-07T12:00:00Z');
    expect(windowOpen(null, now)).toBe(false);
    expect(windowOpen(new Date('2026-12-06T13:00:00Z'), now)).toBe(true);
    expect(windowOpen(new Date('2026-12-06T11:00:00Z'), now)).toBe(false);
  });
  it('previews messages for the list', () => {
    expect(previewOf('text', { text: { body: 'Hallo' } })).toBe('Hallo');
    expect(previewOf('template', { template: { name: 'policy_due' } })).toBe('[template] policy_due');
    expect(previewOf('image', { image: { caption: 'Schade' } })).toBe('[image] Schade');
  });
  it('reads coexistence echoes from the Business app', () => {
    const ev = parseMetaWebhook({
      object: 'whatsapp_business_account',
      entry: [{ id: 'W', changes: [{ field: 'smb_message_echoes', value: { metadata: { phone_number_id: 'P1' }, message_echoes: [{ from: '5975550000', to: '5978881111', id: 'wamid.E1', timestamp: '1765100000', type: 'text', text: { body: 'Sent from phone' } }] } }] }],
    });
    expect(ev).toEqual([expect.objectContaining({ type: 'message.echo', phoneNumberId: 'P1', to: '5978881111', waMessageId: 'wamid.E1' })]);
  });
});

describe.skipIf(!DB_URL)('shared inbox', () => {
  let db: Db;
  let app: FastifyInstance;
  let ctx: AppContext;
  const sent: string[] = [];

  beforeAll(async () => {
    db = createDb(DB_URL!);
    await db.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrate(db);
    const config = loadConfig({ NODE_ENV: 'test', ADMIN_TOKEN: 'admin-token-for-tests-0123456789', ENCRYPTION_KEY: randomBytes(32).toString('base64') });
    const send = { add: async (_n: string, d: { messageId: string }) => void sent.push(d.messageId), close: async () => {} };
    const noop = { add: async () => {}, close: async () => {} };
    ctx = { config, db, graph: new GraphClient({ baseUrl: 'https://graph.test', version: 'v25.0' }), queues: { send, delivery: noop } as any };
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
  const inbound = (from: string, id: string, body: string, ts = Math.floor(Date.now() / 1000)) =>
    handleEvent(ctx, { type: 'message.received', phoneNumberId: 'PN1', waMessageId: id, from, contactName: 'Klant ' + from.slice(-2), messageType: 'text', timestamp: String(ts), message: { type: 'text', text: { body } } }, log);

  it('routes customer chats to departments, enforces the 24h window and keeps notes private', async () => {
    const tenant = (await app.inject({ method: 'POST', url: '/admin/tenants', headers: ADMIN, payload: { name: 'Demo Bank' } })).json();
    const admin = (await app.inject({ method: 'POST', url: `/admin/tenants/${tenant.id}/users`, headers: ADMIN, payload: { name: 'Admin', email: 'admin@bank.sr' } })).json();
    const a = await login('admin@bank.sr', admin.password);
    const office = (await app.inject({ method: 'GET', url: '/v1/offices', headers: a })).json().data[0];

    const waba = await db.query<{ id: string }>('INSERT INTO waba_accounts (tenant_id, waba_id, business_token_enc) VALUES ($1, $2, $3) RETURNING id', [
      tenant.id, 'WABA1', encrypt('token', ctx.config.ENCRYPTION_KEY),
    ]);
    await db.query("INSERT INTO phone_numbers (tenant_id, waba_account_id, phone_number_id, display_phone, office_id) VALUES ($1, $2, 'PN1', '+597 555 0000', $3)", [
      tenant.id, waba.rows[0]!.id, office.id,
    ]);
    const loans = (await app.inject({ method: 'POST', url: '/v1/departments', headers: a, payload: { name: 'Loans', office_id: office.id } })).json();
    const cards = (await app.inject({ method: 'POST', url: '/v1/departments', headers: a, payload: { name: 'Cards', office_id: office.id } })).json();
    expect((await app.inject({ method: 'PATCH', url: '/v1/phone-numbers/PN1', headers: a, payload: { default_department_id: loans.id, coexistence: true } })).statusCode).toBe(200);

    const agent = (await app.inject({ method: 'POST', url: '/v1/users', headers: a, payload: { name: 'Cards Agent', email: 'cards@bank.sr', role: 'company_user', department_ids: [cards.id] } })).json();
    const c = await login('cards@bank.sr', agent.password);

    // A customer writes twice: one conversation, two unread, in the number's default department.
    await inbound('5978001111', 'wamid.A', 'Hoe vraag ik een lening aan?');
    await inbound('5978001111', 'wamid.B', 'Hallo?');
    await inbound('5978001111', 'wamid.B', 'Hallo?'); // Meta retry
    let list = (await app.inject({ method: 'GET', url: '/v1/conversations', headers: a })).json();
    expect(list.data).toHaveLength(1);
    const conv = list.data[0];
    expect(conv).toMatchObject({ unread: 2, department_name: 'Loans', window_open: true, last_preview: 'Hallo?', contact_name: 'Klant 11' });
    expect(list.counts).toMatchObject({ open: 1, unassigned: 1, unread: 2 });

    // The cards agent cannot see the Loans conversation.
    expect((await app.inject({ method: 'GET', url: '/v1/conversations', headers: c })).json().data).toHaveLength(0);
    expect((await app.inject({ method: 'GET', url: `/v1/conversations/${conv.id}`, headers: c })).statusCode).toBe(404);

    // Moved to Cards and assigned, the agent sees it and can reply inside the window.
    expect((await app.inject({ method: 'PATCH', url: `/v1/conversations/${conv.id}`, headers: a, payload: { department_id: cards.id, assignee_id: agent.user.id } })).statusCode).toBe(200);
    list = (await app.inject({ method: 'GET', url: '/v1/conversations?view=mine', headers: c })).json();
    expect(list.data.map((x: any) => x.id)).toEqual([conv.id]);
    const r = await app.inject({ method: 'POST', url: `/v1/conversations/${conv.id}/messages`, headers: c, payload: { text: 'Goedemiddag, ik help u graag.' } });
    expect(r.statusCode).toBe(202);
    expect(sent).toContain(r.json().id);

    const note = await app.inject({ method: 'POST', url: `/v1/conversations/${conv.id}/notes`, headers: c, payload: { body: 'Klant heeft al een creditcard.' } });
    expect(note.statusCode).toBe(201);
    const detail = (await app.inject({ method: 'GET', url: `/v1/conversations/${conv.id}`, headers: c })).json();
    expect(detail.unread).toBe(0);
    expect(detail.messages.map((m: any) => m.source)).toEqual(['customer', 'customer', 'inbox']);
    expect(detail.messages[2].sent_by_name).toBe('Cards Agent');
    expect(detail.notes[0]).toMatchObject({ body: 'Klant heeft al een creditcard.', author_name: 'Cards Agent' });

    // An old conversation: free text is refused, a template is allowed.
    await inbound('5978002222', 'wamid.C', 'Oud bericht', Math.floor(Date.now() / 1000) - 30 * 3600);
    const old = (await app.inject({ method: 'GET', url: '/v1/conversations?q=2222', headers: a })).json().data[0];
    expect(old.window_open).toBe(false);
    expect((await app.inject({ method: 'POST', url: `/v1/conversations/${old.id}/messages`, headers: a, payload: { text: 'Hallo' } })).json().error).toBe('window_closed');
    expect((await app.inject({ method: 'POST', url: `/v1/conversations/${old.id}/messages`, headers: a, payload: { template: { name: 'follow_up', language: 'nl' } } })).statusCode).toBe(202);

    // Coexistence: a reply typed in the Business app shows up in the same thread.
    await handleEvent(ctx, { type: 'message.echo', phoneNumberId: 'PN1', waMessageId: 'wamid.E', to: '5978001111', messageType: 'text', timestamp: String(Math.floor(Date.now() / 1000)), message: { type: 'text', text: { body: 'Vanaf de telefoon' } } }, log);
    const after = (await app.inject({ method: 'GET', url: `/v1/conversations/${conv.id}`, headers: a })).json();
    expect(after.messages.find((m: any) => m.source === 'app')).toMatchObject({ direction: 'outbound', preview: 'Vanaf de telefoon' });

    // Closing, then a new message reopens it.
    await app.inject({ method: 'PATCH', url: `/v1/conversations/${conv.id}`, headers: c, payload: { status: 'closed' } });
    expect((await app.inject({ method: 'GET', url: '/v1/conversations?view=mine', headers: c })).json().data).toHaveLength(0);
    await inbound('5978001111', 'wamid.D', 'Nog een vraag');
    expect((await app.inject({ method: 'GET', url: `/v1/conversations/${conv.id}`, headers: c })).json().status).toBe('open');

    // Saved replies: admins create, agents use; department replies stay in their department.
    expect((await app.inject({ method: 'POST', url: '/v1/saved-replies', headers: a, payload: { shortcut: 'hours', body: 'Wij zijn open van 8 tot 16 uur.' } })).statusCode).toBe(201);
    expect((await app.inject({ method: 'POST', url: '/v1/saved-replies', headers: a, payload: { shortcut: 'loan', body: 'Lening info', department_id: loans.id } })).statusCode).toBe(201);
    expect((await app.inject({ method: 'POST', url: '/v1/saved-replies', headers: c, payload: { shortcut: 'x', body: 'y' } })).statusCode).toBe(403);
    const replies = (await app.inject({ method: 'GET', url: '/v1/saved-replies', headers: c })).json().data;
    expect(replies.map((x: any) => x.shortcut)).toEqual(['hours']);

    // Assignment checks the person.
    expect((await app.inject({ method: 'PATCH', url: `/v1/conversations/${conv.id}`, headers: a, payload: { assignee_id: '00000000-0000-4000-8000-000000000000' } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'GET', url: '/v1/members', headers: c })).json().data.map((m: any) => m.name).sort()).toEqual(['Admin', 'Cards Agent']);

    const audit = (await app.inject({ method: 'GET', url: '/v1/audit?action=conversation', headers: a })).json().data;
    expect(audit.length).toBeGreaterThanOrEqual(2);
  });
});

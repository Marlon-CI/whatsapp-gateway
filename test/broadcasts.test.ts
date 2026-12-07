/**
 * Broadcasts: number clean-up, quiet hours, import with opt-in/opt-out, approval, batches,
 * status sync, STOP, follow-ups and SMS fallback. Integration part runs when TEST_DATABASE_URL is set.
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
import { broadcastTick, fillText, inQuietHours, normalizePhone } from '../src/services/broadcasts.js';
import type { AppContext } from '../src/context.js';

const DB_URL = process.env.TEST_DATABASE_URL;
const CSRF = { 'x-requested-with': 'gateway' };
const ADMIN = { authorization: 'Bearer admin-token-for-tests-0123456789' };
const log = { warn: () => {} };

describe('broadcast helpers', () => {
  it('cleans up numbers typed in Excel', () => {
    expect(normalizePhone('8123456', 'SR')).toBe('5978123456');
    expect(normalizePhone('+597 812-3456', 'SR')).toBe('5978123456');
    expect(normalizePhone('00597 8123456', 'SR')).toBe('5978123456');
    expect(normalizePhone(8123456, 'SR')).toBe('5978123456');
    expect(normalizePhone('8123456.0', 'SR')).toBe('5978123456');
    expect(normalizePhone('6001234', 'GY')).toBe('5926001234');
    expect(normalizePhone('0612345678', 'NL')).toBe('31612345678');
    expect(normalizePhone('abc', 'SR')).toBeNull();
    expect(normalizePhone('123', 'SR')).toBeNull();
  });
  it('knows quiet hours in the office time zone, across midnight', () => {
    // 01:30 UTC is 22:30 in Paramaribo (UTC-3).
    expect(inQuietHours(new Date('2026-12-08T01:30:00Z'), 'America/Paramaribo', '21:00', '08:00')).toBe(true);
    expect(inQuietHours(new Date('2026-12-08T13:00:00Z'), 'America/Paramaribo', '21:00', '08:00')).toBe(false);
    expect(inQuietHours(new Date('2026-12-08T10:30:00Z'), 'America/Paramaribo', '21:00', '08:00')).toBe(true);
    expect(inQuietHours(new Date('2026-12-08T10:30:00Z'), 'America/Paramaribo', '00:00', '00:00')).toBe(false);
  });
  it('fills SMS text like a template', () => {
    expect(fillText('Beste {{1}}, uw premie van {{2}} is verlopen.', ['Anita', 'SRD 450'])).toBe('Beste Anita, uw premie van SRD 450 is verlopen.');
  });
});

describe.skipIf(!DB_URL)('broadcasts', () => {
  let db: Db;
  let app: FastifyInstance;
  let ctx: AppContext;
  const sent: string[] = [];
  // 12:00 in Paramaribo tomorrow, so quiet hours never get in the way of the test.
  const midday = new Date(new Date().toISOString().slice(0, 10) + 'T15:00:00Z');
  midday.setUTCDate(midday.getUTCDate() + 1);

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
  /** Pretend Meta reported a status for the message sent to a number. */
  async function status(waId: string, s: string) {
    const { rows } = await db.query("UPDATE messages SET wa_message_id = 'wamid.' || id WHERE contact_wa_id = $1 AND wa_message_id IS NULL RETURNING id", [waId]);
    const m = rows[0] ?? (await db.query("SELECT id FROM messages WHERE contact_wa_id = $1 AND source = 'broadcast' ORDER BY created_at LIMIT 1", [waId])).rows[0];
    await handleEvent(ctx, { type: 'message.status', phoneNumberId: 'PN1', waMessageId: `wamid.${m.id}`, status: s, recipient: waId, timestamp: '1' }, log);
  }

  it('imports a sheet, waits for approval, sends in batches outside quiet hours and follows up', async () => {
    const tenant = (await app.inject({ method: 'POST', url: '/admin/tenants', headers: ADMIN, payload: { name: 'Demo Insurance' } })).json();
    const admin = (await app.inject({ method: 'POST', url: `/admin/tenants/${tenant.id}/users`, headers: ADMIN, payload: { name: 'Admin', email: 'admin@ins.sr' } })).json();
    const a = await login('admin@ins.sr', admin.password);
    const office = (await app.inject({ method: 'GET', url: '/v1/offices', headers: a })).json().data[0];
    const waba = await db.query<{ id: string }>('INSERT INTO waba_accounts (tenant_id, waba_id, business_token_enc) VALUES ($1, $2, $3) RETURNING id', [tenant.id, 'WABA1', encrypt('t', ctx.config.ENCRYPTION_KEY)]);
    await db.query("INSERT INTO phone_numbers (tenant_id, waba_account_id, phone_number_id, office_id) VALUES ($1, $2, 'PN1', $3)", [tenant.id, waba.rows[0]!.id, office.id]);
    const user = (await app.inject({ method: 'POST', url: '/v1/users', headers: a, payload: { name: 'Marketing', email: 'm@ins.sr', role: 'company_user' } })).json();
    const u = await login('m@ins.sr', user.password);

    // Someone opted out earlier by sending STOP.
    await handleEvent(ctx, { type: 'message.received', phoneNumberId: 'PN1', waMessageId: 'wamid.stop', from: '5978000004', messageType: 'text', timestamp: String(Math.floor(Date.now() / 1000)), message: { type: 'text', text: { body: 'STOP' } } }, log);

    const rows = [
      { Nummer: '8000001', Naam: 'Anita', Bedrag: 'SRD 450', Toestemming: 'ja' },
      { Nummer: '+597 800-0002', Naam: 'Boy', Bedrag: 'SRD 300', Toestemming: 'ja' },
      { Nummer: '8000002', Naam: 'Boy dubbel', Bedrag: 'SRD 300', Toestemming: 'ja' },
      { Nummer: '8000003', Naam: 'Carla', Bedrag: 'SRD 120', Toestemming: 'nee' },
      { Nummer: '8000004', Naam: 'Dennis', Bedrag: 'SRD 90', Toestemming: 'ja' },
      { Nummer: 'onbekend', Naam: 'Fout', Bedrag: '', Toestemming: '' },
      { Nummer: '8000005', Naam: 'Eva', Bedrag: 'SRD 75', Toestemming: '' },
    ];
    const created = await app.inject({
      method: 'POST', url: '/v1/broadcasts', headers: u,
      payload: {
        name: 'Premie herinnering december', template: { name: 'premium_due', language: 'nl', category: 'UTILITY' },
        phone_column: 'Nummer', name_column: 'Naam', variables: { '1': 'Naam', '2': 'Bedrag' }, opt_in_column: 'Toestemming', rows,
        sms_fallback: true, sms_text: 'Beste {{1}}, uw premie van {{2}} staat open.',
        followup: { after_hours: 24, when: 'not_read', template_name: 'premium_reminder', template_language: 'nl' },
      },
    });
    expect(created.statusCode).toBe(201);
    const b = created.json();
    expect(b).toMatchObject({ recipients: 5, duplicates: 1, invalid_count: 1 });
    expect(b.counts).toMatchObject({ pending: 3, skipped: 2, opted_out: 2 });

    // A company user needs approval; nothing goes out before that.
    expect((await app.inject({ method: 'POST', url: `/v1/broadcasts/${b.id}/submit`, headers: u })).json().status).toBe('pending_approval');
    expect((await app.inject({ method: 'POST', url: `/v1/broadcasts/${b.id}/approve`, headers: u })).statusCode).toBe(403);
    expect((await broadcastTick(ctx, { now: midday })).queued).toBe(0);
    expect((await app.inject({ method: 'POST', url: `/v1/broadcasts/${b.id}/approve`, headers: a })).json().status).toBe('approved');

    // Quiet hours hold it back; at noon it goes in batches.
    expect((await broadcastTick(ctx, { now: new Date(midday.getTime() - 13 * 3600_000) })).queued).toBe(0); // 23:00 local
    expect((await broadcastTick(ctx, { now: midday, batch: 2 })).queued).toBe(2);
    expect((await broadcastTick(ctx, { now: midday, batch: 2 })).queued).toBe(1);
    const fin = await broadcastTick(ctx, { now: midday, batch: 2 });
    expect(fin.finished).toEqual([b.id]);
    const first = (await db.query("SELECT payload FROM messages WHERE contact_wa_id = '5978000001'")).rows[0].payload;
    expect(first.template.components[0].parameters.map((p: any) => p.text)).toEqual(['Anita', 'SRD 450']);
    expect(sent.length).toBe(3);

    // Statuses come back from Meta; one number is not on WhatsApp.
    await status('5978000001', 'delivered');
    await status('5978000001', 'read');
    await status('5978000002', 'delivered');
    await status('5978000005', 'failed');
    const detail = (await app.inject({ method: 'GET', url: `/v1/broadcasts/${b.id}`, headers: a })).json();
    expect(detail.counts).toMatchObject({ read: 1, delivered: 1, failed: 1 });
    expect(detail.status).toBe('done');

    // A day later: a follow-up for the unread one, SMS for the failed one.
    await db.query("UPDATE messages SET created_at = $1::timestamptz - interval '25 hours' WHERE source = 'broadcast'", [midday]);
    const smsSent: string[] = [];
    const later = await broadcastTick(ctx, { now: midday, sendSms: async (m) => (smsSent.push(`${m.to}: ${m.text}`), true) });
    expect(later.followups).toBe(1);
    expect(smsSent).toEqual(['5978000005: Beste Eva, uw premie van SRD 75 staat open.']);
    const follow = (await db.query("SELECT contact_wa_id, payload FROM messages WHERE client_reference LIKE 'followup:%'")).rows;
    expect(follow.map((m) => m.contact_wa_id)).toEqual(['5978000002']);

    // The report for Excel.
    const csv = await app.inject({ method: 'GET', url: `/v1/broadcasts/${b.id}/report.csv`, headers: a });
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.body).toContain('+5978000003');
    expect(csv.body).toContain('opted_out');
  });

  it('requires opt-in for marketing templates and lets STOP take effect', async () => {
    const a = await login('admin@ins.sr', await resetPassword('admin@ins.sr'));
    const res = await app.inject({
      method: 'POST', url: '/v1/broadcasts', headers: a,
      payload: { name: 'Actie', template: { name: 'promo', language: 'nl', category: 'MARKETING' }, phone_column: 'n', rows: [{ n: '8000001' }, { n: '8000009' }] },
    });
    // 8000001 said "ja" in the earlier sheet; 8000009 never opted in.
    expect(res.json().counts).toMatchObject({ pending: 1, skipped: 1, no_opt_in: 1 });
    // A switched-off template cannot be broadcast.
    await app.inject({ method: 'PUT', url: '/v1/templates/promo/nl/disabled', headers: a, payload: { disabled: true } });
    const off = await app.inject({ method: 'POST', url: '/v1/broadcasts', headers: a, payload: { name: 'x', template: { name: 'promo', language: 'nl' }, phone_column: 'n', rows: [{ n: '8000001' }] } });
    expect(off.json().error).toBe('template_disabled');
  });

  async function resetPassword(email: string): Promise<string> {
    const { hashPassword } = await import('../src/lib/password.js');
    await db.query('UPDATE users SET password_hash = $2 WHERE email = $1', [email, await hashPassword('reset-password-123')]);
    return 'reset-password-123';
  }
});

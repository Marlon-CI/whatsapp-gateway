/**
 * Plans, limits, prepaid bundles, monthly invoices and reports. Runs when TEST_DATABASE_URL is set.
 */
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { loadConfig } from '../src/config.js';
import { createDb, migrate, type Db } from '../src/db.js';
import { GraphClient } from '../src/lib/graph.js';
import { encrypt } from '../src/lib/crypto.js';
import { buildServer } from '../src/server.js';
import { buildMonthlyInvoices, chargeMessage, monthRange } from '../src/services/billing.js';
import type { AppContext } from '../src/context.js';

const DB_URL = process.env.TEST_DATABASE_URL;
const CSRF = { 'x-requested-with': 'gateway' };
const ADMIN = { authorization: 'Bearer admin-token-for-tests-0123456789' };

describe('billing helpers', () => {
  it('splits a month', () => {
    expect(monthRange('2026-11')).toMatchObject({ startDate: '2026-11-01', endDate: '2026-11-30' });
    expect(monthRange('2026-12').end.toISOString()).toBe('2027-01-01T00:00:00.000Z');
  });
});

describe.skipIf(!DB_URL)('plans, bundles, invoices and reports', () => {
  let db: Db;
  let app: FastifyInstance;
  let ctx: AppContext;

  beforeAll(async () => {
    db = createDb(DB_URL!);
    await db.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrate(db);
    const config = loadConfig({ NODE_ENV: 'test', ADMIN_TOKEN: 'admin-token-for-tests-0123456789', ENCRYPTION_KEY: randomBytes(32).toString('base64') });
    const noop = { add: async () => {}, close: async () => {} };
    ctx = { config, db, graph: new GraphClient({ baseUrl: 'https://graph.test', version: 'v25.0' }), queues: { send: noop, delivery: noop, bots: noop } as any };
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
  const plan = async (code: string) => (await db.query<{ id: string }>('SELECT id FROM plans WHERE code = $1', [code])).rows[0]!.id;

  async function company(name: string, email: string) {
    const tenant = (await app.inject({ method: 'POST', url: '/admin/tenants', headers: ADMIN, payload: { name } })).json();
    const admin = (await app.inject({ method: 'POST', url: `/admin/tenants/${tenant.id}/users`, headers: ADMIN, payload: { name: 'Admin', email } })).json();
    const a = await login(email, admin.password);
    const office = (await app.inject({ method: 'GET', url: '/v1/offices', headers: a })).json().data[0];
    const waba = await db.query<{ id: string }>('INSERT INTO waba_accounts (tenant_id, waba_id, business_token_enc) VALUES ($1, $2, $3) RETURNING id', [tenant.id, 'W' + email, encrypt('t', ctx.config.ENCRYPTION_KEY)]);
    return { tenant, a, office, waba: waba.rows[0]!.id };
  }
  const sent = (tenantId: string, pn: string, n: number, at: string, status = 'delivered') =>
    db.query(
      `INSERT INTO messages (tenant_id, phone_number_id, direction, contact_wa_id, type, payload, status, source, created_at)
       SELECT $1, $2, 'outbound', '597800' || g, 'text', '{}', $4, 'api', $5::timestamptz FROM generate_series(1, $3) g`,
      [tenantId, pn, n, status, at],
    );

  it('limits offices and chatbots by plan', async () => {
    const { tenant, a } = await company('Klein Bedrijf', 'admin@klein.sr');
    await app.inject({ method: 'PATCH', url: `/admin/tenants/${tenant.id}/billing`, headers: ADMIN, payload: { plan_id: await plan('starter') } });
    const office = await app.inject({ method: 'POST', url: '/v1/offices', headers: a, payload: { name: 'Guyana', country_code: 'GY', languages: ['en'] } });
    expect(office.statusCode).toBe(409);
    expect(office.json().error).toBe('plan_limit');

    const bot = (await app.inject({ method: 'POST', url: '/v1/chatbots', headers: a, payload: { name: 'Welkom' } })).json();
    let on = await app.inject({ method: 'PUT', url: `/v1/chatbots/${bot.id}`, headers: a, payload: { enabled: true } });
    expect(on.statusCode).toBe(409);
    expect(on.json().message).toContain('Starter');
    await app.inject({ method: 'PATCH', url: `/admin/tenants/${tenant.id}/billing`, headers: ADMIN, payload: { chatbot_addon: true } });
    on = await app.inject({ method: 'PUT', url: `/v1/chatbots/${bot.id}`, headers: a, payload: { enabled: true } });
    expect(on.statusCode).toBe(200);
    const bot2 = (await app.inject({ method: 'POST', url: '/v1/chatbots', headers: a, payload: { name: 'Tweede' } })).json();
    expect((await app.inject({ method: 'PUT', url: `/v1/chatbots/${bot2.id}`, headers: a, payload: { enabled: true } })).statusCode).toBe(409);

    const billing = (await app.inject({ method: 'GET', url: '/v1/billing', headers: a })).json();
    expect(billing.plan.code).toBe('starter');
    expect(billing.usage).toMatchObject({ chatbots_on: 1, chatbot_limit: 1, offices: 1 });
  });

  it('makes monthly invoices for the group and an office that pays its own', async () => {
    const { tenant, a, office, waba } = await company('Demo Verzekeringen', 'admin@demo.sr');
    await app.inject({ method: 'PATCH', url: `/admin/tenants/${tenant.id}/billing`, headers: ADMIN, payload: { plan_id: await plan('enterprise') } });
    await app.inject({ method: 'PATCH', url: `/admin/tenants/${tenant.id}`, headers: ADMIN, payload: { ai_agent: true } });
    const gy = (await app.inject({ method: 'POST', url: '/v1/offices', headers: a, payload: { name: 'Guyana', country_code: 'GY', languages: ['en'], billing: 'own' } })).json();
    const tt = (await app.inject({ method: 'POST', url: '/v1/offices', headers: a, payload: { name: 'Trinidad', country_code: 'TT', languages: ['en'] } })).json();
    await db.query("UPDATE offices SET created_at = '2026-10-01' WHERE tenant_id = $1", [tenant.id]);
    await db.query(
      `INSERT INTO phone_numbers (tenant_id, waba_account_id, phone_number_id, display_phone, office_id) VALUES
        ($1, $2, 'SR1', '+597 1', $3), ($1, $2, 'GY1', '+592 1', $4), ($1, $2, 'TT1', '+868 1', $5)`,
      [tenant.id, waba, office.id, gy.id, tt.id],
    );
    await sent(tenant.id, 'SR1', 5200, '2026-11-10T12:00:00Z');
    await sent(tenant.id, 'TT1', 300, '2026-11-11T12:00:00Z', 'read');
    await sent(tenant.id, 'SR1', 40, '2026-11-12T12:00:00Z', 'failed');
    await sent(tenant.id, 'GY1', 1000, '2026-11-13T12:00:00Z');
    await sent(tenant.id, 'SR1', 99, '2026-12-01T12:00:00Z'); // next month
    await db.query("INSERT INTO usage_counters (tenant_id, month, metric, count) VALUES ($1, '2026-11-01', 'ai_answers', 150)", [tenant.id]);

    const drafts = await buildMonthlyInvoices(db, tenant.id, '2026-11');
    expect(drafts).toHaveLength(2);
    const [group, own] = drafts;
    // Plan $749; Trinidad extra office $99; 5,500 sent, 5,000 included -> 500 x $0.08; 3 numbers, 2 included -> $25; 150 AI answers x $0.02.
    expect(group!.lines.map((l) => l.amount_cents)).toEqual([74900, 9900, 0, 4000, 2500, 300]);
    expect(group!.total_cents).toBe(91600);
    // Guyana pays its own: office $99 and 1,000 messages x $0.08.
    expect(own).toMatchObject({ office_name: 'Guyana', total_cents: 9900 + 8000 });

    expect((await app.inject({ method: 'POST', url: '/admin/invoices/generate', headers: ADMIN, payload: { month: '2099-01' } })).statusCode).toBe(409);
    const gen = await app.inject({ method: 'POST', url: '/admin/invoices/generate', headers: ADMIN, payload: { month: '2026-11', tenant_id: tenant.id } });
    expect(gen.json().made).toBe(2);
    expect((await app.inject({ method: 'POST', url: '/admin/invoices/generate', headers: ADMIN, payload: { month: '2026-11', tenant_id: tenant.id } })).json().made).toBe(0);

    // Drafts are hidden from the company until sent.
    expect((await app.inject({ method: 'GET', url: '/v1/invoices', headers: a })).json().data).toHaveLength(0);
    const list = (await app.inject({ method: 'GET', url: `/admin/invoices?tenant_id=${tenant.id}`, headers: ADMIN })).json().data;
    const inv = list.find((i: any) => !i.office_name);
    expect(inv.number).toMatch(/^CS-\d{4}-\d{5}$/);
    expect((await app.inject({ method: 'PATCH', url: `/admin/invoices/${inv.id}`, headers: ADMIN, payload: { status: 'paid' } })).statusCode).toBe(409);
    expect((await app.inject({ method: 'PATCH', url: `/admin/invoices/${inv.id}`, headers: ADMIN, payload: { status: 'sent' } })).statusCode).toBe(200);
    const mine = (await app.inject({ method: 'GET', url: '/v1/invoices', headers: a })).json().data;
    expect(mine).toHaveLength(1);
    const detail = (await app.inject({ method: 'GET', url: `/v1/invoices/${inv.id}`, headers: a })).json();
    expect(detail).toMatchObject({ total_cents: 91600, status: 'sent', period_start: expect.any(String) });

    // Reports: November, all offices.
    const rep = (await app.inject({ method: 'GET', url: '/v1/reports?from=2026-11-01&to=2026-11-30', headers: a })).json();
    expect(rep.totals).toMatchObject({ sent: 6500, failed: 40, read: 300, delivered: 6500 });
    expect(rep.offices.find((o: any) => o.name === 'Guyana').sent).toBe(1000);
    const csv = await app.inject({ method: 'GET', url: '/v1/reports/messages.csv?from=2026-11-01&to=2026-11-30', headers: a });
    expect(csv.body.split('\r\n')).toHaveLength(31);
  });

  it('runs prepaid companies on bundles', async () => {
    const { tenant, a, office, waba } = await company('Optiek', 'admin@optiek.sr');
    await app.inject({ method: 'PATCH', url: `/admin/tenants/${tenant.id}/billing`, headers: ADMIN, payload: { plan_id: await plan('starter'), billing_mode: 'prepaid' } });
    await db.query("INSERT INTO phone_numbers (tenant_id, waba_account_id, phone_number_id, display_phone, office_id) VALUES ($1, $2, 'OP1', '+597 2', $3)", [tenant.id, waba, office.id]);

    // The plan's 750 included messages come first, with no bundle yet.
    const msg = { to: '5978001111', type: 'text', text: { body: 'Uw bril is klaar' } };
    expect((await app.inject({ method: 'POST', url: '/v1/messages', headers: a, payload: msg })).statusCode).toBe(202);
    await db.query(
      `INSERT INTO messages (tenant_id, phone_number_id, direction, contact_wa_id, type, payload, status)
       SELECT $1, 'OP1', 'outbound', '5978001111', 'text', '{}', 'delivered' FROM generate_series(1, 749)`,
      [tenant.id],
    );
    await db.query("UPDATE messages SET status = 'accepted' WHERE tenant_id = $1 AND status = 'queued'", [tenant.id]);
    await chargeMessage(db, tenant.id); // the 750th included message costs nothing
    expect((await db.query('SELECT prepaid_balance FROM tenants WHERE id = $1', [tenant.id])).rows[0].prepaid_balance).toBe(0);
    expect((await app.inject({ method: 'POST', url: '/v1/messages', headers: a, payload: msg })).statusCode).toBe(402);

    const billing = (await app.inject({ method: 'GET', url: '/v1/billing', headers: a })).json();
    expect(billing.bundles[0]).toEqual({ messages: 1000, price_cents: 12000 });
    const req = await app.inject({ method: 'POST', url: '/v1/credit-requests', headers: a, payload: { messages: 1000 } });
    expect(req.statusCode).toBe(201);
    expect((await app.inject({ method: 'POST', url: '/v1/credit-requests', headers: a, payload: { messages: 1000 } })).statusCode).toBe(409);

    const ok = await app.inject({ method: 'POST', url: `/admin/credit-requests/${req.json().id}/approve`, headers: ADMIN, payload: { price_cents: 11000 } });
    expect(ok.statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url: `/admin/credit-requests/${req.json().id}/approve`, headers: ADMIN, payload: {} })).statusCode).toBe(409);
    const after = (await app.inject({ method: 'GET', url: '/v1/billing', headers: a })).json();
    expect(after.tenant.prepaid_balance).toBe(1000);
    const inv = (await app.inject({ method: 'GET', url: `/v1/invoices/${ok.json().invoice_id}`, headers: a })).json();
    expect(inv).toMatchObject({ kind: 'bundle', total_cents: 11000, status: 'sent' });

    expect((await app.inject({ method: 'POST', url: '/v1/messages', headers: a, payload: msg })).statusCode).toBe(202);
    await db.query("UPDATE messages SET status = 'accepted' WHERE tenant_id = $1 AND status = 'queued'", [tenant.id]);
    await chargeMessage(db, tenant.id); // message 751 comes from the bundle
    expect((await db.query('SELECT prepaid_balance FROM tenants WHERE id = $1', [tenant.id])).rows[0].prepaid_balance).toBe(999);

    // Prepaid monthly invoice: plan fee only, messages were paid through the bundle.
    const [draft] = await buildMonthlyInvoices(db, tenant.id, new Date().toISOString().slice(0, 7));
    expect(draft!.lines.map((l) => l.description)).toEqual([expect.stringContaining('Starter plan')]);
  });
});

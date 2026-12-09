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
import { aiFor } from '../src/services/chatbots.js';
import { monthStart } from '../src/db.js';
import Anthropic from '@anthropic-ai/sdk';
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
    // Plan $749; Trinidad extra office $99; 5,500 sent, 5,000 included -> 500 x $0.08; 3 numbers, 2 included -> $25;
    // AI add-on $249 with 3,000 AI replies included (150 used).
    expect(group!.lines.map((l) => l.amount_cents)).toEqual([74900, 9900, 0, 4000, 2500, 24900, 0]);
    expect(group!.lines.at(-1)!.description).toBe('AI replies: 150 (3,000 included)');
    expect(group!.total_cents).toBe(116200);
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
    expect(detail).toMatchObject({ total_cents: 116200, status: 'sent', period_start: expect.any(String) });

    // Reports: November, all offices.
    const rep = (await app.inject({ method: 'GET', url: '/v1/reports?from=2026-11-01&to=2026-11-30', headers: a })).json();
    expect(rep.totals).toMatchObject({ sent: 6500, failed: 40, read: 300, delivered: 6500 });
    expect(rep.offices.find((o: any) => o.name === 'Guyana').sent).toBe(1000);
    const csv = await app.inject({ method: 'GET', url: '/v1/reports/messages.csv?from=2026-11-01&to=2026-11-30', headers: a });
    expect(csv.body.split('\r\n')).toHaveLength(31);
  });

  it('bills the AI add-on: included replies, extras, own key, special prices and the monthly limit', async () => {
    const { tenant, a } = await company('Demo Bank AI', 'admin@ai.sr');
    await app.inject({ method: 'PATCH', url: `/admin/tenants/${tenant.id}/billing`, headers: ADMIN, payload: { plan_id: await plan('business') } });
    const ai = async (metric: string, n: number, month = '2026-11-01') =>
      db.query('INSERT INTO usage_counters (tenant_id, month, metric, count) VALUES ($1, $2, $3, $4) ON CONFLICT (tenant_id, month, metric) DO UPDATE SET count = EXCLUDED.count', [tenant.id, month, metric, n]);
    const aiLines = async () => (await buildMonthlyInvoices(db, tenant.id, '2026-11'))[0]!.lines.filter((l) => l.description.startsWith('AI'));

    // Off: no AI lines.
    await ai('ai_answers', 1200);
    await ai('ai_handovers', 300);
    await app.inject({ method: 'PATCH', url: `/admin/tenants/${tenant.id}`, headers: ADMIN, payload: { ai_agent: false } });
    expect((await aiLines()).map((l) => l.amount_cents)).toEqual([0, 1600]); // replies made while it was on are still billed
    // On, Lucelence's AI: $99 add-on, 1,000 included, 200 extra x $0.08. Hand-overs are free.
    await app.inject({ method: 'PATCH', url: `/admin/tenants/${tenant.id}`, headers: ADMIN, payload: { ai_agent: true } });
    expect((await aiLines()).map((l) => [l.description, l.amount_cents])).toEqual([
      ['AI agent add-on, November 2026', 9900],
      ['AI replies: 1,200 (1,000 included)', 0],
      ['AI replies above the included amount', 1600],
    ]);

    // The company connects its own Claude key (only the IT/API permission may), checked before saving.
    ctx.checkAiKey = async (k) => (k.endsWith('bad') ? 'Anthropic does not accept this key.' : null);
    expect((await app.inject({ method: 'PUT', url: '/v1/ai-settings/key', headers: a, payload: { api_key: 'not-a-key' } })).statusCode).toBe(400);
    const bad = await app.inject({ method: 'PUT', url: '/v1/ai-settings/key', headers: a, payload: { api_key: 'sk-ant-api03-aaaaaaaaaaaaaaaaaaaabad' } });
    expect(bad.statusCode).toBe(422);
    expect(bad.json().message).toBe('Anthropic does not accept this key.');
    const good = await app.inject({ method: 'PUT', url: '/v1/ai-settings/key', headers: a, payload: { api_key: 'sk-ant-api03-aaaaaaaaaaaaaaaaaaaaWXYZ' } });
    expect(good.statusCode).toBe(200);
    expect(good.json()).toMatchObject({ own_key: { last4: 'WXYZ', status: 'ok' }, prices: { addon_cents: 9900, per_reply_cents: 2, included: 0 } });
    expect(JSON.stringify(good.json())).not.toContain('aaaaaaaa');
    const stored = await db.query('SELECT key_enc FROM tenant_ai_keys WHERE tenant_id = $1', [tenant.id]);
    expect(stored.rows[0].key_enc).not.toContain('sk-ant');
    expect(JSON.stringify((await app.inject({ method: 'GET', url: `/admin/tenants/${tenant.id}`, headers: ADMIN })).json())).not.toContain(stored.rows[0].key_enc);

    // Own key: still the add-on, plus $0.02 per own-key reply, no extra-reply fee. Earlier replies on Lucelence's key stay billed.
    await ai('ai_answers', 0);
    await ai('ai_answers_own', 1500);
    expect((await aiLines()).map((l) => [l.description, l.amount_cents])).toEqual([
      ['AI agent add-on (your own AI account), November 2026', 9900],
      ['AI replies with your own AI account', 3000],
    ]);

    // Special prices for this client, set by the Lucelence admin.
    const custom = { addon_cents: 5000, included: null, answer_cents: null, own_addon_cents: 4000, own_answer_cents: 1, limit: 10 };
    expect((await app.inject({ method: 'PATCH', url: `/admin/tenants/${tenant.id}/billing`, headers: ADMIN, payload: { ai_custom: custom } })).statusCode).toBe(200);
    expect((await aiLines()).map((l) => l.amount_cents)).toEqual([4000, 1500]);
    const adminAi = (await app.inject({ method: 'GET', url: `/admin/tenants/${tenant.id}/ai`, headers: ADMIN })).json();
    expect(adminAi).toMatchObject({ own_key: { last4: 'WXYZ' }, prices: { addon_cents: 5000, included: 1000, own_addon_cents: 4000, limit: 10 }, custom });

    // The Lucelence admin changes the plan's AI prices.
    const plans = (await app.inject({ method: 'GET', url: '/admin/plans', headers: ADMIN })).json().data;
    const biz = plans.find((p: any) => p.code === 'business');
    expect(biz).toMatchObject({ ai_addon_cents: 9900, ai_included_answers: 1000, ai_own_addon_cents: 9900, ai_monthly_limit: 3000 });
    const put = await app.inject({ method: 'PUT', url: `/admin/plans/${biz.id}`, headers: ADMIN, payload: { ...biz, overage_cents: Number(biz.overage_cents), ai_answer_cents: 7, ai_own_answer_cents: 2.5, ai_included_answers: 1200 } });
    expect(put.statusCode).toBe(200);
    expect(put.json()).toMatchObject({ ai_included_answers: 1200, ai_answer_cents: '7.0000', ai_own_answer_cents: '2.5000' });

    // Removing the key goes back to Lucelence's AI.
    expect((await app.inject({ method: 'DELETE', url: '/v1/ai-settings/key', headers: a })).json().own_key).toBeNull();

    // The company sees its AI use on the Billing page.
    const bill = (await app.inject({ method: 'GET', url: '/v1/billing', headers: a })).json();
    expect(bill.usage.ai).toMatchObject({ own_key: false, addon_cents: 5000, included: 1200 });
  });

  it('stops the AI at the monthly limit and when the own key of the company fails', async () => {
    const { tenant, a } = await company('Demo Limit', 'admin@limit.sr');
    await app.inject({ method: 'PATCH', url: `/admin/tenants/${tenant.id}/billing`, headers: ADMIN, payload: { plan_id: await plan('starter') } });
    await app.inject({ method: 'PATCH', url: `/admin/tenants/${tenant.id}`, headers: ADMIN, payload: { ai_agent: true } });
    const node = { id: 'ai', type: 'ai', data: { instructions: '', knowledge: '', department_id: null, max_turns: 5 } } as any;
    let calls = 0;
    let fail: unknown = null;
    ctx.ai = async () => {
      calls++;
      if (fail) throw fail;
      return { kind: 'reply', text: 'Hallo' };
    };
    try {
      // Within the limit: the AI answers and the reply is counted.
      expect(await (await aiFor(ctx, tenant.id))!(node, [{ role: 'customer', text: 'Hoi' }], {})).toEqual({ kind: 'reply', text: 'Hallo' });
      // At the limit (Starter: 1,500 AI steps a month): hand over without calling the AI, and log it once.
      await db.query("UPDATE usage_counters SET count = 1500 WHERE tenant_id = $1 AND month = $2 AND metric = 'ai_answers'", [tenant.id, monthStart()]);
      const run = (await aiFor(ctx, tenant.id))!;
      expect((await run(node, [], {})).kind).toBe('handover');
      expect((await run(node, [], {})).kind).toBe('handover');
      expect(calls).toBe(1);
      expect((await db.query("SELECT count(*)::int AS n FROM audit_log WHERE tenant_id = $1 AND action = 'ai.limit_reached'", [tenant.id])).rows[0].n).toBe(1);

      // Own key that Anthropic refuses: marked as not working, and later AI steps hand over until a new key is saved.
      await db.query("UPDATE usage_counters SET count = 0 WHERE tenant_id = $1 AND month = $2", [tenant.id, monthStart()]);
      ctx.checkAiKey = async () => null;
      await app.inject({ method: 'PUT', url: '/v1/ai-settings/key', headers: a, payload: { api_key: 'sk-ant-api03-bbbbbbbbbbbbbbbbbbbb1234' } });
      fail = Object.create(Anthropic.AuthenticationError.prototype);
      await expect((await aiFor(ctx, tenant.id))!(node, [], {})).rejects.toBeTruthy();
      const settings = (await app.inject({ method: 'GET', url: '/v1/ai-settings', headers: a })).json();
      expect(settings.own_key).toMatchObject({ status: 'failed', error: 'Anthropic does not accept this key.' });
      fail = null;
      expect((await (await aiFor(ctx, tenant.id))!(node, [], {})).kind).toBe('handover');
      expect(calls).toBe(2);
      await app.inject({ method: 'PUT', url: '/v1/ai-settings/key', headers: a, payload: { api_key: 'sk-ant-api03-bbbbbbbbbbbbbbbbbbbb5678' } });
      expect(await (await aiFor(ctx, tenant.id))!(node, [], {})).toEqual({ kind: 'reply', text: 'Hallo' });
      const counters = await db.query<{ metric: string; count: string }>('SELECT metric, count FROM usage_counters WHERE tenant_id = $1 AND month = $2', [tenant.id, monthStart()]);
      expect(Object.fromEntries(counters.rows.map((r) => [r.metric, Number(r.count)]))).toMatchObject({ ai_answers: 0, ai_answers_own: 1 });
    } finally {
      ctx.ai = undefined;
    }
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

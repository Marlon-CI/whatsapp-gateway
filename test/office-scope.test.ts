/**
 * Marlon's remarks on the demo (09-12-2026): office users see only their office, only company admins see the bill,
 * Company IT sees only API keys and webhooks, chatbots per office. Runs when TEST_DATABASE_URL is set.
 */
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { loadConfig } from '../src/config.js';
import { createDb, migrate, type Db } from '../src/db.js';
import { GraphClient } from '../src/lib/graph.js';
import { buildServer } from '../src/server.js';
import { effectivePermissions } from '../src/permissions.js';

const DB_URL = process.env.TEST_DATABASE_URL;
const CSRF = { 'x-requested-with': 'gateway' };
const ADMIN = { authorization: 'Bearer admin-token-for-tests-0123456789' };

describe('Company IT', () => {
  it('has only the API permission by default', () => {
    expect(effectivePermissions('company_it', {})).toEqual(['api.manage']);
  });
});

describe.skipIf(!DB_URL)('office scope', () => {
  let db: Db;
  let app: FastifyInstance;

  beforeAll(async () => {
    db = createDb(DB_URL!);
    await db.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrate(db);
    const config = loadConfig({ NODE_ENV: 'test', ADMIN_TOKEN: 'admin-token-for-tests-0123456789', ENCRYPTION_KEY: randomBytes(32).toString('base64') });
    const noop = { add: async () => {}, close: async () => {} };
    app = await buildServer(
      { config, db, graph: new GraphClient({ baseUrl: 'https://graph.test', version: 'v25.0' }), queues: { send: noop, delivery: noop } as any },
      { logger: false },
    );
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

  it('limits office users to their office, the bill to admins, and Company IT to the API', async () => {
    const plan = (await db.query("SELECT id FROM plans WHERE code = 'enterprise'")).rows[0].id;
    const tenant = (await app.inject({ method: 'POST', url: '/admin/tenants', headers: ADMIN, payload: { name: 'Island Insurance', plan_id: plan } })).json();
    const admin = (await app.inject({ method: 'POST', url: `/admin/tenants/${tenant.id}/users`, headers: ADMIN, payload: { name: 'Group Admin', email: 'ga@island.test' } })).json();
    const ga = await login('ga@island.test', admin.password);
    const sr = (await db.query('SELECT id FROM offices WHERE tenant_id = $1', [tenant.id])).rows[0].id;
    const gy = (await app.inject({ method: 'POST', url: '/v1/offices', headers: ga, payload: { name: 'Guyana', country_code: 'GY', languages: ['en'] } })).json().id;

    // One number per office, one message on each.
    const w = (await db.query("INSERT INTO waba_accounts (tenant_id, waba_id, business_token_enc) VALUES ($1, '900', 'x') RETURNING id", [tenant.id])).rows[0].id;
    await db.query(
      `INSERT INTO phone_numbers (tenant_id, waba_account_id, phone_number_id, display_phone, office_id) VALUES ($1, $2, '11', '+597 1', $3), ($1, $2, '22', '+592 2', $4)`,
      [tenant.id, w, sr, gy],
    );
    await db.query(
      `INSERT INTO messages (tenant_id, phone_number_id, direction, contact_wa_id, type, payload, status) VALUES
        ($1, '11', 'outbound', '5971', 'text', '{}', 'delivered'), ($1, '22', 'outbound', '5922', 'text', '{}', 'read')`,
      [tenant.id],
    );

    const user = (await app.inject({ method: 'POST', url: '/v1/users', headers: ga, payload: { name: 'GY User', email: 'u@island.test', role: 'company_user', office_id: gy } })).json();
    const u = await login('u@island.test', user.password);
    const ov = (await app.inject({ method: 'GET', url: '/v1/overview', headers: u })).json();
    expect(ov.phone_numbers.map((p: any) => p.phone_number_id)).toEqual(['22']);
    expect(ov.usage.metrics.sent).toBe(1);
    expect(ov.usage.gateway_fees).toBeNull();
    const msgs = (await app.inject({ method: 'GET', url: '/v1/messages', headers: u })).json();
    expect(msgs.data.map((m: any) => m.contact_wa_id)).toEqual(['5922']);

    // Failed messages: the reason in the list, and a CSV per office to send them by SMS.
    await db.query(
      `INSERT INTO messages (tenant_id, phone_number_id, direction, contact_wa_id, type, payload, status, error) VALUES
        ($1, '22', 'outbound', '5923', 'text', '{"text":{"body":"Your claim, is ready"}}', 'failed', '[{"code":131026,"title":"Message undeliverable"}]'),
        ($1, '11', 'outbound', '5973', 'text', '{"text":{"body":"SR only"}}', 'failed', '[{"code":131026}]')`,
      [tenant.id],
    );
    const failed = (await app.inject({ method: 'GET', url: '/v1/messages?status=failed', headers: u })).json();
    expect(failed.data[0].failure).toMatchObject({ code: 131026, sms: true });
    const csv = await app.inject({ method: 'GET', url: '/v1/messages/failed.csv', headers: u });
    expect(csv.statusCode).toBe(200);
    expect(csv.body).toContain('5923,');
    expect(csv.body).toContain('"Your claim, is ready"');
    expect(csv.body).not.toContain('5973');

    const gov = (await app.inject({ method: 'GET', url: '/v1/overview', headers: ga })).json();
    expect(gov.phone_numbers).toHaveLength(2);
    expect(gov.usage.gateway_fees.total_cents).toBeGreaterThan(0);

    // Lucelence sets the margin on Meta's charges and the YCloud warning in the dashboard.
    expect((await app.inject({ method: 'GET', url: '/admin/settings', headers: ADMIN })).json()).toEqual({ meta_markup_pct: 0, ycloud_low_balance_usd: 100 });
    const st = await app.inject({ method: 'PUT', url: '/admin/settings', headers: ADMIN, payload: { meta_markup_pct: 10, ycloud_low_balance_usd: 250 } });
    expect(st.json()).toEqual({ meta_markup_pct: 10, ycloud_low_balance_usd: 250 });
    expect((await app.inject({ method: 'PUT', url: '/admin/settings', headers: ADMIN, payload: { meta_markup_pct: 500 } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'GET', url: '/admin/settings', headers: ga })).statusCode).not.toBe(200);
    await db.query(`INSERT INTO messages (tenant_id, phone_number_id, direction, contact_wa_id, type, payload, status, meta_cost) VALUES ($1, '11', 'outbound', '5979', 'text', '{}', 'delivered', 1.00)`, [tenant.id]);
    const metaLine = (await app.inject({ method: 'GET', url: '/v1/overview', headers: ga })).json().usage.gateway_fees.lines.find((l: any) => l.description.startsWith('WhatsApp charges by Meta'));
    expect(metaLine.amount_cents).toBe(110);

    // Company IT: API keys yes, everything else no.
    const it = (await app.inject({ method: 'POST', url: '/v1/users', headers: ga, payload: { name: 'IT', email: 'it@island.test', role: 'company_it' } })).json();
    expect(it.user.role).toBe('company_it');
    const i = await login('it@island.test', it.password);
    expect((await app.inject({ method: 'GET', url: '/v1/api-keys', headers: i })).statusCode).toBe(200);
    for (const url of ['/v1/overview', '/v1/messages', '/v1/templates', '/v1/broadcasts', '/v1/conversations']) {
      expect((await app.inject({ method: 'GET', url, headers: i })).statusCode, url).toBe(403);
    }

    // Templates are never deleted (Marlon, 09-12-2026): there is no delete route, only switching off.
    for (const method of ['DELETE', 'POST'] as const) {
      const del = await app.inject({ method, url: method === 'DELETE' ? '/v1/templates/premie_herinnering/nl' : '/v1/templates/premie_herinnering/nl/delete', headers: ga });
      expect(del.statusCode, method).toBe(404);
    }

    // Enterprise: chatbots per office. A bot must have an office before it can be switched on.
    const bot = (await app.inject({ method: 'POST', url: '/v1/chatbots', headers: ga, payload: { name: 'All offices bot' } })).json();
    const on = await app.inject({ method: 'PUT', url: `/v1/chatbots/${bot.id}`, headers: ga, payload: { enabled: true } });
    expect(on.json().error).toBe('office_required');
    const on2 = await app.inject({ method: 'PUT', url: `/v1/chatbots/${bot.id}`, headers: ga, payload: { enabled: true, office_id: gy } });
    expect(on2.statusCode).toBe(200);
    expect(on2.json().office_id).toBe(gy);
  });
});

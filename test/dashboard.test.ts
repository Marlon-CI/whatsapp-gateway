/**
 * Dashboard logins, roles and CSRF protection against a real Postgres.
 * Runs when TEST_DATABASE_URL is set.
 */
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { loadConfig } from '../src/config.js';
import { createDb, migrate, type Db } from '../src/db.js';
import { GraphClient } from '../src/lib/graph.js';
import { buildServer } from '../src/server.js';
import { createUser } from '../src/services/users.js';
import { hashPassword, verifyPassword } from '../src/lib/password.js';

const DB_URL = process.env.TEST_DATABASE_URL;
const CSRF = { 'x-requested-with': 'gateway' };

describe('passwords', () => {
  it('hashes and verifies', async () => {
    const h = await hashPassword('correct horse battery');
    expect(await verifyPassword('correct horse battery', h)).toBe(true);
    expect(await verifyPassword('wrong', h)).toBe(false);
  });
});

describe.skipIf(!DB_URL)('dashboard auth', () => {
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
    const cookie = res.cookies.find((c) => c.name === 'gw_session');
    return { res, cookie: cookie ? `gw_session=${cookie.value}` : '' };
  }

  it('lets an operator manage clients and a client owner manage their own account only', async () => {
    await createUser(db, { email: 'Ops@Example.com', name: 'Ops', password: 'operator-password', role: 'operator', tenantId: null });

    expect((await login('ops@example.com', 'nope')).res.statusCode).toBe(401);
    expect((await login('nobody@example.com', 'whatever')).res.statusCode).toBe(401);
    const ops = await login('ops@example.com', 'operator-password');
    expect(ops.res.statusCode).toBe(200);
    const opsH = { cookie: ops.cookie, ...CSRF };

    const me = (await app.inject({ method: 'GET', url: '/auth/me', headers: { cookie: ops.cookie } })).json();
    expect(me.user.role).toBe('operator');

    // CSRF header is required for changes made with a session.
    expect((await app.inject({ method: 'POST', url: '/admin/tenants', headers: { cookie: ops.cookie }, payload: { name: 'X' } })).statusCode).toBe(403);
    const tenant = (await app.inject({ method: 'POST', url: '/admin/tenants', headers: opsH, payload: { name: 'Island Insurance', monthly_fee_cents: 2500 } })).json();
    const owner = (await app.inject({ method: 'POST', url: `/admin/tenants/${tenant.id}/users`, headers: opsH, payload: { name: 'Owner', email: 'owner@insure.sr' } })).json();
    expect(owner.password).toBeTruthy();
    expect((await app.inject({ method: 'POST', url: `/admin/tenants/${tenant.id}/users`, headers: opsH, payload: { name: 'Dup', email: 'OWNER@insure.sr' } })).statusCode).toBe(409);

    const overview = (await app.inject({ method: 'GET', url: '/admin/overview', headers: opsH })).json();
    expect(overview.tenants).toHaveLength(1);
    expect(overview.estimated_revenue_cents).toBe(2500);

    // Operators are not clients.
    expect((await app.inject({ method: 'GET', url: '/v1/overview', headers: opsH })).statusCode).toBe(401);

    const own = await login('owner@insure.sr', owner.password);
    const ownH = { cookie: own.cookie, ...CSRF };
    expect((await app.inject({ method: 'GET', url: '/admin/tenants', headers: ownH })).statusCode).toBe(401);
    const ov = (await app.inject({ method: 'GET', url: '/v1/overview', headers: ownH })).json();
    expect(ov.tenant.name).toBe('Island Insurance');
    expect(ov.usage.gateway_fees.total_cents).toBe(2500);

    const key = (await app.inject({ method: 'POST', url: '/v1/api-keys', headers: ownH, payload: { name: 'CRM' } })).json();
    expect(key.key).toMatch(/^wgk_/);
    // API keys cannot manage keys or users.
    expect((await app.inject({ method: 'GET', url: '/v1/api-keys', headers: { authorization: `Bearer ${key.key}` } })).statusCode).toBe(403);

    const agent = (await app.inject({ method: 'POST', url: '/v1/users', headers: ownH, payload: { name: 'Agent', email: 'agent@insure.sr', role: 'company_user' } })).json();
    const ag = await login('agent@insure.sr', agent.password);
    const agH = { cookie: ag.cookie, ...CSRF };
    expect((await app.inject({ method: 'GET', url: '/v1/messages', headers: agH })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/v1/api-keys', headers: agH })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: '/v1/users', headers: agH })).statusCode).toBe(403);

    // Disabling the agent ends their session.
    await app.inject({ method: 'PATCH', url: `/v1/users/${agent.user.id}`, headers: ownH, payload: { disabled: true } });
    expect((await app.inject({ method: 'GET', url: '/v1/messages', headers: agH })).statusCode).toBe(401);

    // Suspending the client signs everyone out of it.
    await app.inject({ method: 'PATCH', url: `/admin/tenants/${tenant.id}`, headers: opsH, payload: { status: 'suspended' } });
    expect((await app.inject({ method: 'GET', url: '/v1/overview', headers: ownH })).statusCode).toBe(401);
    expect((await login('owner@insure.sr', owner.password)).res.statusCode).toBe(403);

    // Password change, then logout.
    const pw = await app.inject({ method: 'POST', url: '/auth/password', headers: opsH, payload: { current: 'operator-password', next: 'a-brand-new-password' } });
    expect(pw.statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/auth/me', headers: { cookie: ops.cookie } })).statusCode).toBe(401);
    expect((await login('ops@example.com', 'a-brand-new-password')).res.statusCode).toBe(200);
  });
});

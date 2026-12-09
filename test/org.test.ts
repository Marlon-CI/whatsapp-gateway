/**
 * Offices, departments, roles with per-user permissions, and the audit trail, against a real Postgres.
 * Runs when TEST_DATABASE_URL is set.
 */
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { loadConfig } from '../src/config.js';
import { createDb, migrate, type Db } from '../src/db.js';
import { GraphClient } from '../src/lib/graph.js';
import { buildServer } from '../src/server.js';
import { effectivePermissions } from '../src/permissions.js';
import { createUser } from '../src/services/users.js';

const DB_URL = process.env.TEST_DATABASE_URL;
const CSRF = { 'x-requested-with': 'gateway' };
const ADMIN = { authorization: 'Bearer admin-token-for-tests-0123456789' };

describe('permissions', () => {
  it('applies per-user changes on top of the role defaults', () => {
    expect(effectivePermissions('company_user', {})).toContain('inbox.reply');
    expect(effectivePermissions('company_user', {})).not.toContain('broadcasts.approve');
    const p = effectivePermissions('company_user', { 'broadcasts.approve': true, 'broadcasts.send': false, 'made.up': true });
    expect(p).toContain('broadcasts.approve');
    expect(p).not.toContain('broadcasts.send');
    expect(p).not.toContain('made.up');
  });
});

describe.skipIf(!DB_URL)('offices and departments', () => {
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

  it('gives a multi-country company offices, departments and scoped users', async () => {
    const tenant = (await app.inject({ method: 'POST', url: '/admin/tenants', headers: ADMIN, payload: { name: 'Demo Insurance Group' } })).json();
    const admin = (await app.inject({ method: 'POST', url: `/admin/tenants/${tenant.id}/users`, headers: ADMIN, payload: { name: 'Group Admin', email: 'admin@group.sr' } })).json();
    expect(admin.user.role).toBe('company_admin');
    const g = await login('admin@group.sr', admin.password);

    // The first office comes with the company.
    let offices = (await app.inject({ method: 'GET', url: '/v1/offices', headers: g })).json().data;
    expect(offices.map((o: any) => o.country_code)).toEqual(['SR']);
    const sr = offices[0];

    const gy = await app.inject({ method: 'POST', url: '/v1/offices', headers: g, payload: { name: 'Guyana', country_code: 'GY', languages: ['en'] } });
    expect(gy.statusCode).toBe(201);
    expect((await app.inject({ method: 'POST', url: '/v1/offices', headers: g, payload: { name: 'Guyana', country_code: 'GY', languages: ['en'] } })).statusCode).toBe(409);
    expect((await app.inject({ method: 'POST', url: '/v1/offices', headers: g, payload: { name: 'X', country_code: 'gy', languages: ['en'] } })).statusCode).toBe(400);

    const claims = (await app.inject({ method: 'POST', url: '/v1/departments', headers: g, payload: { name: 'Claims', office_id: sr.id } })).json();
    const gyDept = (await app.inject({ method: 'POST', url: '/v1/departments', headers: g, payload: { name: 'Claims', office_id: gy.json().id } })).json();

    // An office admin for Guyana sees only Guyana, and cannot place people in Suriname.
    const gyAdmin = (
      await app.inject({ method: 'POST', url: '/v1/users', headers: g, payload: { name: 'GY Admin', email: 'gy@group.sr', role: 'company_admin', office_id: gy.json().id } })
    ).json();
    const ga = await login('gy@group.sr', gyAdmin.password);
    offices = (await app.inject({ method: 'GET', url: '/v1/offices', headers: ga })).json().data;
    expect(offices.map((o: any) => o.name)).toEqual(['Guyana']);
    expect((await app.inject({ method: 'POST', url: '/v1/offices', headers: ga, payload: { name: 'TT', country_code: 'TT', languages: ['en'] } })).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: '/v1/departments', headers: ga, payload: { name: 'Sales', office_id: sr.id } })).statusCode).toBe(403);
    const wrong = await app.inject({ method: 'POST', url: '/v1/users', headers: ga, payload: { name: 'U', email: 'u@group.sr', department_ids: [claims.id] } });
    expect(wrong.json().error).toBe('unknown_department');
    const gyUser = await app.inject({ method: 'POST', url: '/v1/users', headers: ga, payload: { name: 'U', email: 'u@group.sr', department_ids: [gyDept.id] } });
    expect(gyUser.statusCode).toBe(201);
    const users = (await app.inject({ method: 'GET', url: '/v1/users', headers: ga })).json().data;
    expect(users.map((u: any) => u.email).sort()).toEqual(['gy@group.sr', 'u@group.sr']);
    expect(users.find((u: any) => u.email === 'u@group.sr').department_ids).toEqual([gyDept.id]);

    // A company user gets an extra permission, and loses it again.
    const u = await login('u@group.sr', gyUser.json().password);
    expect((await app.inject({ method: 'GET', url: '/v1/audit', headers: u })).statusCode).toBe(403);
    await app.inject({ method: 'PATCH', url: `/v1/users/${gyUser.json().user.id}`, headers: ga, payload: { permissions: { 'audit.view': true } } });
    const u2 = await login('u@group.sr', gyUser.json().password);
    const me = (await app.inject({ method: 'GET', url: '/auth/me', headers: u2 })).json();
    expect(me.user.permissions).toContain('audit.view');
    expect(me.office.name).toBe('Guyana');
    const trail = (await app.inject({ method: 'GET', url: '/v1/audit', headers: u2 })).json();
    // Someone tied to an office sees only what people of that office did, not the group admin's changes.
    expect(trail.data.map((a: any) => a.action)).toContain('user.login');
    expect(trail.data.map((a: any) => a.action)).not.toContain('office.created');
    expect(trail.data[0].actor_name).toBeTruthy();

    // Language preference.
    expect((await app.inject({ method: 'PATCH', url: '/auth/preferences', headers: u2, payload: { locale: 'nl' } })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/auth/me', headers: u2 })).json().user.locale).toBe('nl');

    // The IT person: a company user with only API access ticked. There is no separate developer role.
    expect((await app.inject({ method: 'POST', url: '/v1/users', headers: g, payload: { name: 'X', email: 'x@group.sr', role: 'developer' } })).statusCode).toBe(400);
    const dev = (
      await app.inject({
        method: 'POST', url: '/v1/users', headers: g,
        payload: { name: 'Dev', email: 'dev@group.sr', role: 'company_user', permissions: { 'api.manage': true, 'inbox.reply': false, 'broadcasts.send': false } },
      })
    ).json();
    const d = await login('dev@group.sr', dev.password);
    expect((await app.inject({ method: 'GET', url: '/v1/api-keys', headers: d })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/v1/users', headers: d })).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: '/v1/messages', headers: d, payload: {} })).statusCode).toBe(403);

    // The last office cannot be removed; an empty extra office can.
    expect((await app.inject({ method: 'DELETE', url: `/v1/offices/${gy.json().id}`, headers: g })).statusCode).toBe(204);
    expect((await app.inject({ method: 'DELETE', url: `/v1/offices/${sr.id}`, headers: g })).statusCode).toBe(409);
  });

  it('lets the Lucelence admin work inside a company, and company admins switch templates off', async () => {
    await createUser(db, { email: 'ops@lucelence.sr', name: 'Lucelence Admin', password: 'operator-password-1', role: 'operator', tenantId: null });
    const op = await login('ops@lucelence.sr', 'operator-password-1');
    const tenant = (await app.inject({ method: 'POST', url: '/admin/tenants', headers: op, payload: { name: 'Demo Shop' } })).json();

    // Without a company chosen, company routes stay closed to the operator.
    expect((await app.inject({ method: 'GET', url: '/v1/offices', headers: op })).statusCode).toBe(401);
    const inside = { ...op, 'x-tenant-id': tenant.id };
    const office = (await app.inject({ method: 'GET', url: '/v1/offices', headers: inside })).json().data[0];
    const dept = await app.inject({ method: 'POST', url: '/v1/departments', headers: inside, payload: { name: 'Sales', office_id: office.id } });
    expect(dept.statusCode).toBe(201);
    const user = await app.inject({ method: 'POST', url: '/v1/users', headers: inside, payload: { name: 'Shop User', email: 'user@shop.sr', role: 'company_user', department_ids: [dept.json().id] } });
    expect(user.statusCode).toBe(201);
    const audit = (await app.inject({ method: 'GET', url: '/v1/audit', headers: inside })).json().data;
    expect(audit.some((a: any) => a.action === 'department.created' && a.actor_name === 'Lucelence Admin')).toBe(true);

    // A company user cannot switch templates; the company admin can, and sending it is then refused.
    const u = await login('user@shop.sr', user.json().password);
    expect((await app.inject({ method: 'PUT', url: '/v1/templates/payment_due/nl/disabled', headers: u, payload: { disabled: true } })).statusCode).toBe(403);
    expect((await app.inject({ method: 'PUT', url: '/v1/templates/payment_due/nl/disabled', headers: inside, payload: { disabled: true } })).statusCode).toBe(200);
    const send = await app.inject({ method: 'POST', url: '/v1/messages', headers: inside, payload: { to: '5978001234', type: 'template', template: { name: 'payment_due', language: { code: 'nl' } } } });
    expect(send.json().error).toBe('template_disabled');
    await app.inject({ method: 'PUT', url: '/v1/templates/payment_due/nl/disabled', headers: inside, payload: { disabled: false } });
    const again = await app.inject({ method: 'POST', url: '/v1/messages', headers: inside, payload: { to: '5978001234', type: 'template', template: { name: 'payment_due', language: { code: 'nl' } } } });
    expect(again.json().error).toBe('no_whatsapp_number');
  });
});

/**
 * End-to-end flow against a real Postgres with Meta mocked.
 * Runs when TEST_DATABASE_URL is set, for example postgres://gateway:gateway@localhost:5432/gateway_test
 */
import { createHmac, randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { Job } from 'bullmq';
import { loadConfig } from '../src/config.js';
import { createDb, migrate, type Db } from '../src/db.js';
import { GraphClient } from '../src/lib/graph.js';
import { encrypt } from '../src/lib/crypto.js';
import { buildServer } from '../src/server.js';
import { processSend } from '../src/workers/send.js';
import { processDelivery } from '../src/workers/deliver.js';
import type { AppContext } from '../src/context.js';

const DB_URL = process.env.TEST_DATABASE_URL;
const ADMIN = 'admin-token-for-tests-0123456789';
const APP_SECRET = 'meta-app-secret';

describe.skipIf(!DB_URL)('gateway flow', () => {
  let db: Db;
  let app: FastifyInstance;
  let ctx: AppContext;
  const jobs: { queue: string; data: any }[] = [];
  const graphCalls: { url: string; body: any }[] = [];

  const fakeQueue = (queue: string) => ({ add: async (_n: string, data: any) => void jobs.push({ queue, data }), close: async () => {} });
  const fakeFetch = (async (url: string, init: any) => {
    graphCalls.push({ url, body: init?.body ? JSON.parse(init.body) : undefined });
    return new Response(JSON.stringify({ messages: [{ id: 'wamid.OUT1' }] }), { status: 200 });
  }) as unknown as typeof fetch;
  const job = (data: any) => ({ data, attemptsMade: 0, opts: { attempts: 5 } }) as unknown as Job;

  beforeAll(async () => {
    db = createDb(DB_URL!);
    await db.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrate(db);
    const config = loadConfig({
      NODE_ENV: 'test',
      ADMIN_TOKEN: ADMIN,
      ENCRYPTION_KEY: randomBytes(32).toString('base64'),
      META_APP_SECRET: APP_SECRET,
      META_WEBHOOK_VERIFY_TOKEN: 'verify-me',
    });
    ctx = {
      config,
      db,
      graph: new GraphClient({ baseUrl: 'https://graph.test', version: 'v25.0', fetchImpl: fakeFetch }),
      queues: { send: fakeQueue('send'), delivery: fakeQueue('delivery') } as any,
    };
    app = await buildServer(ctx, { logger: false });
  });

  afterAll(async () => {
    await app?.close();
    await db?.end();
  });

  it('runs tenant setup, sending, Meta webhooks, usage and forwarding', async () => {
    const admin = { authorization: `Bearer ${ADMIN}` };
    expect((await app.inject({ method: 'GET', url: '/admin/tenants' })).statusCode).toBe(401);

    const tenant = (await app.inject({ method: 'POST', url: '/admin/tenants', headers: admin, payload: { name: 'Demo Bank', monthly_fee_cents: 5000, per_message_fee_cents: 0.5 } })).json();
    const key = (await app.inject({ method: 'POST', url: `/admin/tenants/${tenant.id}/api-keys`, headers: admin, payload: { name: 'core banking' } })).json();
    const auth = { authorization: `Bearer ${key.key}` };

    // No number yet.
    const early = await app.inject({ method: 'POST', url: '/v1/messages', headers: auth, payload: { to: '5978000002', type: 'text', text: { body: 'Hi' } } });
    expect(early.statusCode).toBe(409);

    // Simulate a finished Embedded Signup.
    const waba = await db.query("INSERT INTO waba_accounts (tenant_id, waba_id, business_token_enc) VALUES ($1, '111', $2) RETURNING id", [
      tenant.id,
      encrypt('EAAG-token', ctx.config.ENCRYPTION_KEY),
    ]);
    await db.query("INSERT INTO phone_numbers (tenant_id, waba_account_id, phone_number_id, is_default) VALUES ($1, $2, 'PN1', true)", [tenant.id, waba.rows[0].id]);

    const webhook = (await app.inject({ method: 'PUT', url: '/v1/webhook-endpoint', headers: auth, payload: { url: 'https://client.example/hook' } })).json();
    expect(webhook.secret).toMatch(/^whsec_/);

    const bad = await app.inject({ method: 'POST', url: '/v1/messages', headers: auth, payload: { to: '5978000002', type: 'text' } });
    expect(bad.statusCode).toBe(400);

    const sent = await app.inject({ method: 'POST', url: '/v1/messages', headers: auth, payload: { to: '+5978000002', type: 'text', text: { body: 'Hi' }, client_reference: 'tx-1' } });
    expect(sent.statusCode).toBe(202);
    const msgId = sent.json().id;
    expect(jobs.at(-1)).toEqual({ queue: 'send', data: { messageId: msgId } });

    await processSend(ctx, job({ messageId: msgId }));
    expect(graphCalls.at(-1)!.url).toBe('https://graph.test/v25.0/PN1/messages');
    expect(graphCalls.at(-1)!.body).toMatchObject({ messaging_product: 'whatsapp', to: '5978000002', type: 'text', text: { body: 'Hi' } });

    // Meta webhooks: unsigned is refused; signed delivered status and an inbound reply are stored.
    const payload = JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [{ id: '111', changes: [{ field: 'messages', value: {
        metadata: { phone_number_id: 'PN1' },
        statuses: [{ id: 'wamid.OUT1', status: 'delivered', recipient_id: '5978000002', timestamp: '1', pricing: { billable: true, category: 'utility' } }],
        messages: [{ id: 'wamid.IN1', from: '5978000002', timestamp: '2', type: 'text', text: { body: 'Thanks' } }],
      } }] }],
    });
    const sig = 'sha256=' + createHmac('sha256', APP_SECRET).update(payload).digest('hex');
    const headers = { 'content-type': 'application/json' };
    expect((await app.inject({ method: 'POST', url: '/webhooks/meta', headers, payload })).statusCode).toBe(401);
    const ok = await app.inject({ method: 'POST', url: '/webhooks/meta', headers: { ...headers, 'x-hub-signature-256': sig }, payload });
    expect(ok.statusCode).toBe(200);
    // Meta retries are ignored.
    await app.inject({ method: 'POST', url: '/webhooks/meta', headers: { ...headers, 'x-hub-signature-256': sig }, payload });

    const msg = (await app.inject({ method: 'GET', url: `/v1/messages/${msgId}`, headers: auth })).json();
    expect(msg).toMatchObject({ status: 'delivered', wa_message_id: 'wamid.OUT1', pricing_category: 'utility', client_reference: 'tx-1' });

    const usage = (await app.inject({ method: 'GET', url: '/v1/usage', headers: auth })).json();
    expect(usage.metrics).toMatchObject({ sent: 1, delivered: 1, inbound: 1, 'meta_billable:utility': 1 });
    expect(usage.gateway_fees).toMatchObject({ monthly_fee_cents: 5000, messages_sent: 1, total_cents: 5001 });

    // Forwarded events reach the client's webhook, signed.
    const deliveries = jobs.filter((j) => j.queue === 'delivery');
    expect(deliveries.length).toBe(3); // status twice (retry re-forwards status), inbound once
    let received: { headers: Record<string, string>; body: string } | null = null;
    const clientFetch = (async (_url: string, init: any) => {
      received = { headers: init.headers, body: init.body };
      return new Response('ok', { status: 200 });
    }) as unknown as typeof fetch;
    await processDelivery(ctx, job(deliveries[1]!.data), clientFetch);
    const [, t, v1] = /^t=(\d+),v1=([0-9a-f]+)$/.exec(received!.headers['X-Gateway-Signature']!)!;
    expect(createHmac('sha256', webhook.secret).update(`${t}.${received!.body}`).digest('hex')).toBe(v1);
    expect(JSON.parse(received!.body).type).toMatch(/^message\./);

    // Another tenant's key cannot read this tenant's message.
    const other = (await app.inject({ method: 'POST', url: '/admin/tenants', headers: admin, payload: { name: 'Other Co' } })).json();
    const otherKey = (await app.inject({ method: 'POST', url: `/admin/tenants/${other.id}/api-keys`, headers: admin, payload: { name: 'k' } })).json();
    expect((await app.inject({ method: 'GET', url: `/v1/messages/${msgId}`, headers: { authorization: `Bearer ${otherKey.key}` } })).statusCode).toBe(404);

    // Revoked keys stop working.
    await app.inject({ method: 'DELETE', url: `/admin/api-keys/${key.id}`, headers: admin });
    expect((await app.inject({ method: 'GET', url: '/v1/usage', headers: auth })).statusCode).toBe(401);
  });

  it('answers Meta webhook verification', async () => {
    const ok = await app.inject({ method: 'GET', url: '/webhooks/meta?hub.mode=subscribe&hub.verify_token=verify-me&hub.challenge=42' });
    expect(ok.body).toBe('42');
    expect((await app.inject({ method: 'GET', url: '/webhooks/meta?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=42' })).statusCode).toBe(403);
  });
});

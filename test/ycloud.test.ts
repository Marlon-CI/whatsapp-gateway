/**
 * YCloud as messaging backend (Partner Direct Link), with YCloud's API mocked.
 * The flow test runs when TEST_DATABASE_URL is set, like the other integration tests.
 */
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { Job } from 'bullmq';
import { loadConfig } from '../src/config.js';
import { createDb, migrate, type Db } from '../src/db.js';
import { GraphClient } from '../src/lib/graph.js';
import { signYCloudPayload, verifyYCloudSignature, YCloudClient } from '../src/lib/ycloud.js';
import { buildServer } from '../src/server.js';
import { processSend } from '../src/workers/send.js';
import { buildMonthlyInvoices } from '../src/services/billing.js';
import { checkYCloudBalance } from '../src/services/ycloud-balance.js';
import { toYCloudMessage } from '../src/services/channel.js';
import { parseYCloudEvent } from '../src/services/ycloud-events.js';
import type { AppContext } from '../src/context.js';

const SECRET = 'whsec_test_secret';

describe('YCloud signature', () => {
  const body = '{"id":"evt_1","type":"whatsapp.message.updated"}';
  it('accepts a fresh, correct signature and refuses the rest', () => {
    const now = Date.now();
    const header = signYCloudPayload(SECRET, body, Math.floor(now / 1000));
    expect(verifyYCloudSignature(SECRET, Buffer.from(body), header, now)).toBe(true);
    expect(verifyYCloudSignature('other', Buffer.from(body), header, now)).toBe(false);
    expect(verifyYCloudSignature(SECRET, Buffer.from(body + ' '), header, now)).toBe(false);
    expect(verifyYCloudSignature(SECRET, Buffer.from(body), header, now + 10 * 60_000)).toBe(false); // too old
    expect(verifyYCloudSignature(SECRET, Buffer.from(body), undefined, now)).toBe(false);
    expect(verifyYCloudSignature(SECRET, Buffer.from(body), 't=abc,s=00', now)).toBe(false);
  });
});

describe('YCloud message mapping', () => {
  it('keeps Meta content and changes the addressing', () => {
    const out = toYCloudMessage('+5978123456', { messaging_product: 'whatsapp', to: '5978000002', type: 'template', template: { name: 'otp', language: { code: 'en' } } }, 'm-1');
    expect(out).toEqual({ from: '+5978123456', to: '+5978000002', type: 'template', template: { name: 'otp', language: { code: 'en' } }, externalId: 'm-1' });
  });
  it('refuses media uploaded to Meta by id', () => {
    expect(() => toYCloudMessage('+1', { to: '2', type: 'image', image: { id: '123' } })).toThrow(/link/);
    expect(toYCloudMessage('+1', { to: '2', type: 'image', image: { link: 'https://x/y.png' } })).toMatchObject({ image: { link: 'https://x/y.png' } });
  });
});

describe('parseYCloudEvent', () => {
  it('maps inbound messages to Meta-shaped messages', () => {
    const p = parseYCloudEvent({
      id: 'e1', type: 'whatsapp.inbound_message.received',
      whatsappInboundMessage: { id: 'yc-in', wamid: 'wamid.IN', wabaId: 'W', from: '+5978000002', to: '+5978123456', sendTime: '2026-12-09T12:00:00.000Z', type: 'button', button: { text: 'STOP', payload: 'stop' }, customerProfile: { name: 'Anita' } },
    });
    expect(p).toMatchObject({ kind: 'inbound', to: '+5978123456', event: { waMessageId: 'wamid.IN', from: '5978000002', contactName: 'Anita', messageType: 'button', timestamp: '1796817600' } });
    if (p.kind === 'inbound') expect(p.event.message).toEqual({ id: 'wamid.IN', from: '5978000002', timestamp: '1796817600', type: 'button', button: { text: 'STOP', payload: 'stop' } });
  });
  it('maps status with price, ignores accepted, and recognises the finished signup', () => {
    const s = parseYCloudEvent({ id: 'e2', type: 'whatsapp.message.updated', whatsappMessage: { id: 'yc1', wamid: 'wamid.Y1', status: 'delivered', from: '+1', to: '+2', externalId: 'x', totalPrice: 0.0089, pricingCategory: 'UTILITY' } });
    expect(s).toMatchObject({ kind: 'status', wamid: 'wamid.Y1', externalId: 'x', event: { status: 'delivered', recipient: '2', cost: 0.0089, pricing: { billable: true, category: 'utility' } } });
    expect(parseYCloudEvent({ id: 'e3', type: 'whatsapp.message.updated', whatsappMessage: { id: 'yc1', status: 'accepted' } }).kind).toBe('ignore');
    expect(parseYCloudEvent({ id: 'e4', type: 'whatsapp.business_account.updated', whatsappBusinessAccount: { id: 'W', updateEvent: 'PARTNER_ADDED', partnerCustomerId: 'T', paymentMethodAttached: true } }))
      .toEqual({ kind: 'partner_added', wabaId: 'W', partnerCustomerId: 'T', paymentMethodAttached: true });
    expect(parseYCloudEvent({ id: 'e5', type: 'whatsapp.template.reviewed', whatsappTemplate: { wabaId: 'W', name: 'otp', status: 'APPROVED' } })).toMatchObject({ kind: 'account', field: 'message_template_status_update' });
  });
});

const DB_URL = process.env.TEST_DATABASE_URL;
const ADMIN = 'admin-token-for-tests-0123456789';

describe.skipIf(!DB_URL)('YCloud backend flow', () => {
  let db: Db;
  let app: FastifyInstance;
  let ctx: AppContext;
  const jobs: { queue: string; data: any }[] = [];
  const calls: { method: string; url: string; body: any; key: string | null }[] = [];

  const fakeQueue = (queue: string) => ({ add: async (_n: string, data: any) => void jobs.push({ queue, data }), close: async () => {} });
  const ycloudFetch = (async (url: string, init: any) => {
    const u = new URL(url);
    const body = init?.body ? JSON.parse(init.body) : undefined;
    calls.push({ method: init.method, url: u.pathname + u.search, body, key: init.headers['X-API-Key'] ?? null });
    const json = (status: number, b: unknown) => new Response(JSON.stringify(b), { status });
    const path = u.pathname.replace('/v2/', '');
    if (path === 'partner/embeddedSignup/links') return json(200, { onboardingUrl: 'https://signup.ycloud.test/abc', expiresAt: Date.now() + 7_200_000 });
    if (path === 'whatsapp/phoneNumbers') return json(200, { items: [{ id: 'PNY1', phoneNumber: '+5978123456', displayPhoneNumber: '+597 812-3456', wabaId: 'WABAY', verifiedName: 'Demo Insurer' }], total: 1 });
    if (path === 'whatsapp/messages/sendDirectly') return json(200, { id: 'yc1', wamid: 'wamid.Y1', status: 'accepted', from: body.from, to: body.to, wabaId: 'WABAY', externalId: body.externalId });
    if (path === 'whatsapp/templates' && init.method === 'GET') return json(200, { items: [{ wabaId: 'WABAY', name: 'otp', language: 'en', status: 'APPROVED', category: 'AUTHENTICATION', components: [] }], total: 1 });
    if (path === 'whatsapp/templates') return json(200, { ...body, status: 'PENDING' });
    if (path === 'balance') return json(200, { amount: 42.5, currency: 'USD' });
    return json(404, { error: { message: 'not mocked' } });
  }) as unknown as typeof fetch;
  const job = (data: any) => ({ data, attemptsMade: 0, opts: { attempts: 5 } }) as unknown as Job;
  const admin = { authorization: `Bearer ${ADMIN}` };
  const hook = (event: Record<string, unknown>, signed = true) => {
    const payload = JSON.stringify(event);
    return app.inject({ method: 'POST', url: '/webhooks/ycloud', headers: { 'content-type': 'application/json', ...(signed ? { 'ycloud-signature': signYCloudPayload(SECRET, payload) } : {}) }, payload });
  };

  beforeAll(async () => {
    db = createDb(DB_URL!);
    await db.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrate(db);
    const config = loadConfig({ NODE_ENV: 'test', ADMIN_TOKEN: ADMIN, ENCRYPTION_KEY: randomBytes(32).toString('base64'), YCLOUD_API_KEY: 'yc-key', YCLOUD_WEBHOOK_SECRET: SECRET, META_CHARGES_MARKUP_PCT: '10' });
    ctx = {
      config,
      db,
      graph: new GraphClient({ baseUrl: 'https://graph.test', version: 'v25.0', fetchImpl: (async () => { throw new Error('Meta must not be called'); }) as unknown as typeof fetch }),
      ycloud: new YCloudClient({ apiKey: 'yc-key', baseUrl: 'https://api.ycloud.test/v2', fetchImpl: ycloudFetch }),
      queues: { send: fakeQueue('send'), delivery: fakeQueue('delivery'), bots: fakeQueue('bots') } as any,
    };
    app = await buildServer(ctx, { logger: false });
  });

  afterAll(async () => {
    await app?.close();
    await db?.end();
  });

  it('connects through Direct Link, sends, receives, tracks Meta charges and invoices them', async () => {
    const tenant = (await app.inject({ method: 'POST', url: '/admin/tenants', headers: admin, payload: { name: 'Demo Insurer' } })).json();
    expect((await app.inject({ method: 'PATCH', url: `/admin/tenants/${tenant.id}`, headers: admin, payload: { messaging_provider: 'ycloud' } })).json().messaging_provider).toBe('ycloud');

    // The onboarding link sends the company to YCloud's signup page, made for this company.
    const link = (await app.inject({ method: 'POST', url: `/admin/tenants/${tenant.id}/onboarding-link`, headers: admin })).json();
    const open = await app.inject({ method: 'GET', url: new URL(link.url).pathname + new URL(link.url).search });
    expect(open.statusCode).toBe(302);
    expect(open.headers.location).toBe('https://signup.ycloud.test/abc');
    expect(calls.at(-1)).toMatchObject({ method: 'POST', body: { partnerCustomerId: tenant.id, onboardingType: 'WHATSAPP_BUSINESS_PLATFORM', locale: 'en_US' }, key: 'yc-key' });
    expect((await app.inject({ method: 'GET', url: '/onboarding/done?status=connected' })).body).toContain('is connected');

    // YCloud reports the finished signup; unsigned webhooks are refused.
    const added = { id: 'evt_added', type: 'whatsapp.business_account.updated', apiVersion: 'v2', createTime: new Date().toISOString(),
      whatsappBusinessAccount: { id: 'WABAY', updateEvent: 'PARTNER_ADDED', partnerCustomerId: tenant.id, paymentMethodAttached: true } };
    expect((await hook(added, false)).statusCode).toBe(401);
    expect((await hook(added)).json()).toEqual({ received: 1 });
    expect((await hook(added)).json()).toMatchObject({ duplicate: true });
    const detail = (await app.inject({ method: 'GET', url: `/admin/tenants/${tenant.id}`, headers: admin })).json();
    expect(detail.tenant.effective_provider).toBe('ycloud');
    expect(detail.phone_numbers).toEqual([expect.objectContaining({ phone_number_id: 'PNY1', display_phone: '+597 812-3456', verified_name: 'Demo Insurer', is_default: true, provider: 'ycloud' })]);

    // Sending goes through YCloud, with ChatShout's message id as externalId.
    const key = (await app.inject({ method: 'POST', url: `/admin/tenants/${tenant.id}/api-keys`, headers: admin, payload: { name: 'core' } })).json();
    const auth = { authorization: `Bearer ${key.key}` };
    const sent = await app.inject({ method: 'POST', url: '/v1/messages', headers: auth, payload: { to: '+5978000002', type: 'text', text: { body: 'Your policy is renewed' } } });
    expect(sent.statusCode).toBe(202);
    const msgId = sent.json().id;
    await processSend(ctx, job({ messageId: msgId }));
    expect(calls.at(-1)).toMatchObject({ url: '/v2/whatsapp/messages/sendDirectly', body: { from: '+5978123456', to: '+5978000002', type: 'text', text: { body: 'Your policy is renewed' }, externalId: msgId } });
    expect(calls.at(-1)!.body.messaging_product).toBeUndefined();

    // Delivered, with Meta's final price.
    const status = { id: 'evt_status', type: 'whatsapp.message.updated', apiVersion: 'v2', createTime: new Date().toISOString(),
      whatsappMessage: { id: 'yc1', wamid: 'wamid.Y1', wabaId: 'WABAY', from: '+5978123456', to: '+5978000002', status: 'delivered', externalId: msgId, totalPrice: 0.0089, currency: 'USD', pricingCategory: 'utility' } };
    expect((await hook(status)).statusCode).toBe(200);
    const msg = (await app.inject({ method: 'GET', url: `/v1/messages/${msgId}`, headers: auth })).json();
    expect(msg).toMatchObject({ status: 'delivered', wa_message_id: 'wamid.Y1', pricing_category: 'utility' });
    expect(Number((await db.query('SELECT meta_cost FROM messages WHERE id = $1', [msgId])).rows[0].meta_cost)).toBeCloseTo(0.0089);

    // A customer's reply lands in the inbox like any WhatsApp message.
    const inbound = { id: 'evt_in', type: 'whatsapp.inbound_message.received', apiVersion: 'v2', createTime: new Date().toISOString(),
      whatsappInboundMessage: { id: 'yc-in1', wamid: 'wamid.IN1', wabaId: 'WABAY', from: '+5978000002', to: '+5978123456', sendTime: new Date().toISOString(), type: 'text', text: { body: 'Thank you!' }, customerProfile: { name: 'Anita' } } };
    expect((await hook(inbound)).statusCode).toBe(200);
    const stored = (await db.query("SELECT contact_wa_id, type, payload, conversation_id FROM messages WHERE wa_message_id = 'wamid.IN1'")).rows[0];
    expect(stored).toMatchObject({ contact_wa_id: '5978000002', type: 'text', payload: { text: { body: 'Thank you!' } } });
    expect(stored.conversation_id).toBeTruthy();
    expect(jobs.some((j) => j.queue === 'bots')).toBe(true);

    // Templates come from YCloud in Meta's list shape.
    const list = (await app.inject({ method: 'GET', url: '/v1/templates', headers: auth })).json();
    expect(list.data).toEqual([expect.objectContaining({ name: 'otp', status: 'APPROVED', disabled: false })]);
    const made = await app.inject({ method: 'POST', url: '/v1/templates', headers: auth, payload: { name: 'renewal', language: 'en', category: 'UTILITY', components: [{ type: 'BODY', text: 'Renewed' }] } });
    expect(made.statusCode).toBe(201);
    expect(calls.at(-1)).toMatchObject({ method: 'POST', body: { wabaId: 'WABAY', name: 'renewal' } });

    // Meta's charges are passed on in the invoice (10% margin configured in this test).
    await db.query("UPDATE tenants SET plan_id = (SELECT id FROM plans WHERE code = 'starter') WHERE id = $1", [tenant.id]);
    const [inv] = await buildMonthlyInvoices(db, tenant.id, new Date().toISOString().slice(0, 7), ctx.config.META_CHARGES_MARKUP_PCT);
    expect(inv!.lines).toContainEqual({ description: 'WhatsApp charges by Meta for 1 messages', quantity: 1, unit_cents: 1, amount_cents: 1 });

    // Balance: the operator sees a warning below the threshold, and the audit trail gets one note a day.
    expect((await app.inject({ method: 'GET', url: '/admin/ycloud/balance', headers: admin })).json()).toMatchObject({ configured: true, amount: 42.5, low: true, threshold: 100 });
    await checkYCloudBalance(ctx);
    await checkYCloudBalance(ctx);
    expect((await db.query("SELECT count(*)::int AS n FROM audit_log WHERE action = 'ycloud.balance_low'")).rows[0].n).toBe(1);

    // Re-syncing numbers is safe to repeat.
    expect((await app.inject({ method: 'POST', url: `/admin/tenants/${tenant.id}/ycloud/sync-numbers`, headers: admin })).json()).toEqual({ synced: 1 });
    expect((await db.query('SELECT count(*)::int AS n FROM phone_numbers WHERE tenant_id = $1', [tenant.id])).rows[0].n).toBe(1);
  });

  it('refuses a signup for an unknown company and webhooks without a secret', async () => {
    const bad = { id: 'evt_bad', type: 'whatsapp.business_account.updated', apiVersion: 'v2', createTime: new Date().toISOString(),
      whatsappBusinessAccount: { id: 'WABAZ', updateEvent: 'PARTNER_ADDED', partnerCustomerId: '00000000-0000-0000-0000-000000000000' } };
    expect((await hook(bad)).statusCode).toBe(500);
    expect((await db.query("SELECT 1 FROM waba_accounts WHERE waba_id = 'WABAZ'")).rowCount).toBe(0);
  });
});

import { createHmac, timingSafeEqual } from 'node:crypto';
import type { AppContext } from '../context.js';
import { audit } from '../db.js';
import { encrypt } from '../lib/crypto.js';

/** Signed, expiring onboarding links let a client connect WhatsApp without an account in the portal yet. */
export function createOnboardingToken(secret: string, tenantId: string, ttlSeconds = 7 * 24 * 3600, now = Date.now()): string {
  const body = Buffer.from(JSON.stringify({ t: tenantId, exp: Math.floor(now / 1000) + ttlSeconds })).toString('base64url');
  const sig = createHmac('sha256', secret).update(`onboarding.${body}`).digest('base64url');
  return `${body}.${sig}`;
}

export function verifyOnboardingToken(secret: string, token: string, now = Date.now()): string | null {
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  const expected = Buffer.from(createHmac('sha256', secret).update(`onboarding.${body}`).digest('base64url'));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const { t, exp } = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    return typeof t === 'string' && exp * 1000 > now ? t : null;
  } catch {
    return null;
  }
}

export interface ConnectInput {
  code: string;
  waba_id: string;
  phone_number_id: string;
  /** Six-digit two-step verification PIN to register the number with Cloud API. Omit for coexistence numbers. */
  pin?: string;
  /** Office the number belongs to. Defaults to the company's first office. */
  office_id?: string;
}

/** Steps Meta requires after Embedded Signup: exchange code, subscribe to webhooks, register the number. */
export async function connectWhatsApp(ctx: AppContext, tenantId: string, input: ConnectInput, actor: string) {
  const { config, graph, db } = ctx;
  const token = await graph.exchangeCode(config.META_APP_ID, config.META_APP_SECRET, input.code);
  await graph.subscribeApp(input.waba_id, token);
  if (input.pin) await graph.registerPhone(input.phone_number_id, token, input.pin);
  const info = await graph.getPhoneNumber(input.phone_number_id, token).catch(() => ({}) as { display_phone_number?: string; verified_name?: string });

  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const waba = await client.query<{ id: string; tenant_id: string }>(
      `INSERT INTO waba_accounts (tenant_id, waba_id, business_token_enc) VALUES ($1, $2, $3)
       ON CONFLICT (waba_id) DO UPDATE SET business_token_enc = EXCLUDED.business_token_enc
       RETURNING id, tenant_id`,
      [tenantId, input.waba_id, encrypt(token, config.ENCRYPTION_KEY)],
    );
    if (waba.rows[0]!.tenant_id !== tenantId) throw new Error('This WhatsApp account is already connected to another client.');
    const hasDefault = await client.query('SELECT 1 FROM phone_numbers WHERE tenant_id = $1 AND is_default', [tenantId]);
    await client.query(
      `INSERT INTO phone_numbers (tenant_id, waba_account_id, phone_number_id, display_phone, verified_name, is_default, office_id)
       VALUES ($1, $2, $3, $4, $5, $6,
               COALESCE((SELECT id FROM offices WHERE id = $7::uuid AND tenant_id = $1),
                        (SELECT id FROM offices WHERE tenant_id = $1 ORDER BY created_at LIMIT 1)))
       ON CONFLICT (phone_number_id) DO UPDATE SET display_phone = EXCLUDED.display_phone, verified_name = EXCLUDED.verified_name`,
      [tenantId, waba.rows[0]!.id, input.phone_number_id, info.display_phone_number ?? null, info.verified_name ?? null, !hasDefault.rowCount, input.office_id ?? null],
    );
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
  await audit(db, actor, 'whatsapp.connected', tenantId, { waba_id: input.waba_id, phone_number_id: input.phone_number_id });
  return { waba_id: input.waba_id, phone_number_id: input.phone_number_id, display_phone: info.display_phone_number ?? null };
}

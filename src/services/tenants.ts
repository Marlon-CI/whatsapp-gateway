import type { Db } from '../db.js';
import { decrypt } from '../lib/crypto.js';

export type Provider = 'meta' | 'ycloud';

export interface SenderNumber {
  provider: Provider;
  phoneNumberId: string;
  wabaId: string;
  /** Meta business token. Empty for YCloud, which holds the access itself. */
  token: string;
  /** The number in E.164 (+597...). YCloud sends from this. */
  e164: string | null;
}

/** Finds the number a tenant sends from: the one asked for, else its default, else its first. */
export async function resolveSender(db: Db, encryptionKey: string, tenantId: string, phoneNumberId?: string, officeId: string | null = null): Promise<SenderNumber | null> {
  const { rows } = await db.query<{ phone_number_id: string; waba_id: string; business_token_enc: string | null; provider: Provider; e164: string | null }>(
    `SELECT p.phone_number_id, w.waba_id, w.business_token_enc, w.provider, p.e164
       FROM phone_numbers p JOIN waba_accounts w ON w.id = p.waba_account_id
      WHERE p.tenant_id = $1 AND ($2::text IS NULL OR p.phone_number_id = $2) AND ($3::uuid IS NULL OR p.office_id = $3)
      ORDER BY p.is_default DESC, p.created_at ASC LIMIT 1`,
    [tenantId, phoneNumberId ?? null, officeId],
  );
  const r = rows[0];
  if (!r) return null;
  return {
    provider: r.provider,
    phoneNumberId: r.phone_number_id,
    wabaId: r.waba_id,
    token: r.business_token_enc ? decrypt(r.business_token_enc, encryptionKey) : '',
    e164: r.e164,
  };
}

export interface WabaRef {
  provider: Provider;
  wabaId: string;
  token: string;
}

export async function resolveWaba(db: Db, encryptionKey: string, tenantId: string): Promise<WabaRef | null> {
  const { rows } = await db.query<{ waba_id: string; business_token_enc: string | null; provider: Provider }>(
    'SELECT waba_id, business_token_enc, provider FROM waba_accounts WHERE tenant_id = $1 ORDER BY created_at ASC LIMIT 1',
    [tenantId],
  );
  const r = rows[0];
  return r ? { provider: r.provider, wabaId: r.waba_id, token: r.business_token_enc ? decrypt(r.business_token_enc, encryptionKey) : '' } : null;
}

/** The backend a company connects new numbers through: its own setting, else the platform default. */
export async function tenantProvider(db: Db, tenantId: string, fallback: Provider): Promise<Provider> {
  const { rows } = await db.query<{ messaging_provider: Provider | null }>('SELECT messaging_provider FROM tenants WHERE id = $1', [tenantId]);
  return rows[0]?.messaging_provider ?? fallback;
}

/** Routes YCloud webhooks, which name the business number in E.164, to the tenant's phone number id. */
export async function phoneByE164(db: Db, e164: string): Promise<{ tenantId: string; phoneNumberId: string } | null> {
  const { rows } = await db.query<{ tenant_id: string; phone_number_id: string }>('SELECT tenant_id, phone_number_id FROM phone_numbers WHERE e164 = $1', [e164]);
  return rows[0] ? { tenantId: rows[0].tenant_id, phoneNumberId: rows[0].phone_number_id } : null;
}

export async function tenantForPhoneNumber(db: Db, phoneNumberId: string): Promise<string | null> {
  const { rows } = await db.query<{ tenant_id: string }>('SELECT tenant_id FROM phone_numbers WHERE phone_number_id = $1', [phoneNumberId]);
  return rows[0]?.tenant_id ?? null;
}

export async function tenantForWaba(db: Db, wabaId: string): Promise<string | null> {
  const { rows } = await db.query<{ tenant_id: string }>('SELECT tenant_id FROM waba_accounts WHERE waba_id = $1', [wabaId]);
  return rows[0]?.tenant_id ?? null;
}

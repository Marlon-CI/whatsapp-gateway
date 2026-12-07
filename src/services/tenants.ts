import type { Db } from '../db.js';
import { decrypt } from '../lib/crypto.js';

export interface SenderNumber {
  phoneNumberId: string;
  wabaId: string;
  token: string;
}

/** Finds the number a tenant sends from: the one asked for, else its default, else its first. */
export async function resolveSender(db: Db, encryptionKey: string, tenantId: string, phoneNumberId?: string): Promise<SenderNumber | null> {
  const { rows } = await db.query<{ phone_number_id: string; waba_id: string; business_token_enc: string }>(
    `SELECT p.phone_number_id, w.waba_id, w.business_token_enc
       FROM phone_numbers p JOIN waba_accounts w ON w.id = p.waba_account_id
      WHERE p.tenant_id = $1 AND ($2::text IS NULL OR p.phone_number_id = $2)
      ORDER BY p.is_default DESC, p.created_at ASC LIMIT 1`,
    [tenantId, phoneNumberId ?? null],
  );
  const r = rows[0];
  if (!r) return null;
  return { phoneNumberId: r.phone_number_id, wabaId: r.waba_id, token: decrypt(r.business_token_enc, encryptionKey) };
}

export async function resolveWaba(db: Db, encryptionKey: string, tenantId: string): Promise<{ wabaId: string; token: string } | null> {
  const { rows } = await db.query<{ waba_id: string; business_token_enc: string }>(
    'SELECT waba_id, business_token_enc FROM waba_accounts WHERE tenant_id = $1 ORDER BY created_at ASC LIMIT 1',
    [tenantId],
  );
  const r = rows[0];
  return r ? { wabaId: r.waba_id, token: decrypt(r.business_token_enc, encryptionKey) } : null;
}

export async function tenantForPhoneNumber(db: Db, phoneNumberId: string): Promise<string | null> {
  const { rows } = await db.query<{ tenant_id: string }>('SELECT tenant_id FROM phone_numbers WHERE phone_number_id = $1', [phoneNumberId]);
  return rows[0]?.tenant_id ?? null;
}

export async function tenantForWaba(db: Db, wabaId: string): Promise<string | null> {
  const { rows } = await db.query<{ tenant_id: string }>('SELECT tenant_id FROM waba_accounts WHERE waba_id = $1', [wabaId]);
  return rows[0]?.tenant_id ?? null;
}

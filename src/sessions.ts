import { randomBytes } from 'node:crypto';
import type { Db } from './db.js';
import { sha256 } from './lib/crypto.js';
import { effectivePermissions, type Permission, type Role } from './permissions.js';

export const SESSION_COOKIE = 'gw_session';

export interface SessionUser {
  id: string;
  tenant_id: string | null;
  email: string;
  name: string;
  role: Role;
  /** NULL: every office of the company. */
  office_id: string | null;
  locale: 'en' | 'nl';
  permissions: Permission[];
}

export async function createSession(db: Db, userId: string, ttlHours: number): Promise<{ token: string; expires: Date }> {
  const token = randomBytes(32).toString('base64url');
  const expires = new Date(Date.now() + ttlHours * 3600_000);
  await db.query('INSERT INTO sessions (id, user_id, expires_at) VALUES ($1, $2, $3)', [sha256(token), userId, expires]);
  await db.query('UPDATE users SET last_login_at = now() WHERE id = $1', [userId]);
  return { token, expires };
}

export async function sessionUser(db: Db, token: string | undefined): Promise<SessionUser | null> {
  if (!token) return null;
  const { rows } = await db.query<Omit<SessionUser, 'permissions'> & { status: string | null; overrides: Record<string, boolean> }>(
    `SELECT u.id, u.tenant_id, u.email, u.name, u.role, u.office_id, u.locale, u.permissions AS overrides, t.status
       FROM sessions s JOIN users u ON u.id = s.user_id LEFT JOIN tenants t ON t.id = u.tenant_id
      WHERE s.id = $1 AND s.expires_at > now() AND u.disabled_at IS NULL`,
    [sha256(token)],
  );
  const r = rows[0];
  if (!r || (r.tenant_id && r.status !== 'active')) return null;
  return {
    id: r.id,
    tenant_id: r.tenant_id,
    email: r.email,
    name: r.name,
    role: r.role,
    office_id: r.office_id,
    locale: r.locale,
    permissions: effectivePermissions(r.role, r.overrides),
  };
}

export async function destroySession(db: Db, token: string | undefined): Promise<void> {
  if (token) await db.query('DELETE FROM sessions WHERE id = $1', [sha256(token)]);
}

export async function destroyUserSessions(db: Db, userId: string): Promise<void> {
  await db.query('DELETE FROM sessions WHERE user_id = $1', [userId]);
}

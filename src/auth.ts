import type { FastifyReply, FastifyRequest } from 'fastify';
import { timingSafeEqual } from 'node:crypto';
import type { Db } from './db.js';
import { sha256 } from './lib/crypto.js';
import { IT_OPEN_SCOPES, PERMISSIONS, SCOPE_PERMISSION, scopesFor } from './permissions.js';
import { SESSION_COOKIE, sessionUser, type SessionUser } from './sessions.js';

declare module 'fastify' {
  interface FastifyRequest {
    tenantId?: string;
    scopes?: string[];
    user?: SessionUser;
  }
}


const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function bearer(req: FastifyRequest): string | null {
  const h = req.headers.authorization;
  return h?.startsWith('Bearer ') ? h.slice(7).trim() : null;
}

/**
 * Browsers attach cookies to cross-site requests, so changes made with a session must also carry
 * a custom header, which another site cannot add without a CORS preflight that the gateway never allows.
 */
function csrfOk(req: FastifyRequest): boolean {
  return ['GET', 'HEAD', 'OPTIONS'].includes(req.method) || req.headers['x-requested-with'] === 'gateway';
}

/** Authenticates a client by API key, or a signed-in client user, and checks the scope. */
export function requireTenant(db: Db, scope: string) {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    const key = bearer(req) ?? (req.headers['x-api-key'] as string | undefined) ?? null;
    if (key) {
      const { rows } = await db.query<{ id: string; tenant_id: string; scopes: string[]; status: string }>(
        `SELECT k.id, k.tenant_id, k.scopes, t.status FROM api_keys k JOIN tenants t ON t.id = k.tenant_id
          WHERE k.key_hash = $1 AND k.revoked_at IS NULL`,
        [sha256(key)],
      );
      const row = rows[0];
      if (!row) return reply.code(401).send({ error: 'invalid_api_key' });
      if (row.status !== 'active') return reply.code(403).send({ error: 'tenant_suspended' });
      if (!row.scopes.includes(scope)) return reply.code(403).send({ error: 'missing_scope', scope });
      req.tenantId = row.tenant_id;
      req.scopes = row.scopes;
      void db.query('UPDATE api_keys SET last_used_at = now() WHERE id = $1', [row.id]);
      return;
    }
    let user = await sessionUser(db, req.cookies?.[SESSION_COOKIE]);
    if (!user) return reply.code(401).send({ error: 'unauthorized' });
    if (!csrfOk(req)) return reply.code(403).send({ error: 'csrf_check_failed' });
    if (user.role === 'operator') {
      // The Lucelence admin can open any company's dashboard and do everything a group admin can.
      const tenant = req.headers['x-tenant-id'];
      if (typeof tenant !== 'string' || !UUID.test(tenant)) return reply.code(401).send({ error: 'unauthorized' });
      const { rowCount } = await db.query('SELECT 1 FROM tenants WHERE id = $1', [tenant]);
      if (!rowCount) return reply.code(404).send({ error: 'tenant_not_found' });
      user = { ...user, tenant_id: tenant, office_id: null, permissions: [...PERMISSIONS] };
    }
    if (!user.tenant_id) return reply.code(401).send({ error: 'unauthorized' });
    const needed = SCOPE_PERMISSION[scope];
    if (needed === undefined || (needed !== null && !user.permissions.includes(needed)) || (needed === null && user.role === 'company_it' && !IT_OPEN_SCOPES.has(scope))) {
      return reply.code(403).send({ error: 'missing_permission', permission: needed ?? scope });
    }
    const scopes = scopesFor(user.permissions);
    req.user = user;
    req.tenantId = user.tenant_id;
    req.scopes = scopes;
  };
}

/** Kept so API-first routes read naturally; sessions are accepted too. */
export const requireApiKey = requireTenant;

/** Operator-only routes: the ADMIN_TOKEN, or a signed-in operator. */
export function requireAdmin(adminToken: string, db: Db) {
  const expected = Buffer.from(adminToken);
  return async (req: FastifyRequest, reply: FastifyReply) => {
    const token = bearer(req);
    if (token) {
      const given = Buffer.from(token);
      if (given.length === expected.length && timingSafeEqual(given, expected)) return;
      return reply.code(401).send({ error: 'unauthorized' });
    }
    const user = await sessionUser(db, req.cookies?.[SESSION_COOKIE]);
    if (!user || user.role !== 'operator') return reply.code(401).send({ error: 'unauthorized' });
    if (!csrfOk(req)) return reply.code(403).send({ error: 'csrf_check_failed' });
    req.user = user;
  };
}

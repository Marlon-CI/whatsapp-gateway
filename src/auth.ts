import type { FastifyReply, FastifyRequest } from 'fastify';
import { timingSafeEqual } from 'node:crypto';
import type { Db } from './db.js';
import { sha256 } from './lib/crypto.js';

declare module 'fastify' {
  interface FastifyRequest {
    tenantId?: string;
    scopes?: string[];
  }
}

function bearer(req: FastifyRequest): string | null {
  const h = req.headers.authorization;
  return h?.startsWith('Bearer ') ? h.slice(7).trim() : null;
}

/** Authenticates a client by API key and checks that the key carries the scope. */
export function requireApiKey(db: Db, scope: string) {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    const key = bearer(req) ?? (req.headers['x-api-key'] as string | undefined) ?? null;
    if (!key) return reply.code(401).send({ error: 'missing_api_key' });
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
  };
}

/** Protects operator-only routes with the ADMIN_TOKEN. */
export function requireAdmin(adminToken: string) {
  const expected = Buffer.from(adminToken);
  return async (req: FastifyRequest, reply: FastifyReply) => {
    const given = Buffer.from(bearer(req) ?? '');
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
      return reply.code(401).send({ error: 'unauthorized' });
    }
  };
}

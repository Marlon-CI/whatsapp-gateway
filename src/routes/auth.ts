import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { audit } from '../db.js';
import { hashPassword, MIN_PASSWORD_LENGTH, verifyPassword } from '../lib/password.js';
import { createSession, destroySession, destroyUserSessions, SESSION_COOKIE, sessionUser } from '../sessions.js';

// Used when the email is unknown, so a failed login takes as long either way.
const DUMMY_HASH = 'scrypt$16384$8$1$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';

export async function authRoutes(app: FastifyInstance, ctx: AppContext) {
  const secure = ctx.config.NODE_ENV === 'production';
  const setCookie = (reply: FastifyReply, token: string, expires: Date) =>
    reply.setCookie(SESSION_COOKIE, token, { httpOnly: true, sameSite: 'lax', secure, path: '/', expires });

  app.post('/auth/login', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req, reply) => {
    const parsed = z.object({ email: z.string().email(), password: z.string().min(1) }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request' });
    const email = parsed.data.email.toLowerCase();
    const { rows } = await ctx.db.query<{ id: string; password_hash: string; tenant_id: string | null; status: string | null }>(
      `SELECT u.id, u.password_hash, u.tenant_id, t.status FROM users u LEFT JOIN tenants t ON t.id = u.tenant_id
        WHERE u.email = $1 AND u.disabled_at IS NULL`,
      [email],
    );
    const user = rows[0];
    const ok = await verifyPassword(parsed.data.password, user?.password_hash ?? DUMMY_HASH);
    if (!user || !ok) return reply.code(401).send({ error: 'invalid_credentials' });
    if (user.tenant_id && user.status !== 'active') return reply.code(403).send({ error: 'account_suspended' });
    const session = await createSession(ctx.db, user.id, ctx.config.SESSION_TTL_HOURS);
    setCookie(reply, session.token, session.expires);
    await audit(ctx.db, `user:${user.id}`, 'user.login', user.tenant_id, null);
    return { ok: true };
  });

  app.post('/auth/logout', async (req, reply) => {
    await destroySession(ctx.db, req.cookies[SESSION_COOKIE]);
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  });

  app.get('/auth/me', async (req, reply) => {
    const user = await sessionUser(ctx.db, req.cookies[SESSION_COOKIE]);
    if (!user) return reply.code(401).send({ error: 'unauthorized', brand: ctx.config.BRAND_NAME });
    const tenant = user.tenant_id
      ? (
          await ctx.db.query<{ id: string; name: string; messaging_provider: string }>(
            'SELECT id, name, COALESCE(messaging_provider, $2) AS messaging_provider FROM tenants WHERE id = $1',
            [user.tenant_id, ctx.config.MESSAGING_PROVIDER],
          )
        ).rows[0]
      : null;
    const office = user.office_id
      ? (await ctx.db.query<{ id: string; name: string; country_code: string }>('SELECT id, name, country_code FROM offices WHERE id = $1', [user.office_id])).rows[0]
      : null;
    return { user, tenant, office, brand: ctx.config.BRAND_NAME };
  });

  /** The signed-in user's own settings: dashboard language. */
  app.patch('/auth/preferences', async (req, reply) => {
    if (req.headers['x-requested-with'] !== 'gateway') return reply.code(403).send({ error: 'csrf_check_failed' });
    const user = await sessionUser(ctx.db, req.cookies[SESSION_COOKIE]);
    if (!user) return reply.code(401).send({ error: 'unauthorized' });
    const parsed = z.object({ locale: z.enum(['en', 'nl']) }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request' });
    await ctx.db.query('UPDATE users SET locale = $2 WHERE id = $1', [user.id, parsed.data.locale]);
    return { ok: true };
  });

  app.post('/auth/password', async (req, reply) => {
    if (req.headers['x-requested-with'] !== 'gateway') return reply.code(403).send({ error: 'csrf_check_failed' });
    const user = await sessionUser(ctx.db, req.cookies[SESSION_COOKIE]);
    if (!user) return reply.code(401).send({ error: 'unauthorized' });
    const parsed = z.object({ current: z.string(), next: z.string().min(MIN_PASSWORD_LENGTH) }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request', message: `New password needs at least ${MIN_PASSWORD_LENGTH} characters` });
    const { rows } = await ctx.db.query<{ password_hash: string }>('SELECT password_hash FROM users WHERE id = $1', [user.id]);
    if (!(await verifyPassword(parsed.data.current, rows[0]!.password_hash))) return reply.code(400).send({ error: 'wrong_password', message: 'Current password is wrong' });
    await ctx.db.query('UPDATE users SET password_hash = $2 WHERE id = $1', [user.id, await hashPassword(parsed.data.next)]);
    // Sign out other sessions, then start a fresh one here.
    await destroyUserSessions(ctx.db, user.id);
    const session = await createSession(ctx.db, user.id, ctx.config.SESSION_TTL_HOURS);
    setCookie(reply, session.token, session.expires);
    await audit(ctx.db, `user:${user.id}`, 'user.password_changed', user.tenant_id, null);
    return { ok: true };
  });
}

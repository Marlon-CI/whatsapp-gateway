import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { requireTenant } from '../auth.js';

const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** Period and office filter. Defaults: the last 30 days; an office user always sees their own office. */
function filters(req: FastifyRequest<{ Querystring: Record<string, string | undefined> }>) {
  const q = req.query;
  const to = day.safeParse(q.to).success ? q.to! : new Date().toISOString().slice(0, 10);
  const from = day.safeParse(q.from).success ? q.from! : new Date(Date.parse(to) - 29 * 86400_000).toISOString().slice(0, 10);
  const office = req.user?.office_id ?? (uuid.safeParse(q.office_id).success ? q.office_id! : null);
  return { from, to, office };
}

const OFFICE = `($4::uuid IS NULL OR pn.office_id = $4)`;

/** Reports: messages per day, by source, office and department; inbox response times; chatbots. */
export async function reportRoutes(app: FastifyInstance, ctx: AppContext) {
  const db = ctx.db;

  async function messagesPerDay(tenantId: string, f: ReturnType<typeof filters>) {
    const { rows } = await db.query(
      `SELECT to_char(d, 'YYYY-MM-DD') AS day,
              count(m.id) FILTER (WHERE m.direction = 'outbound' AND m.status IN ('accepted', 'sent', 'delivered', 'read'))::int AS sent,
              count(m.id) FILTER (WHERE m.direction = 'outbound' AND m.status IN ('delivered', 'read'))::int AS delivered,
              count(m.id) FILTER (WHERE m.direction = 'outbound' AND m.status = 'read')::int AS read,
              count(m.id) FILTER (WHERE m.direction = 'outbound' AND m.status = 'failed')::int AS failed,
              count(m.id) FILTER (WHERE m.direction = 'inbound')::int AS received
         FROM generate_series($2::date, $3::date, interval '1 day') d
         LEFT JOIN (messages m JOIN phone_numbers pn ON pn.phone_number_id = m.phone_number_id AND ${OFFICE})
           ON m.tenant_id = $1 AND m.created_at >= d AND m.created_at < d + interval '1 day'
        GROUP BY d ORDER BY d`,
      [tenantId, f.from, f.to, f.office],
    );
    return rows as { day: string; sent: number; delivered: number; read: number; failed: number; received: number }[];
  }

  app.get<{ Querystring: Record<string, string | undefined> }>('/v1/reports', { preHandler: requireTenant(db, 'reports:read') }, async (req) => {
    const f = filters(req);
    const args = [req.tenantId, f.from, f.to, f.office];
    const range = `m.tenant_id = $1 AND m.created_at >= $2::date AND m.created_at < $3::date + interval '1 day'`;
    const [days, sources, offices, departments, inbox, bots, categories] = await Promise.all([
      messagesPerDay(req.tenantId!, f),
      db.query(
        `SELECT m.source, count(*)::int AS n FROM messages m JOIN phone_numbers pn ON pn.phone_number_id = m.phone_number_id AND ${OFFICE}
          WHERE ${range} AND m.direction = 'outbound' AND m.status <> 'failed' GROUP BY m.source ORDER BY n DESC`,
        args,
      ),
      db.query(
        `SELECT o.id, o.name, o.country_code,
                count(m.id) FILTER (WHERE m.direction = 'outbound' AND m.status IN ('accepted', 'sent', 'delivered', 'read'))::int AS sent,
                count(m.id) FILTER (WHERE m.direction = 'inbound')::int AS received
           FROM offices o LEFT JOIN phone_numbers pn ON pn.office_id = o.id
           LEFT JOIN messages m ON m.phone_number_id = pn.phone_number_id AND ${range}
          WHERE o.tenant_id = $1 AND ($4::uuid IS NULL OR o.id = $4) GROUP BY o.id ORDER BY o.created_at`,
        args,
      ),
      // First response: the first reply from a colleague after the customer's first message in the period.
      db.query(
        `WITH conv AS (
           SELECT c.id, c.department_id, c.status,
                  (SELECT min(m.created_at) FROM messages m WHERE m.conversation_id = c.id AND m.direction = 'inbound' AND ${range}) AS first_in
             FROM conversations c JOIN phone_numbers pn ON pn.phone_number_id = c.phone_number_id AND ${OFFICE}
            WHERE c.tenant_id = $1
         ), timed AS (
           SELECT conv.*, (SELECT min(m.created_at) FROM messages m WHERE m.conversation_id = conv.id AND m.direction = 'outbound'
                                AND m.source IN ('inbox', 'app') AND m.created_at >= conv.first_in) AS first_reply
             FROM conv WHERE first_in IS NOT NULL
         )
         SELECT d.id, COALESCE(d.name, 'No department') AS name, count(t.id)::int AS conversations,
                count(t.first_reply)::int AS answered,
                round(percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM t.first_reply - t.first_in) / 60)
                      FILTER (WHERE t.first_reply IS NOT NULL)::numeric, 1)::float AS median_first_reply_min
           FROM timed t LEFT JOIN departments d ON d.id = t.department_id
          GROUP BY d.id, d.name ORDER BY conversations DESC`,
        args,
      ),
      db.query(
        `SELECT count(DISTINCT m.conversation_id)::int AS conversations,
                count(*) FILTER (WHERE m.direction = 'inbound')::int AS customer_messages,
                count(*) FILTER (WHERE m.source = 'inbox')::int AS team_replies,
                count(*) FILTER (WHERE m.source = 'app')::int AS app_replies
           FROM messages m JOIN phone_numbers pn ON pn.phone_number_id = m.phone_number_id AND ${OFFICE}
          WHERE ${range} AND m.conversation_id IS NOT NULL`,
        args,
      ),
      db.query(
        `SELECT b.id, b.name, count(s.id)::int AS chats, count(s.id) FILTER (WHERE s.status = 'done')::int AS solved,
                count(s.id) FILTER (WHERE s.status = 'handover')::int AS handed_over
           FROM chatbots b LEFT JOIN bot_sessions s ON s.chatbot_id = b.id AND s.started_at >= $2::date AND s.started_at < $3::date + interval '1 day'
          WHERE b.tenant_id = $1 AND ($4::uuid IS NULL OR b.office_id = $4 OR b.office_id IS NULL) GROUP BY b.id ORDER BY chats DESC`,
        args,
      ),
      db.query(
        `SELECT COALESCE(m.pricing_category, 'unknown') AS category, count(*)::int AS n
           FROM messages m JOIN phone_numbers pn ON pn.phone_number_id = m.phone_number_id AND ${OFFICE}
          WHERE ${range} AND m.direction = 'outbound' AND m.status IN ('delivered', 'read') GROUP BY 1 ORDER BY n DESC`,
        args,
      ),
    ]);
    const totals = days.reduce(
      (a, d) => ({ sent: a.sent + d.sent, delivered: a.delivered + d.delivered, read: a.read + d.read, failed: a.failed + d.failed, received: a.received + d.received }),
      { sent: 0, delivered: 0, read: 0, failed: 0, received: 0 },
    );
    return {
      from: f.from, to: f.to, office_id: f.office,
      totals, days, sources: sources.rows, offices: offices.rows, departments: departments.rows, inbox: inbox.rows[0], chatbots: bots.rows,
      meta_categories: categories.rows,
    };
  });

  app.get<{ Querystring: Record<string, string | undefined> }>('/v1/reports/messages.csv', { preHandler: requireTenant(db, 'reports:read') }, async (req, reply) => {
    const f = filters(req);
    const days = await messagesPerDay(req.tenantId!, f);
    const lines = ['date,sent,delivered,read,failed,received', ...days.map((d) => [d.day, d.sent, d.delivered, d.read, d.failed, d.received].join(','))];
    return reply
      .header('content-type', 'text/csv; charset=utf-8')
      .header('content-disposition', `attachment; filename="chatshout-messages-${f.from}-${f.to}.csv"`)
      .send('﻿' + lines.join('\r\n'));
  });
}

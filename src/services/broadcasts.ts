import type { AppContext } from '../context.js';
import { hasCredit } from './billing.js';
import type { Db } from '../db.js';
import { forwardToTenant } from './forward.js';
import { previewOf, touchConversation, upsertContact } from './conversations.js';

/** Country calling codes for the offices ChatShout serves, used to complete local numbers from a spreadsheet. */
export const CALLING_CODE: Record<string, string> = {
  SR: '597', GY: '592', TT: '1868', CW: '5999', AW: '297', BQ: '5997', SX: '1721', BB: '1246', JM: '1876', GF: '594', NL: '31', US: '1',
};

/**
 * Turns what people type in Excel into a WhatsApp number: "+597 812-3456", "00597 8123456" and,
 * for a Suriname office, "8123456" all become "5978123456". Returns null when it can't be a number.
 */
export function normalizePhone(raw: unknown, countryCode = 'SR'): string | null {
  let d = String(raw ?? '').replace(/\.0+$/, '').replace(/[^\d+]/g, '');
  const plus = d.startsWith('+');
  d = d.replace(/\D/g, '');
  if (!d) return null;
  if (d.startsWith('00')) d = d.slice(2);
  else if (!plus) {
    const cc = CALLING_CODE[countryCode] ?? '';
    if (countryCode === 'NL' && d.startsWith('0')) d = '31' + d.slice(1);
    else if (cc && !d.startsWith(cc) && d.length <= 8) d = cc + d.replace(/^0+/, '');
  }
  return d.length >= 8 && d.length <= 15 ? d : null;
}

/** Local "HH:MM" in a time zone. */
export function localTime(at: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(at);
}

/** Quiet hours may wrap midnight (21:00 to 08:00). Equal start and end means no quiet hours. */
export function inQuietHours(at: Date, timeZone: string, start: string, end: string): boolean {
  const s = start.slice(0, 5);
  const e = end.slice(0, 5);
  if (s === e) return false;
  const t = localTime(at, timeZone);
  return s < e ? t >= s && t < e : t >= s || t < e;
}

export interface ImportRow {
  [column: string]: unknown;
}

export interface NewBroadcast {
  tenantId: string;
  officeId: string | null;
  departmentId: string | null;
  countryCode: string;
  name: string;
  phoneNumberId: string;
  template: { name: string; language: string; category?: string | null };
  phoneColumn: string;
  nameColumn?: string | null;
  /** Template variable number -> column. */
  variables: Record<string, string>;
  /** Optional column that says yes/no to marketing messages. */
  optInColumn?: string | null;
  requireOptIn: boolean;
  rows: ImportRow[];
  scheduledAt?: Date | null;
  quietStart?: string;
  quietEnd?: string;
  smsFallback?: boolean;
  smsText?: string | null;
  followup?: { after_hours: number; when: 'not_read' | 'no_reply'; template_name: string; template_language: string } | null;
  createdBy: string | null;
}

const YES = /^(ja|yes|y|j|1|true|waar|x|✓|opt-?in)$/i;
const NO = /^(nee|no|n|0|false|onwaar|opt-?out)$/i;

/**
 * Stores a broadcast and its recipients. Bad numbers are reported, duplicates dropped, and people who
 * opted out (or, for marketing, never opted in) are kept as skipped so the report can show them.
 */
export async function createBroadcast(db: Db, b: NewBroadcast) {
  const vars = Object.entries(b.variables)
    .map(([k, col]) => [Number(k), col] as const)
    .filter(([k]) => Number.isInteger(k) && k > 0)
    .sort((x, y) => x[0] - y[0]);
  const invalid: { row: number; value: string }[] = [];
  const recipients = new Map<string, { name: string | null; params: string[]; optIn: boolean | null }>();
  let duplicates = 0;
  b.rows.forEach((row, i) => {
    const wa = normalizePhone(row[b.phoneColumn], b.countryCode);
    if (!wa) {
      if (String(row[b.phoneColumn] ?? '').trim()) invalid.push({ row: i + 2, value: String(row[b.phoneColumn]).slice(0, 40) });
      return;
    }
    if (recipients.has(wa)) {
      duplicates++;
      return;
    }
    const optRaw = b.optInColumn ? String(row[b.optInColumn] ?? '').trim() : '';
    recipients.set(wa, {
      name: b.nameColumn ? String(row[b.nameColumn] ?? '').trim() || null : null,
      params: vars.map(([, col]) => String(row[col] ?? '').trim()),
      optIn: YES.test(optRaw) ? true : NO.test(optRaw) ? false : null,
    });
  });

  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO broadcasts (tenant_id, office_id, department_id, name, phone_number_id, template_name, template_language, template_category,
                               variables, require_opt_in, scheduled_at, quiet_start, quiet_end, sms_fallback, sms_text, followup, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17) RETURNING id`,
      [
        b.tenantId, b.officeId, b.departmentId, b.name, b.phoneNumberId, b.template.name, b.template.language, b.template.category ?? null,
        Object.fromEntries(vars.map(([k, c]) => [String(k), c])), b.requireOptIn, b.scheduledAt ?? null,
        b.quietStart ?? '21:00', b.quietEnd ?? '08:00', !!b.smsFallback, b.smsText ?? null, b.followup ?? null, b.createdBy,
      ],
    );
    const id = rows[0]!.id;
    const list = [...recipients.entries()];
    for (let i = 0; i < list.length; i += 1000) {
      const chunk = list.slice(i, i + 1000);
      // Spreadsheet consent is recorded on the contact; ChatShout's own opt-out always wins.
      await client.query(
        `INSERT INTO contacts (tenant_id, wa_id, name, opted_in_at)
         SELECT $1, x.wa_id, NULLIF(x.name, ''), CASE WHEN x.opt_in THEN now() END
           FROM unnest($2::text[], $3::text[], $4::boolean[]) AS x(wa_id, name, opt_in)
         ON CONFLICT (tenant_id, wa_id) DO UPDATE SET
           name = COALESCE(contacts.name, EXCLUDED.name),
           opted_in_at = COALESCE(contacts.opted_in_at, EXCLUDED.opted_in_at)`,
        [b.tenantId, chunk.map(([w]) => w), chunk.map(([, r]) => r.name ?? ''), chunk.map(([, r]) => r.optIn === true)],
      );
      await client.query(
        `INSERT INTO broadcast_recipients (broadcast_id, contact_id, wa_id, name, params, status, skip_reason)
         SELECT $1, c.id, x.wa_id, NULLIF(x.name, ''), ARRAY(SELECT json_array_elements_text(x.params::json)),
                CASE WHEN c.opted_out_at IS NOT NULL OR x.opt_in = 'no' THEN 'skipped'
                     WHEN $3 AND c.opted_in_at IS NULL THEN 'skipped' ELSE 'pending' END,
                CASE WHEN c.opted_out_at IS NOT NULL OR x.opt_in = 'no' THEN 'opted_out'
                     WHEN $3 AND c.opted_in_at IS NULL THEN 'no_opt_in' END
           FROM unnest($4::text[], $5::text[], $6::text[], $7::text[]) AS x(wa_id, name, params, opt_in)
           JOIN contacts c ON c.tenant_id = $2 AND c.wa_id = x.wa_id`,
        [
          id, b.tenantId, b.requireOptIn,
          chunk.map(([w]) => w), chunk.map(([, r]) => r.name ?? ''), chunk.map(([, r]) => JSON.stringify(r.params)),
          chunk.map(([, r]) => (r.optIn === true ? 'yes' : r.optIn === false ? 'no' : '')),
        ],
      );
      // A "no" in the sheet is an opt-out for later broadcasts too.
      const noes = chunk.filter(([, r]) => r.optIn === false).map(([w]) => w);
      if (noes.length) await client.query('UPDATE contacts SET opted_out_at = COALESCE(opted_out_at, now()) WHERE tenant_id = $1 AND wa_id = ANY($2)', [b.tenantId, noes]);
    }
    await client.query('COMMIT');
    return { id, recipients: recipients.size, duplicates, invalid };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function broadcastCounts(db: Db, id: string) {
  const { rows } = await db.query<{ status: string; skip_reason: string | null; n: number; replied: number; followups: number; sms: number }>(
    `SELECT status, skip_reason, count(*)::int AS n, count(replied_at)::int AS replied,
            count(followup_message_id)::int AS followups, count(*) FILTER (WHERE sms_status = 'sent')::int AS sms
       FROM broadcast_recipients WHERE broadcast_id = $1 GROUP BY status, skip_reason`,
    [id],
  );
  const c: Record<string, number> = { total: 0, pending: 0, queued: 0, sent: 0, delivered: 0, read: 0, failed: 0, skipped: 0, opted_out: 0, no_opt_in: 0, replied: 0, followups: 0, sms: 0 };
  for (const r of rows) {
    c.total! += r.n;
    const key = r.status === 'accepted' ? 'queued' : r.status;
    c[key] = (c[key] ?? 0) + r.n;
    if (r.skip_reason) c[r.skip_reason] = (c[r.skip_reason] ?? 0) + r.n;
    c.replied! += r.replied;
    c.followups! += r.followups;
    c.sms! += r.sms;
  }
  return c;
}

const RANK: Record<string, number> = { pending: 0, queued: 1, accepted: 2, sent: 3, delivered: 4, read: 5, failed: 6 };

/** Keeps a broadcast recipient in step with its message's delivery status. */
export async function syncRecipient(db: Db, messageId: string, status: string): Promise<void> {
  if (!(status in RANK)) return;
  await db.query(
    `UPDATE broadcast_recipients SET status = $2, updated_at = now()
      WHERE message_id = $1 AND status <> 'skipped'
        AND (CASE status WHEN 'pending' THEN 0 WHEN 'queued' THEN 1 WHEN 'accepted' THEN 2 WHEN 'sent' THEN 3
                         WHEN 'delivered' THEN 4 WHEN 'read' THEN 5 ELSE 6 END) < $3`,
    [messageId, status, RANK[status]],
  );
}

/** A customer who answers within a week counts as a reply to the broadcast (stops a "no reply" follow-up). */
export async function noteReply(db: Db, tenantId: string, waId: string): Promise<void> {
  await db.query(
    `UPDATE broadcast_recipients r SET replied_at = now()
       FROM broadcasts b
      WHERE b.id = r.broadcast_id AND b.tenant_id = $1 AND r.wa_id = $2 AND r.replied_at IS NULL
        AND r.status IN ('sent', 'delivered', 'read') AND r.updated_at > now() - interval '7 days'`,
    [tenantId, waId],
  );
}

const STOP = /^\s*(stop|stoppen|afmelden|uitschrijven|unsubscribe|opt ?out)\s*[.!]?\s*$/i;
const START = /^\s*(start|aanmelden|subscribe|opt ?in)\s*[.!]?\s*$/i;

/** STOP / AFMELDEN opts a customer out of broadcasts; START opts them back in. Returns what changed. */
export async function handleConsentKeyword(db: Db, tenantId: string, waId: string, text: string): Promise<'opted_out' | 'opted_in' | null> {
  if (STOP.test(text)) {
    await db.query('UPDATE contacts SET opted_out_at = now() WHERE tenant_id = $1 AND wa_id = $2', [tenantId, waId]);
    return 'opted_out';
  }
  if (START.test(text)) {
    await db.query('UPDATE contacts SET opted_out_at = NULL, opted_in_at = now() WHERE tenant_id = $1 AND wa_id = $2', [tenantId, waId]);
    return 'opted_in';
  }
  return null;
}

function templatePayload(to: string, name: string, language: string, params: string[]) {
  return {
    to,
    type: 'template',
    template: {
      name,
      language: { code: language },
      components: params.length ? [{ type: 'body', parameters: params.map((text) => ({ type: 'text', text: text || '-' })) }] : [],
    },
  };
}

export function fillText(text: string, params: string[]): string {
  return text.replace(/\{\{(\d+)\}\}/g, (_m, n) => params[Number(n) - 1] ?? '');
}

export interface TickResult {
  queued: number;
  followups: number;
  sms: number;
  finished: string[];
}

/**
 * Runs every half minute: sends the next batch of each due broadcast (outside quiet hours),
 * sends follow-ups that are due, and SMS fallbacks for WhatsApp failures.
 */
export async function broadcastTick(ctx: AppContext, opts: { now?: Date; batch?: number; sendSms?: SmsSender } = {}): Promise<TickResult> {
  const { db } = ctx;
  const now = opts.now ?? new Date();
  const batch = opts.batch ?? 500;
  const result: TickResult = { queued: 0, followups: 0, sms: 0, finished: [] };
  const { rows: due } = await db.query<{
    id: string; tenant_id: string; status: string; phone_number_id: string; template_name: string; template_language: string;
    quiet_start: string; quiet_end: string; timezone: string | null; scheduled_at: Date | null; followup: any; sms_fallback: boolean; sms_text: string | null; department_id: string | null;
  }>(
    `SELECT b.*, o.timezone FROM broadcasts b LEFT JOIN offices o ON o.id = b.office_id
      WHERE b.status IN ('approved', 'sending')
         OR (b.status = 'done' AND (b.followup IS NOT NULL OR b.sms_fallback) AND b.finished_at > $1::timestamptz - interval '14 days')`,
    [now],
  );
  for (const b of due) {
    const quiet = inQuietHours(now, b.timezone ?? 'America/Paramaribo', b.quiet_start, b.quiet_end);

    // 1. The next batch of first messages.
    if ((b.status === 'approved' || b.status === 'sending') && !quiet && (!b.scheduled_at || b.scheduled_at <= now) && !(await hasCredit(db, b.tenant_id))) {
      // A prepaid company ran out: stop here; a colleague resumes it after a new bundle.
      await db.query("UPDATE broadcasts SET status = 'paused' WHERE id = $1 AND status IN ('approved', 'sending')", [b.id]);
      continue;
    }
    if ((b.status === 'approved' || b.status === 'sending') && !quiet && (!b.scheduled_at || b.scheduled_at <= now)) {
      if (b.status === 'approved') await db.query("UPDATE broadcasts SET status = 'sending', started_at = COALESCE(started_at, now()) WHERE id = $1", [b.id]);
      const client = await db.connect();
      try {
        await client.query('BEGIN');
        const { rows: recips } = await client.query<{ id: string; wa_id: string; name: string | null; params: string[] }>(
          `SELECT id, wa_id, name, params FROM broadcast_recipients WHERE broadcast_id = $1 AND status = 'pending'
            ORDER BY id LIMIT $2 FOR UPDATE SKIP LOCKED`,
          [b.id, batch],
        );
        const jobs: string[] = [];
        for (const r of recips) {
          const payload = templatePayload(r.wa_id, b.template_name, b.template_language, r.params);
          const conversationId = await touchConversation(client as unknown as Db, {
            tenantId: b.tenant_id, phoneNumberId: b.phone_number_id, waId: r.wa_id, name: r.name, direction: 'outbound', preview: previewOf('template', payload),
          });
          const m = await client.query<{ id: string }>(
            `INSERT INTO messages (tenant_id, phone_number_id, direction, contact_wa_id, type, payload, status, conversation_id, source, client_reference)
             VALUES ($1, $2, 'outbound', $3, 'template', $4, 'queued', $5, 'broadcast', $6) RETURNING id`,
            [b.tenant_id, b.phone_number_id, r.wa_id, payload, conversationId, `broadcast:${b.id}`],
          );
          if (b.department_id) await client.query('UPDATE conversations SET department_id = COALESCE(department_id, $2) WHERE id = $1', [conversationId, b.department_id]);
          await client.query("UPDATE broadcast_recipients SET status = 'queued', message_id = $2, updated_at = now() WHERE id = $1", [r.id, m.rows[0]!.id]);
          jobs.push(m.rows[0]!.id);
        }
        if (!recips.length) {
          await client.query("UPDATE broadcasts SET status = 'done', finished_at = now() WHERE id = $1 AND status = 'sending'", [b.id]);
          result.finished.push(b.id);
        }
        await client.query('COMMIT');
        for (const id of jobs) await ctx.queues.send.add('send', { messageId: id }, { jobId: id });
        result.queued += jobs.length;
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    }

    // 2. Follow-ups for people who did not read or did not answer.
    const f = b.followup as NewBroadcast['followup'];
    if (f && !quiet) {
      const { rows: late } = await db.query<{ id: string; wa_id: string; params: string[] }>(
        `SELECT r.id, r.wa_id, r.params FROM broadcast_recipients r
           JOIN messages m ON m.id = r.message_id
           JOIN contacts c ON c.id = r.contact_id
          WHERE r.broadcast_id = $1 AND r.followup_message_id IS NULL AND c.opted_out_at IS NULL
            AND r.status IN ('sent', 'delivered', 'read') AND m.created_at < $2::timestamptz - make_interval(hours => $3)
            AND (CASE WHEN $4 = 'not_read' THEN r.status <> 'read' ELSE r.replied_at IS NULL END)
          LIMIT $5`,
        [b.id, now, f.after_hours, f.when, batch],
      );
      for (const r of late) {
        const payload = templatePayload(r.wa_id, f.template_name, f.template_language, r.params);
        const conversationId = await touchConversation(db, { tenantId: b.tenant_id, phoneNumberId: b.phone_number_id, waId: r.wa_id, direction: 'outbound', preview: previewOf('template', payload) });
        const m = await db.query<{ id: string }>(
          `INSERT INTO messages (tenant_id, phone_number_id, direction, contact_wa_id, type, payload, status, conversation_id, source, client_reference)
           VALUES ($1, $2, 'outbound', $3, 'template', $4, 'queued', $5, 'broadcast', $6) RETURNING id`,
          [b.tenant_id, b.phone_number_id, r.wa_id, payload, conversationId, `followup:${b.id}`],
        );
        await db.query('UPDATE broadcast_recipients SET followup_message_id = $2 WHERE id = $1', [r.id, m.rows[0]!.id]);
        await ctx.queues.send.add('send', { messageId: m.rows[0]!.id }, { jobId: m.rows[0]!.id });
        result.followups++;
      }
    }

    // 3. SMS for numbers WhatsApp could not reach.
    if (b.sms_fallback && b.sms_text && opts.sendSms && !quiet) {
      const { rows: failed } = await db.query<{ id: string; wa_id: string; params: string[] }>(
        "SELECT id, wa_id, params FROM broadcast_recipients WHERE broadcast_id = $1 AND status = 'failed' AND sms_status IS NULL LIMIT $2",
        [b.id, batch],
      );
      for (const r of failed) {
        await db.query("UPDATE broadcast_recipients SET sms_status = 'queued' WHERE id = $1", [r.id]);
        const ok = await opts.sendSms({ tenantId: b.tenant_id, to: r.wa_id, text: fillText(b.sms_text, r.params) }).catch(() => false);
        await db.query('UPDATE broadcast_recipients SET sms_status = $2 WHERE id = $1', [r.id, ok ? 'sent' : 'failed']);
        if (ok) result.sms++;
      }
    }
  }
  for (const id of result.finished) {
    const t = due.find((x) => x.id === id)!;
    await forwardToTenant(db, ctx.queues, t.tenant_id, 'broadcast.finished', { id, counts: await broadcastCounts(db, id) });
  }
  return result;
}

export type SmsSender = (msg: { tenantId: string; to: string; text: string }) => Promise<boolean>;

/**
 * SMS fallback through SMSShout. The endpoint and token come from the environment; the request body
 * is { to, text, sender } as JSON. Adjust here once SMSShout's API details are confirmed.
 */
export function smsShoutSender(config: { SMS_FALLBACK_URL: string; SMS_FALLBACK_TOKEN: string; SMS_FALLBACK_SENDER: string }): SmsSender | undefined {
  if (!config.SMS_FALLBACK_URL) return undefined;
  return async ({ to, text }) => {
    const res = await fetch(config.SMS_FALLBACK_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${config.SMS_FALLBACK_TOKEN}` },
      body: JSON.stringify({ to: `+${to}`, text, sender: config.SMS_FALLBACK_SENDER }),
      signal: AbortSignal.timeout(10_000),
    });
    return res.ok;
  };
}

export { upsertContact };

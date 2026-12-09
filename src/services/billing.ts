import type { Db } from '../db.js';

/** Plans, limits, prepaid credit and invoices. Amounts in US dollar cents. */

export interface Plan {
  id: string;
  code: string;
  name: string;
  monthly_fee_cents: number;
  included_messages: number;
  overage_cents: string; // numeric from Postgres
  max_chatbots: number | null;
  /** The chatbot limit counts per office (country), and every bot belongs to one office. */
  chatbots_per_office?: boolean;
  addon_chatbots: number;
  chatbot_addon_cents: number;
  multi_country: boolean;
  included_offices: number;
  extra_office_cents: number;
  included_numbers: number;
  extra_number_cents: number;
  ai_answer_cents: string; // each AI reply above the included ones
  ai_addon_cents: number;
  ai_included_answers: number;
  ai_own_addon_cents: number;
  ai_own_answer_cents: string;
  ai_monthly_limit: number | null;
}

export interface BillingTenant {
  id: string;
  name: string;
  status: string;
  currency: string;
  billing_mode: 'postpaid' | 'prepaid';
  chatbot_addon: boolean;
  ai_agent: boolean;
  prepaid_balance: number;
  billing_email: string | null;
  billing_address: string | null;
  /** The company connected its own Claude key. */
  ai_own_key: boolean;
  ai_custom_addon_cents: number | null;
  ai_custom_included: number | null;
  ai_custom_answer_cents: string | null;
  ai_custom_own_addon_cents: number | null;
  ai_custom_own_answer_cents: string | null;
  ai_custom_limit: number | null;
  plan: Plan | null;
}

/** The AI prices that count for one company: its special prices, or else its plan's. */
export interface AiPrices {
  addon_cents: number;
  included: number;
  answer_cents: number;
  own_addon_cents: number;
  own_answer_cents: number;
  limit: number | null;
}

export function aiPrices(t: BillingTenant): AiPrices {
  const p = t.plan;
  const pick = <T,>(custom: T | null, plan: T | undefined, dflt: T): T => (custom !== null && custom !== undefined ? custom : plan ?? dflt);
  return {
    addon_cents: pick(t.ai_custom_addon_cents, p?.ai_addon_cents, 0),
    included: pick(t.ai_custom_included, p?.ai_included_answers, 0),
    answer_cents: Number(pick(t.ai_custom_answer_cents, p?.ai_answer_cents, '0')),
    own_addon_cents: pick(t.ai_custom_own_addon_cents, p?.ai_own_addon_cents, 0),
    own_answer_cents: Number(pick(t.ai_custom_own_answer_cents, p?.ai_own_answer_cents, '0')),
    limit: t.ai_custom_limit ?? p?.ai_monthly_limit ?? null,
  };
}

export const AI_METRICS = ['ai_answers', 'ai_answers_own', 'ai_handovers', 'ai_limit_hit', 'ai_cost_microusd'] as const;

/** A company's AI use in one month (month: first day, YYYY-MM-01). */
export async function aiUsage(db: Db, tenantId: string, month: string) {
  const { rows } = await db.query<{ metric: string; count: string }>(
    'SELECT metric, count FROM usage_counters WHERE tenant_id = $1 AND month = $2 AND metric = ANY($3)',
    [tenantId, month, AI_METRICS],
  );
  const m = Object.fromEntries(rows.map((r) => [r.metric, Number(r.count)])) as Record<string, number>;
  const answers = m.ai_answers ?? 0;
  const own = m.ai_answers_own ?? 0;
  const handovers = m.ai_handovers ?? 0;
  return { answers, own_answers: own, handovers, calls: answers + own + handovers, limit_hit: m.ai_limit_hit ?? 0, cost_microusd: m.ai_cost_microusd ?? 0 };
}

export interface InvoiceLine {
  description: string;
  quantity: number;
  unit_cents: number;
  amount_cents: number;
}

export interface InvoiceDraft {
  office_id: string | null;
  office_name: string | null;
  lines: InvoiceLine[];
  total_cents: number;
}

export async function billingTenant(db: Db, tenantId: string): Promise<BillingTenant | null> {
  const { rows } = await db.query(
    `SELECT t.id, t.name, t.status, t.currency, t.billing_mode, t.chatbot_addon, t.ai_agent, t.prepaid_balance,
            t.billing_email, t.billing_address, (k.tenant_id IS NOT NULL) AS ai_own_key,
            t.ai_custom_addon_cents, t.ai_custom_included, t.ai_custom_answer_cents, t.ai_custom_own_addon_cents,
            t.ai_custom_own_answer_cents, t.ai_custom_limit, to_jsonb(p) AS plan
       FROM tenants t LEFT JOIN plans p ON p.id = t.plan_id LEFT JOIN tenant_ai_keys k ON k.tenant_id = t.id WHERE t.id = $1`,
    [tenantId],
  );
  return (rows[0] as BillingTenant | undefined) ?? null;
}

/** Bots that may be switched on. null: no limit. */
export function chatbotLimit(t: BillingTenant): number | null {
  if (!t.plan) return null;
  const base = t.plan.max_chatbots;
  if (base === null) return null;
  return base + (t.chatbot_addon ? t.plan.addon_chatbots : 0);
}

/**
 * Prepaid companies first use their plan's included messages for the month, then their bundle.
 * Returns how many included messages are left this month (counting messages Meta accepted).
 */
async function prepaidState(db: Db, tenantId: string) {
  const { rows } = await db.query<{ billing_mode: string; prepaid_balance: number; included: number | null; used: number }>(
    `SELECT t.billing_mode, t.prepaid_balance, p.included_messages AS included,
            (SELECT count(*) FROM messages m WHERE m.tenant_id = t.id AND m.direction = 'outbound'
                AND m.status IN ('accepted', 'sent', 'delivered', 'read') AND m.created_at >= date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')::int AS used
       FROM tenants t LEFT JOIN plans p ON p.id = t.plan_id WHERE t.id = $1`,
    [tenantId],
  );
  const t = rows[0];
  if (!t) return null;
  return { prepaid: t.billing_mode === 'prepaid', balance: t.prepaid_balance, used: t.used, includedLeft: Math.max(0, (t.included ?? 0) - t.used), included: t.included ?? 0 };
}

/** May the company send n more messages now? Only prepaid companies can run out. */
export async function hasCredit(db: Db, tenantId: string, n = 1): Promise<boolean> {
  const t = await prepaidState(db, tenantId);
  return !t || !t.prepaid || t.includedLeft + t.balance >= n;
}

/** After Meta accepted a message: a prepaid company pays from its bundle once the included messages are used. */
export async function chargeMessage(db: Db, tenantId: string): Promise<void> {
  const t = await prepaidState(db, tenantId);
  // `used` already counts the message that was just accepted.
  if (!t?.prepaid || t.used <= t.included) return;
  await db.query('UPDATE tenants SET prepaid_balance = prepaid_balance - 1 WHERE id = $1', [tenantId]);
}

/** Included messages left this month for a prepaid company (for the Billing page). */
export async function includedLeft(db: Db, tenantId: string): Promise<number> {
  return (await prepaidState(db, tenantId))?.includedLeft ?? 0;
}

export const monthRange = (month: string) => {
  // month: "2026-11"
  const [y, m] = month.split('-').map(Number) as [number, number];
  const start = new Date(Date.UTC(y, m - 1, 1));
  const end = new Date(Date.UTC(y, m, 1));
  return { start, end, startDate: start.toISOString().slice(0, 10), endDate: new Date(end.getTime() - 86400_000).toISOString().slice(0, 10) };
};

const SENT = "status IN ('accepted', 'sent', 'delivered', 'read')";
const line = (description: string, quantity: number, unit: number): InvoiceLine => ({
  description, quantity, unit_cents: Math.round(unit * 10000) / 10000, amount_cents: Math.round(quantity * unit),
});
const fmtMonth = (month: string) => new Date(`${month}-01T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });

/**
 * What a company owes for one month, as one invoice for the group and one for each office that
 * pays its own. Included messages are shared by the group offices; an office with its own invoice
 * pays the extra-office fee and every message it sent at the plan's per-message rate. Prepaid
 * companies already paid for their messages through bundles.
 */
export async function buildMonthlyInvoices(db: Db, tenantId: string, month: string, metaMarkupPct = 0): Promise<InvoiceDraft[]> {
  const t = await billingTenant(db, tenantId);
  if (!t?.plan) return [];
  const p = t.plan;
  const { start, end } = monthRange(month);
  const offices = (
    await db.query<{ id: string; name: string; billing: 'group' | 'own'; sent: number }>(
      `SELECT o.id, o.name, o.billing,
              (SELECT count(*) FROM messages m JOIN phone_numbers pn ON pn.phone_number_id = m.phone_number_id
                WHERE pn.office_id = o.id AND m.tenant_id = o.tenant_id AND m.direction = 'outbound' AND m.${SENT}
                  AND m.created_at >= $2 AND m.created_at < $3)::int AS sent
         FROM offices o WHERE o.tenant_id = $1 AND o.created_at < $3 ORDER BY o.created_at`,
      [tenantId, start, end],
    )
  ).rows;
  const unassigned = (
    await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM messages m LEFT JOIN phone_numbers pn ON pn.phone_number_id = m.phone_number_id
        WHERE m.tenant_id = $1 AND m.direction = 'outbound' AND m.${SENT} AND m.created_at >= $2 AND m.created_at < $3 AND pn.office_id IS NULL`,
      [tenantId, start, end],
    )
  ).rows[0]!.n;
  const numbers = (await db.query<{ n: number }>('SELECT count(*)::int AS n FROM phone_numbers WHERE tenant_id = $1', [tenantId])).rows[0]!.n;
  const ai = await aiUsage(db, tenantId, start.toISOString().slice(0, 10));

  const overage = Number(p.overage_cents);
  const prepaid = t.billing_mode === 'prepaid';
  const label = fmtMonth(month);
  const group: InvoiceLine[] = [line(`${p.name} plan, ${label}`, 1, p.monthly_fee_cents)];
  const own: InvoiceDraft[] = [];

  // The first offices are included in the plan; each later office costs the extra-office fee.
  offices.forEach((o, i) => {
    const extra = i >= p.included_offices && p.extra_office_cents > 0;
    if (o.billing === 'own') {
      const lines: InvoiceLine[] = [];
      if (extra) lines.push(line(`Office ${o.name}, ${label}`, 1, p.extra_office_cents));
      if (!prepaid && o.sent) lines.push(line(`Messages sent by office ${o.name}`, o.sent, overage));
      own.push({ office_id: o.id, office_name: o.name, lines, total_cents: 0 });
    } else if (extra) {
      group.push(line(`Office ${o.name}, ${label}`, 1, p.extra_office_cents));
    }
  });

  const groupSent = offices.filter((o) => o.billing === 'group').reduce((s, o) => s + o.sent, 0) + unassigned;
  if (!prepaid) {
    group.push(line(`Messages sent: ${groupSent.toLocaleString('en-US')} (${p.included_messages.toLocaleString('en-US')} included)`, 0, 0));
    const over = Math.max(0, groupSent - p.included_messages);
    if (over) group.push(line('Messages above the included amount', over, overage));
  }
  if (numbers > p.included_numbers && p.extra_number_cents) group.push(line('Extra WhatsApp numbers', numbers - p.included_numbers, p.extra_number_cents));
  if (t.chatbot_addon && p.chatbot_addon_cents) group.push(line('Chatbot builder add-on', 1, p.chatbot_addon_cents));
  if (t.ai_agent || ai.answers || ai.own_answers) {
    // The add-on fee follows how the company runs the AI now; replies are billed by the key that answered them.
    const ap = aiPrices(t);
    if (t.ai_agent) {
      const fee = t.ai_own_key ? ap.own_addon_cents : ap.addon_cents;
      if (fee) group.push(line(`AI agent add-on${t.ai_own_key ? ' (your own AI account)' : ''}, ${label}`, 1, fee));
    }
    if (ai.answers || (t.ai_agent && !t.ai_own_key)) {
      group.push(line(`AI replies: ${ai.answers.toLocaleString('en-US')} (${ap.included.toLocaleString('en-US')} included)`, 0, 0));
      const over = Math.max(0, ai.answers - ap.included);
      if (over && ap.answer_cents) group.push(line('AI replies above the included amount', over, ap.answer_cents));
    }
    if (ai.own_answers && ap.own_answer_cents) group.push(line('AI replies with your own AI account', ai.own_answers, ap.own_answer_cents));
  }

  // On the YCloud backend Lucelence pays Meta from its prepaid balance, so Meta's charges are passed on here.
  const meta = (
    await db.query<{ n: number; usd: string }>(
      `SELECT count(*)::int AS n, COALESCE(sum(meta_cost), 0)::text AS usd FROM messages
        WHERE tenant_id = $1 AND direction = 'outbound' AND meta_cost > 0 AND created_at >= $2 AND created_at < $3`,
      [tenantId, start, end],
    )
  ).rows[0]!;
  if (meta.n) {
    const cents = Math.round(Number(meta.usd) * 100 * (1 + metaMarkupPct / 100));
    group.push({ description: `WhatsApp charges by Meta for ${meta.n.toLocaleString('en-US')} messages`, quantity: 1, unit_cents: cents, amount_cents: cents });
  }

  const drafts: InvoiceDraft[] = [{ office_id: null, office_name: null, lines: group, total_cents: 0 }, ...own.filter((d) => d.lines.length)];
  for (const d of drafts) d.total_cents = d.lines.reduce((s, l) => s + l.amount_cents, 0);
  return drafts;
}

async function nextNumber(db: Db, at = new Date()): Promise<string> {
  const { rows } = await db.query<{ n: string }>("SELECT nextval('invoice_seq')::text AS n");
  return `CS-${at.getUTCFullYear()}-${rows[0]!.n.padStart(5, '0')}`;
}

/** Creates the draft invoices for one month for every active company with a plan. Skips ones that exist. */
export async function generateMonthlyInvoices(db: Db, month: string, onlyTenant?: string, metaMarkupPct = 0): Promise<number> {
  const { rows: tenants } = await db.query<{ id: string; currency: string }>(
    "SELECT id, currency FROM tenants WHERE plan_id IS NOT NULL AND status = 'active' AND ($1::uuid IS NULL OR id = $1)",
    [onlyTenant ?? null],
  );
  const { startDate, endDate } = monthRange(month);
  let made = 0;
  for (const t of tenants) {
    for (const d of await buildMonthlyInvoices(db, t.id, month, metaMarkupPct)) {
      const exists = await db.query(
        "SELECT 1 FROM invoices WHERE tenant_id = $1 AND office_id IS NOT DISTINCT FROM $2 AND period_start = $3 AND kind = 'monthly' AND status <> 'void'",
        [t.id, d.office_id, startDate],
      );
      if (exists.rowCount) continue;
      await db.query(
        `INSERT INTO invoices (tenant_id, office_id, number, kind, period_start, period_end, currency, lines, total_cents)
         VALUES ($1, $2, $3, 'monthly', $4, $5, $6, $7, $8)`,
        [t.id, d.office_id, await nextNumber(db), startDate, endDate, t.currency, JSON.stringify(d.lines), d.total_cents],
      );
      made++;
    }
  }
  return made;
}

/** Bundle sizes a company can ask for, priced at its plan's per-message rate. */
export function bundleOptions(t: BillingTenant): { messages: number; price_cents: number }[] {
  const rate = t.plan ? Number(t.plan.overage_cents) : 10;
  return [1000, 2500, 5000, 10000, 25000].map((messages) => ({ messages, price_cents: Math.round(messages * rate) }));
}

/** Approves a bundle: adds the messages and makes a paid-on-approval invoice for it. */
export async function approveCreditRequest(db: Db, id: string, deciderId: string | null, priceCents?: number): Promise<{ invoice_id: string } | null> {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query<{ tenant_id: string; messages: number; price_cents: number; currency: string }>(
      `SELECT r.tenant_id, r.messages, r.price_cents, t.currency FROM credit_requests r JOIN tenants t ON t.id = r.tenant_id
        WHERE r.id = $1 AND r.status = 'requested' FOR UPDATE OF r`,
      [id],
    );
    const r = rows[0];
    if (!r) {
      await client.query('ROLLBACK');
      return null;
    }
    const price = priceCents ?? r.price_cents;
    const number = await nextNumber(client as unknown as Db);
    const inv = await client.query<{ id: string }>(
      `INSERT INTO invoices (tenant_id, number, kind, status, currency, lines, total_cents, issued_at, due_at)
       VALUES ($1, $2, 'bundle', 'sent', $3, $4, $5, now(), now() + interval '14 days') RETURNING id`,
      [r.tenant_id, number, r.currency, JSON.stringify([line(`Prepaid bundle: ${r.messages.toLocaleString('en-US')} messages`, 1, price)]), price],
    );
    await client.query("UPDATE credit_requests SET status = 'approved', price_cents = $2, decided_by = $3, decided_at = now(), invoice_id = $4 WHERE id = $1", [id, price, deciderId, inv.rows[0]!.id]);
    await client.query('UPDATE tenants SET prepaid_balance = prepaid_balance + $2 WHERE id = $1', [r.tenant_id, r.messages]);
    await client.query('COMMIT');
    return { invoice_id: inv.rows[0]!.id };
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

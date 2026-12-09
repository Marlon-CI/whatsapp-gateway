import type { Db } from '../db.js';
import type { Config } from '../config.js';

/** Settings Lucelence changes on the Plans page. Until changed there, the server's .env values apply. */
export interface Settings {
  /** Margin on top of Meta's charges on invoices of YCloud companies, in percent. */
  meta_markup_pct: number;
  /** Warn when Lucelence's prepaid YCloud balance (USD) drops below this. */
  ycloud_low_balance_usd: number;
}

export async function getSettings(db: Db, config: Pick<Config, 'META_CHARGES_MARKUP_PCT' | 'YCLOUD_LOW_BALANCE_USD'>): Promise<Settings> {
  const { rows } = await db.query<{ key: string; value: unknown }>("SELECT key, value FROM settings WHERE key IN ('meta_markup_pct', 'ycloud_low_balance_usd')");
  const v = Object.fromEntries(rows.map((r) => [r.key, Number(r.value)]));
  return {
    meta_markup_pct: Number.isFinite(v.meta_markup_pct) ? v.meta_markup_pct! : config.META_CHARGES_MARKUP_PCT,
    ycloud_low_balance_usd: Number.isFinite(v.ycloud_low_balance_usd) ? v.ycloud_low_balance_usd! : config.YCLOUD_LOW_BALANCE_USD,
  };
}

export async function saveSettings(db: Db, values: Partial<Settings>, by: string): Promise<void> {
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) continue;
    await db.query(
      `INSERT INTO settings (key, value, updated_by) VALUES ($1, $2::jsonb, $3)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [key, JSON.stringify(value), by],
    );
  }
}

/** The margin on Meta's charges, as used on invoices. */
export const metaMarkup = async (db: Db, config: Pick<Config, 'META_CHARGES_MARKUP_PCT' | 'YCLOUD_LOW_BALANCE_USD'>) => (await getSettings(db, config)).meta_markup_pct;

import type { AppContext } from '../context.js';
import { audit } from '../db.js';
import { getSettings } from './settings.js';

/**
 * If Lucelence's prepaid YCloud balance runs out, every company on YCloud stops sending.
 * Records a warning in the audit trail at most once a day while the balance is below the threshold.
 */
export async function checkYCloudBalance(ctx: AppContext): Promise<{ amount: number; low: boolean } | null> {
  if (!ctx.ycloud) return null;
  const b = await ctx.ycloud.balance();
  const threshold = (await getSettings(ctx.db, ctx.config)).ycloud_low_balance_usd;
  const low = b.amount < threshold;
  if (low) {
    const recent = await ctx.db.query("SELECT 1 FROM audit_log WHERE action = 'ycloud.balance_low' AND created_at > now() - interval '24 hours' LIMIT 1");
    if (!recent.rowCount) await audit(ctx.db, 'system', 'ycloud.balance_low', null, { amount: b.amount, currency: b.currency, threshold });
  }
  return { amount: b.amount, low };
}

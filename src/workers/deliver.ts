import type { Job } from 'bullmq';
import type { AppContext } from '../context.js';
import { signWebhook } from '../lib/crypto.js';
import type { DeliveryJob } from '../queues.js';

/** Posts one event to the tenant's webhook URL, signed with the tenant's secret. */
export async function processDelivery(ctx: AppContext, job: Job<DeliveryJob>, fetchImpl: typeof fetch = fetch): Promise<void> {
  const { rows } = await ctx.db.query<{ id: string; event_type: string; payload: unknown; status: string; url: string; secret: string; enabled: boolean }>(
    `SELECT d.id, d.event_type, d.payload, d.status, e.url, e.secret, e.enabled
       FROM webhook_deliveries d JOIN webhook_endpoints e ON e.tenant_id = d.tenant_id
      WHERE d.id = $1`,
    [job.data.deliveryId],
  );
  const d = rows[0];
  if (!d || d.status === 'delivered' || !d.enabled) return;

  const body = JSON.stringify({ id: d.id, ...(d.payload as object) });
  const ts = Math.floor(Date.now() / 1000);
  let error: string | null = null;
  try {
    const res = await fetchImpl(d.url, {
      method: 'POST',
      redirect: 'manual',
      signal: AbortSignal.timeout(10_000),
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'whatsapp-gateway-webhooks/1',
        'X-Gateway-Event': d.event_type,
        'X-Gateway-Delivery': d.id,
        'X-Gateway-Signature': signWebhook(d.secret, ts, body),
      },
      body,
    });
    if (res.status < 200 || res.status >= 300) error = `HTTP ${res.status}`;
  } catch (err) {
    error = (err as Error).message;
  }

  if (!error) {
    await ctx.db.query("UPDATE webhook_deliveries SET status = 'delivered', attempts = attempts + 1, delivered_at = now(), last_error = NULL WHERE id = $1", [d.id]);
    return;
  }
  const finalAttempt = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
  await ctx.db.query('UPDATE webhook_deliveries SET attempts = attempts + 1, last_error = $2, status = $3 WHERE id = $1', [
    d.id,
    error,
    finalAttempt ? 'failed' : 'pending',
  ]);
  throw new Error(`Webhook delivery failed: ${error}`);
}

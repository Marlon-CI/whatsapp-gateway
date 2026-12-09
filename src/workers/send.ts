import { UnrecoverableError, type Job } from 'bullmq';
import { chargeMessage } from '../services/billing.js';
import type { AppContext } from '../context.js';
import { incrementUsage } from '../db.js';
import { GraphError } from '../lib/graph.js';
import { forwardToTenant } from '../services/forward.js';
import { resolveSender } from '../services/tenants.js';
import { syncRecipient } from '../services/broadcasts.js';
import { sendMessage } from '../services/channel.js';
import type { SendJob } from '../queues.js';

/** Sends one queued message through Meta or YCloud. Retries throttling and server errors; fails fast on the rest. */
export async function processSend(ctx: AppContext, job: Job<SendJob>): Promise<void> {
  const { rows } = await ctx.db.query<{ id: string; tenant_id: string; phone_number_id: string; payload: Record<string, unknown>; status: string; client_reference: string | null }>(
    'SELECT id, tenant_id, phone_number_id, payload, status, client_reference FROM messages WHERE id = $1',
    [job.data.messageId],
  );
  const msg = rows[0];
  if (!msg || msg.status !== 'queued') return;

  const sender = await resolveSender(ctx.db, ctx.config.ENCRYPTION_KEY, msg.tenant_id, msg.phone_number_id);
  if (!sender) return fail(ctx, msg, { message: 'WhatsApp number is no longer connected' });

  try {
    const waMessageId = await sendMessage(ctx, sender, msg.payload, msg.id);
    await ctx.db.query("UPDATE messages SET wa_message_id = $2, status = 'accepted', updated_at = now() WHERE id = $1", [msg.id, waMessageId]);
    await incrementUsage(ctx.db, msg.tenant_id, 'sent');
    await chargeMessage(ctx.db, msg.tenant_id);
    await syncRecipient(ctx.db, msg.id, 'accepted');
  } catch (err) {
    const finalAttempt = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
    if (err instanceof GraphError && (!err.retryable || finalAttempt)) {
      await fail(ctx, msg, { message: err.message, status: err.status, meta: err.body });
      throw new UnrecoverableError(err.message);
    }
    throw err;
  }
}

async function fail(ctx: AppContext, msg: { id: string; tenant_id: string; client_reference: string | null }, error: Record<string, unknown>) {
  await ctx.db.query("UPDATE messages SET status = 'failed', error = $2, updated_at = now() WHERE id = $1", [msg.id, error]);
  await incrementUsage(ctx.db, msg.tenant_id, 'failed');
  await syncRecipient(ctx.db, msg.id, 'failed');
  await forwardToTenant(ctx.db, ctx.queues, msg.tenant_id, 'message.failed', { id: msg.id, client_reference: msg.client_reference, error });
}

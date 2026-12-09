import type { AppContext } from '../context.js';
import { incrementUsage } from '../db.js';
import type { GatewayEvent } from './meta-events.js';
import { forwardToTenant } from './forward.js';
import { tenantForPhoneNumber, tenantForWaba } from './tenants.js';
import { previewOf, touchConversation } from './conversations.js';
import { handleConsentKeyword, noteReply, syncRecipient } from './broadcasts.js';

const STATUS_RANK: Record<string, number> = { queued: 0, accepted: 1, sent: 2, delivered: 3, read: 4, failed: 5 };

/** Stores, counts and forwards one event from Meta or YCloud. */
export async function handleEvent(ctx: AppContext, ev: GatewayEvent, log: { warn: (o: object, m: string) => void }): Promise<void> {
  const { db, queues } = ctx;

  if (ev.type === 'account.update') {
    const tenantId = await tenantForWaba(db, ev.wabaId);
    if (tenantId) await forwardToTenant(db, queues, tenantId, `account.${ev.field}`, { waba_id: ev.wabaId, value: ev.value });
    return;
  }

  const tenantId = await tenantForPhoneNumber(db, ev.phoneNumberId);
  if (!tenantId) {
    log.warn({ phoneNumberId: ev.phoneNumberId }, 'Webhook for a phone number that no tenant owns');
    return;
  }

  if (ev.type === 'message.echo') {
    if ((await db.query('SELECT 1 FROM messages WHERE wa_message_id = $1', [ev.waMessageId])).rowCount) return;
    const at = new Date(Number(ev.timestamp) * 1000 || Date.now());
    const to = ev.to.replace(/^\+/, '');
    const conversationId = await touchConversation(db, {
      tenantId, phoneNumberId: ev.phoneNumberId, waId: to, direction: 'outbound', preview: previewOf(ev.messageType, ev.message), at,
    });
    const ins = await db.query<{ id: string }>(
      `INSERT INTO messages (tenant_id, phone_number_id, direction, wa_message_id, contact_wa_id, type, payload, status, conversation_id, source, created_at)
       VALUES ($1, $2, 'outbound', $3, $4, $5, $6, 'sent', $7, 'app', $8)
       ON CONFLICT (wa_message_id) DO NOTHING RETURNING id`,
      [tenantId, ev.phoneNumberId, ev.waMessageId, to, ev.messageType, ev.message, conversationId, at > new Date() ? new Date() : at],
    );
    if (ins.rowCount) {
      await forwardToTenant(db, queues, tenantId, 'message.echo', { id: ins.rows[0]!.id, phone_number_id: ev.phoneNumberId, to, type: ev.messageType, timestamp: ev.timestamp, message: ev.message });
    }
    return;
  }

  if (ev.type === 'message.received') {
    const seen = await db.query('SELECT 1 FROM messages WHERE wa_message_id = $1', [ev.waMessageId]);
    if (seen.rowCount) return; // Meta retried a webhook we already handled.
    const conversationId = await touchConversation(db, {
      tenantId, phoneNumberId: ev.phoneNumberId, waId: ev.from, name: ev.contactName, direction: 'inbound',
      preview: previewOf(ev.messageType, ev.message), at: new Date(Number(ev.timestamp) * 1000 || Date.now()),
    });
    const ins = await db.query<{ id: string }>(
      `INSERT INTO messages (tenant_id, phone_number_id, direction, wa_message_id, contact_wa_id, type, payload, status, conversation_id, source, created_at)
       VALUES ($1, $2, 'inbound', $3, $4, $5, $6, 'received', $7, 'customer', LEAST(now(), COALESCE(to_timestamp($8::bigint), now())))
       ON CONFLICT (wa_message_id) DO NOTHING RETURNING id`,
      [tenantId, ev.phoneNumberId, ev.waMessageId, ev.from, ev.messageType, ev.message, conversationId, /^\d+$/.test(ev.timestamp) ? ev.timestamp : null],
    );
    if (!ins.rowCount) return; // Meta retried a webhook we already handled.
    await incrementUsage(db, tenantId, 'inbound');
    await noteReply(db, tenantId, ev.from);
    const text = ev.messageType === 'text' ? String((ev.message as any).text?.body ?? '') : ev.messageType === 'button' ? String((ev.message as any).button?.text ?? '') : '';
    const consent = text ? await handleConsentKeyword(db, tenantId, ev.from, text) : null;
    if (consent) {
      await db.query(
        "INSERT INTO conversation_notes (conversation_id, body) VALUES ($1, $2)",
        [conversationId, consent === 'opted_out' ? 'Customer opted out of broadcasts (STOP).' : 'Customer opted in to broadcasts again (START).'],
      );
    }
    if (!consent) await queues.bots?.add('run', { messageId: ins.rows[0]!.id }, { jobId: ins.rows[0]!.id });
    await forwardToTenant(db, queues, tenantId, 'message.received', {
      id: ins.rows[0]!.id,
      conversation_id: conversationId,
      phone_number_id: ev.phoneNumberId,
      from: ev.from,
      contact_name: ev.contactName ?? null,
      type: ev.messageType,
      timestamp: ev.timestamp,
      message: ev.message,
    });
    return;
  }

  // Status update for a message the tenant sent.
  const { rows } = await db.query<{ id: string; status: string; client_reference: string | null }>(
    'SELECT id, status, client_reference FROM messages WHERE wa_message_id = $1 AND tenant_id = $2',
    [ev.waMessageId, tenantId],
  );
  const msg = rows[0];
  if (!msg) return;
  const newer = (STATUS_RANK[ev.status] ?? 0) > (STATUS_RANK[msg.status] ?? 0);
  if (newer) {
    await db.query(
      `UPDATE messages SET status = $2, updated_at = now(), error = COALESCE($3, error),
              pricing_category = COALESCE($4, pricing_category), billable = COALESCE($5, billable),
              meta_cost = COALESCE($6, meta_cost)
        WHERE id = $1`,
      [msg.id, ev.status, ev.errors ? JSON.stringify(ev.errors) : null, ev.pricing?.category ?? null, ev.pricing?.billable ?? null, ev.cost ?? null],
    );
    if (ev.status === 'delivered' || (ev.status === 'read' && (STATUS_RANK[msg.status] ?? 0) < STATUS_RANK.delivered!)) {
      await incrementUsage(db, tenantId, 'delivered');
      // Meta charges per delivered message; this mirrors that for cost estimates.
      if (ev.pricing?.billable && ev.pricing.category) await incrementUsage(db, tenantId, `meta_billable:${ev.pricing.category}`);
    }
    if (ev.status === 'failed') await incrementUsage(db, tenantId, 'failed');
    await syncRecipient(db, msg.id, ev.status);
  }
  await forwardToTenant(db, queues, tenantId, 'message.status', {
    id: msg.id,
    wa_message_id: ev.waMessageId,
    client_reference: msg.client_reference,
    status: ev.status,
    recipient: ev.recipient,
    timestamp: ev.timestamp,
    pricing: ev.pricing ?? null,
    errors: ev.errors ?? null,
  });
}

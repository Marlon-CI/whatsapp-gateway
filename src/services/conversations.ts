import type { Db } from '../db.js';

/** A short text for the conversation list, from a message in Meta's format. */
export function previewOf(type: string, message: Record<string, any>): string {
  switch (type) {
    case 'text':
      return String(message.text?.body ?? '').slice(0, 140);
    case 'template':
      return `[template] ${message.template?.name ?? ''}`.trim();
    case 'interactive': {
      const i = message.interactive ?? {};
      if (i.type === 'nfm_reply') return '[form sent]';
      return String(i.button_reply?.title ?? i.list_reply?.title ?? i.body?.text ?? '[interactive]').slice(0, 140);
    }
    case 'button':
      return String(message.button?.text ?? '[button]').slice(0, 140);
    case 'image':
    case 'video':
    case 'document':
      return `[${type}] ${message[type]?.caption ?? message[type]?.filename ?? ''}`.trim().slice(0, 140);
    default:
      return `[${type}]`;
  }
}

export async function upsertContact(db: Db, tenantId: string, waId: string, name?: string | null): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO contacts (tenant_id, wa_id, name) VALUES ($1, $2, $3)
     ON CONFLICT (tenant_id, wa_id) DO UPDATE SET name = COALESCE(contacts.name, EXCLUDED.name)
     RETURNING id`,
    [tenantId, waId, name ?? null],
  );
  return rows[0]!.id;
}

/**
 * Finds or opens the conversation for a customer on one business number and records the latest message.
 * Inbound messages reopen a closed thread, add to unread and restart the 24-hour window.
 */
export async function touchConversation(
  db: Db,
  input: { tenantId: string; phoneNumberId: string; waId: string; name?: string | null; direction: 'inbound' | 'outbound'; preview: string; at?: Date },
): Promise<string> {
  const contactId = await upsertContact(db, input.tenantId, input.waId, input.name);
  const at = input.at ?? new Date();
  const inbound = input.direction === 'inbound';
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO conversations (tenant_id, contact_id, phone_number_id, office_id, department_id, status, unread, last_inbound_at, last_message_at, last_preview)
     SELECT $1, $2, $3, p.office_id, p.default_department_id, 'open', $4::int, $5, $6, $7
       FROM (SELECT 1) one LEFT JOIN phone_numbers p ON p.phone_number_id = $3 AND p.tenant_id = $1
     ON CONFLICT (tenant_id, phone_number_id, contact_id) DO UPDATE SET
       unread = conversations.unread + EXCLUDED.unread,
       status = CASE WHEN $8 THEN 'open' ELSE conversations.status END,
       last_inbound_at = COALESCE(EXCLUDED.last_inbound_at, conversations.last_inbound_at),
       last_message_at = GREATEST(conversations.last_message_at, EXCLUDED.last_message_at),
       last_preview = EXCLUDED.last_preview
     RETURNING id`,
    [input.tenantId, contactId, input.phoneNumberId, inbound ? 1 : 0, inbound ? at : null, at, input.preview, inbound],
  );
  return rows[0]!.id;
}

/** Meta lets a business send free-form messages only within 24 hours of the customer's last message. */
export function windowOpen(lastInboundAt: Date | string | null, now = new Date()): boolean {
  if (!lastInboundAt) return false;
  return now.getTime() - new Date(lastInboundAt).getTime() < 24 * 3600_000;
}

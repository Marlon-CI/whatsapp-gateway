/**
 * Turns YCloud's webhook events into the gateway's own events, so the inbox, bots, broadcasts and
 * client webhooks work the same as with Meta. Free of I/O so it can be unit tested.
 * Event reference: https://docs.ycloud.com/ (Webhooks, API v2).
 */
import type { GatewayEvent } from './meta-events.js';

type Received = Extract<GatewayEvent, { type: 'message.received' }>;
type Status = Extract<GatewayEvent, { type: 'message.status' }>;

export type YCloudParsed =
  | { kind: 'inbound'; to: string; event: Omit<Received, 'phoneNumberId'> }
  | { kind: 'status'; from: string; externalId?: string; wamid?: string; ycloudId: string; event: Omit<Status, 'phoneNumberId' | 'waMessageId'> }
  | { kind: 'partner_added'; wabaId: string; partnerCustomerId: string; paymentMethodAttached: boolean | null }
  | { kind: 'account'; wabaId: string; field: string; value: unknown }
  | { kind: 'ignore'; reason: string };

export interface YCloudEvent {
  id: string;
  type: string;
  createTime?: string;
  whatsappInboundMessage?: Record<string, any>;
  whatsappMessage?: Record<string, any>;
  whatsappBusinessAccount?: Record<string, any>;
  whatsappPhoneNumber?: Record<string, any>;
  whatsappTemplate?: Record<string, any>;
}

const digits = (n: unknown) => String(n ?? '').replace(/^\+/, '');
const unix = (iso: unknown) => {
  const ms = Date.parse(String(iso ?? ''));
  return Number.isFinite(ms) ? String(Math.floor(ms / 1000)) : String(Math.floor(Date.now() / 1000));
};

/** The fields YCloud adds around Meta's message object; the rest is Meta's own shape. */
const WRAPPER = new Set(['id', 'wamid', 'wabaId', 'from', 'to', 'sendTime', 'customerProfile']);

export function parseYCloudEvent(e: YCloudEvent): YCloudParsed {
  switch (e.type) {
    case 'whatsapp.inbound_message.received': {
      const m = e.whatsappInboundMessage;
      if (!m?.to || !m.from) return { kind: 'ignore', reason: 'inbound message without numbers' };
      const message: Record<string, unknown> = { id: m.wamid ?? m.id, from: digits(m.from), timestamp: unix(m.sendTime) };
      for (const [k, v] of Object.entries(m)) if (!WRAPPER.has(k)) message[k] = v;
      return {
        kind: 'inbound',
        to: String(m.to),
        event: {
          type: 'message.received',
          waMessageId: String(m.wamid ?? m.id),
          from: digits(m.from),
          contactName: m.customerProfile?.name,
          messageType: String(m.type ?? 'unsupported'),
          timestamp: message.timestamp as string,
          message,
        },
      };
    }
    case 'whatsapp.message.updated': {
      const m = e.whatsappMessage;
      if (!m?.id) return { kind: 'ignore', reason: 'status without message' };
      // "accepted" only means YCloud queued it; ChatShout already marks that itself.
      if (!m.status || m.status === 'accepted') return { kind: 'ignore', reason: 'accepted' };
      const price = typeof m.totalPrice === 'number' ? m.totalPrice : undefined;
      const at = m.readTime ?? m.deliverTime ?? m.sendTime ?? m.updateTime ?? e.createTime;
      return {
        kind: 'status',
        from: String(m.from ?? ''),
        externalId: m.externalId,
        wamid: m.wamid,
        ycloudId: String(m.id),
        event: {
          type: 'message.status',
          status: String(m.status),
          recipient: digits(m.to),
          timestamp: unix(at),
          pricing: m.pricingCategory ? { billable: (price ?? 0) > 0, category: String(m.pricingCategory).toLowerCase() } : undefined,
          errors: m.status === 'failed' ? [{ code: m.errorCode ?? null, title: m.errorMessage ?? null, details: m.whatsappApiError ?? null }] : undefined,
          cost: price,
        },
      };
    }
    case 'whatsapp.business_account.updated': {
      const w = e.whatsappBusinessAccount;
      if (!w?.id) return { kind: 'ignore', reason: 'account event without id' };
      if (w.updateEvent === 'PARTNER_ADDED') {
        if (!w.partnerCustomerId) return { kind: 'ignore', reason: 'PARTNER_ADDED without partnerCustomerId' };
        return { kind: 'partner_added', wabaId: String(w.id), partnerCustomerId: String(w.partnerCustomerId), paymentMethodAttached: w.paymentMethodAttached ?? null };
      }
      return { kind: 'account', wabaId: String(w.id), field: 'account_update', value: w };
    }
    case 'whatsapp.business_account.reviewed':
    case 'whatsapp.business_account.deleted': {
      const w = e.whatsappBusinessAccount;
      return w?.id ? { kind: 'account', wabaId: String(w.id), field: e.type.split('.').pop()!, value: w } : { kind: 'ignore', reason: 'no account' };
    }
    case 'whatsapp.template.reviewed':
    case 'whatsapp.template.quality_updated':
    case 'whatsapp.template.category_updated': {
      const t = e.whatsappTemplate;
      return t?.wabaId ? { kind: 'account', wabaId: String(t.wabaId), field: 'message_template_status_update', value: t } : { kind: 'ignore', reason: 'no template' };
    }
    case 'whatsapp.phone_number.quality_updated':
    case 'whatsapp.phone_number.name_updated':
    case 'whatsapp.phone_number.deleted': {
      const p = e.whatsappPhoneNumber;
      return p?.wabaId ? { kind: 'account', wabaId: String(p.wabaId), field: 'phone_number_update', value: p } : { kind: 'ignore', reason: 'no number' };
    }
    default:
      return { kind: 'ignore', reason: `unhandled ${e.type}` };
  }
}

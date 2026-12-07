/**
 * Turns Meta's webhook payload into flat events the gateway can store, count and forward.
 * Kept free of I/O so it can be unit tested.
 */
export type GatewayEvent =
  | {
      type: 'message.received';
      phoneNumberId: string;
      waMessageId: string;
      from: string;
      contactName?: string;
      messageType: string;
      timestamp: string;
      message: Record<string, unknown>;
    }
  | {
      type: 'message.status';
      phoneNumberId: string;
      waMessageId: string;
      status: string; // sent, delivered, read, failed
      recipient: string;
      timestamp: string;
      pricing?: { billable?: boolean; category?: string; pricing_model?: string; type?: string };
      errors?: unknown[];
    }
  | { type: 'account.update'; field: string; wabaId: string; value: unknown };

interface MetaPayload {
  object?: string;
  entry?: {
    id: string;
    changes?: { field: string; value: any }[];
  }[];
}

export function parseMetaWebhook(payload: MetaPayload): GatewayEvent[] {
  const events: GatewayEvent[] = [];
  if (payload.object !== 'whatsapp_business_account') return events;
  for (const entry of payload.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const v = change.value ?? {};
      if (change.field !== 'messages') {
        events.push({ type: 'account.update', field: change.field, wabaId: entry.id, value: v });
        continue;
      }
      const phoneNumberId: string = v.metadata?.phone_number_id;
      const names = new Map<string, string>((v.contacts ?? []).map((c: any) => [c.wa_id, c.profile?.name]));
      for (const m of v.messages ?? []) {
        events.push({
          type: 'message.received',
          phoneNumberId,
          waMessageId: m.id,
          from: m.from,
          contactName: names.get(m.from),
          messageType: m.type,
          timestamp: m.timestamp,
          message: m,
        });
      }
      for (const s of v.statuses ?? []) {
        events.push({
          type: 'message.status',
          phoneNumberId,
          waMessageId: s.id,
          status: s.status,
          recipient: s.recipient_id,
          timestamp: s.timestamp,
          pricing: s.pricing,
          errors: s.errors,
        });
      }
    }
  }
  return events;
}

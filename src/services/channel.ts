/**
 * One place that knows which backend carries a company's WhatsApp traffic: Meta's Cloud API directly,
 * or YCloud (Partner Direct Link). Everything else in ChatShout stays the same for both.
 */
import type { AppContext } from '../context.js';
import { YCloudError, type YCloudClient } from '../lib/ycloud.js';
import type { SenderNumber, WabaRef } from './tenants.js';

const MEDIA = new Set(['image', 'video', 'audio', 'document', 'sticker']);

function ycloud(ctx: AppContext): YCloudClient {
  // 400: not retryable, so the message fails with a clear reason instead of retrying for hours.
  if (!ctx.ycloud) throw new YCloudError('YCloud is not configured on this server (YCLOUD_API_KEY is empty).', 400, null);
  return ctx.ycloud;
}

export const toE164 = (n: string) => (n.startsWith('+') ? n : `+${n}`);

/**
 * Turns a Cloud API message (the format ChatShout stores) into YCloud's send request.
 * YCloud keeps Meta's content objects (text, template, interactive, media); only the addressing differs.
 */
export function toYCloudMessage(from: string, payload: Record<string, unknown>, externalId?: string): Record<string, unknown> {
  const { to, messaging_product: _mp, recipient_type: _rt, biz_opaque_callback_data: _b, ...rest } = payload as Record<string, any>;
  const type = String(rest.type ?? 'text');
  if (MEDIA.has(type) && rest[type] && !rest[type].link) {
    throw new YCloudError('Media must be sent as a public https link when YCloud carries the traffic.', 400, null);
  }
  return { from: toE164(from), to: toE164(String(to ?? '')), ...rest, ...(externalId ? { externalId } : {}) };
}

/** Sends one message and returns WhatsApp's message id (wamid). */
export async function sendMessage(ctx: AppContext, sender: SenderNumber, payload: Record<string, unknown>, messageId?: string): Promise<string | undefined> {
  if (sender.provider === 'ycloud') {
    if (!sender.e164) throw new YCloudError('This number has no E.164 address yet. Sync the numbers from YCloud first.', 400, null);
    const res = await ycloud(ctx).sendDirectly(toYCloudMessage(sender.e164, payload, messageId));
    if (res.status === 'failed') throw new YCloudError(res.errorMessage ?? res.errorCode ?? 'WhatsApp rejected the message', 400, res);
    return res.wamid ?? `ycloud:${res.id}`;
  }
  const res = await ctx.graph.sendMessage(sender.phoneNumberId, sender.token, payload);
  return res.messages[0]?.id;
}

/** Templates in Meta's list shape ({ data, paging }), whichever backend holds them. */
export async function listTemplates(ctx: AppContext, waba: WabaRef, after?: string): Promise<{ data: unknown[]; paging?: unknown }> {
  if (waba.provider === 'ycloud') {
    const page = Math.max(1, Number(after) || 1);
    const r = await ycloud(ctx).listTemplates(waba.wabaId, page);
    const items = r.items ?? [];
    const more = r.total !== undefined ? page * 100 < r.total : items.length === 100;
    return { data: items, paging: more ? { cursors: { after: String(page + 1) } } : {} };
  }
  return ctx.graph.listTemplates(waba.wabaId, waba.token, after);
}

export async function createTemplate(ctx: AppContext, waba: WabaRef, template: Record<string, unknown>) {
  if (waba.provider === 'ycloud') {
    const t = await ycloud(ctx).createTemplate({ ...template, wabaId: waba.wabaId });
    return { id: String(t.name ?? template.name), status: String(t.status ?? 'PENDING'), category: String(t.category ?? template.category) };
  }
  return ctx.graph.createTemplate(waba.wabaId, waba.token, template);
}

export async function listFlows(ctx: AppContext, waba: WabaRef) {
  if (waba.provider === 'ycloud') return { data: (await ycloud(ctx).listFlows(waba.wabaId)).items ?? [] };
  return ctx.graph.listFlows(waba.wabaId, waba.token);
}

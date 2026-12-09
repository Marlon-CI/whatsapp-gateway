import { createHmac, timingSafeEqual } from 'node:crypto';
import { GraphError } from './graph.js';

/**
 * Minimal client for the parts of YCloud's API v2 ChatShout uses when YCloud carries the WhatsApp traffic.
 * Docs: https://docs.ycloud.com/ (API v2) and the Tech Partner guides (Partner Direct Link).
 * Errors extend GraphError so callers treat Meta and YCloud failures the same way.
 */
export class YCloudError extends GraphError {}

export interface YCloudOptions {
  apiKey: string;
  baseUrl: string;
  fetchImpl?: typeof fetch;
}

export interface YCloudMessage {
  id: string;
  wamid?: string;
  wabaId?: string;
  from?: string;
  to?: string;
  status?: string;
  externalId?: string;
  totalPrice?: number;
  currency?: string;
  pricingCategory?: string;
  errorCode?: string;
  errorMessage?: string;
}

export interface YCloudPhoneNumber {
  id?: string;
  phoneNumber?: string;
  displayPhoneNumber?: string;
  wabaId?: string;
  verifiedName?: string;
  qualityRating?: string;
  status?: string;
}

export interface YCloudPage<T> {
  offset?: number;
  limit?: number;
  length?: number;
  total?: number;
  items?: T[];
}

export class YCloudClient {
  private readonly fetchImpl: typeof fetch;
  constructor(private readonly opts: YCloudOptions) {
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  async request<T>(method: string, path: string, body?: unknown, query?: Record<string, string>): Promise<T> {
    const u = new URL(`${this.opts.baseUrl.replace(/\/$/, '')}/${path.replace(/^\//, '')}`);
    for (const [k, v] of Object.entries(query ?? {})) u.searchParams.set(k, v);
    const res = await this.fetchImpl(u.toString(), {
      method,
      headers: {
        'X-API-Key': this.opts.apiKey,
        Accept: 'application/json',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json: any = {};
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      json = { raw: text };
    }
    if (!res.ok) {
      const msg = json?.error?.whatsappApiError?.message ?? json?.error?.message ?? `YCloud ${method} ${path} failed with ${res.status}`;
      throw new YCloudError(msg, res.status, json);
    }
    return json as T;
  }

  /** Sends now and waits for WhatsApp's answer, so the worker can retry or fail the message itself. */
  sendDirectly(body: Record<string, unknown>) {
    return this.request<YCloudMessage>('POST', 'whatsapp/messages/sendDirectly', body);
  }

  listTemplates(wabaId: string, page = 1) {
    return this.request<YCloudPage<Record<string, unknown>>>('GET', 'whatsapp/templates', undefined, {
      'filter.wabaId': wabaId,
      page: String(page),
      limit: '100',
      includeTotal: 'true',
    });
  }

  createTemplate(body: Record<string, unknown>) {
    return this.request<Record<string, unknown>>('POST', 'whatsapp/templates', body);
  }

  /** VERIFY with a live account: the filter name follows YCloud's other list endpoints. */
  listFlows(wabaId: string) {
    return this.request<YCloudPage<{ id: string; name: string; status: string; categories?: string[] }>>('GET', 'whatsapp/flows', undefined, {
      'filter.wabaId': wabaId,
      limit: '100',
    });
  }

  listPhoneNumbers(wabaId: string) {
    return this.request<YCloudPage<YCloudPhoneNumber>>('GET', 'whatsapp/phoneNumbers', undefined, { 'filter.wabaId': wabaId, limit: '100' });
  }

  balance() {
    return this.request<{ amount: number; currency: string }>('GET', 'balance');
  }

  /** Partner Direct Link: a short-lived (2 hours) signup link for one company. */
  createSignupLink(partnerCustomerId: string, locale: string) {
    return this.request<{ onboardingUrl: string; expiresAt: number }>('POST', 'partner/embeddedSignup/links', {
      partnerCustomerId,
      onboardingType: 'WHATSAPP_BUSINESS_PLATFORM',
      locale,
    });
  }
}

/**
 * Checks the YCloud-Signature header: "t=<unix seconds>,s=<hex hmac>", where the HMAC-SHA256 is computed
 * with the endpoint secret over "<t>.<raw body>". Rejects signatures older than five minutes.
 */
export function verifyYCloudSignature(secret: string, raw: Buffer, header: string | undefined, now = Date.now(), toleranceSec = 300): boolean {
  if (!secret || !header) return false;
  const parts = header.split(',').map((p) => p.trim().split('='));
  const t = parts.find(([k]) => k === 't')?.[1];
  const sigs = parts.filter(([k]) => k === 's').map(([, v]) => v ?? '');
  if (!t || !/^\d+$/.test(t) || !sigs.length) return false;
  if (Math.abs(now / 1000 - Number(t)) > toleranceSec) return false;
  const expected = Buffer.from(createHmac('sha256', secret).update(`${t}.`).update(raw).digest('hex'));
  return sigs.some((s) => {
    const given = Buffer.from(s);
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
}

export function signYCloudPayload(secret: string, raw: string, t = Math.floor(Date.now() / 1000)): string {
  return `t=${t},s=${createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex')}`;
}

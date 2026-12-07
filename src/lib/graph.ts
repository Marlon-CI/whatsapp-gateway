/** Minimal client for the parts of Meta's Graph API the gateway uses. */
export class GraphError extends Error {
  constructor(message: string, readonly status: number, readonly body: unknown) {
    super(message);
  }
  /** Meta asks clients to retry on throttling and transient server errors. */
  get retryable(): boolean {
    return this.status === 429 || this.status >= 500;
  }
}

export interface GraphOptions {
  baseUrl: string;
  version: string;
  fetchImpl?: typeof fetch;
}

export class GraphClient {
  private readonly fetchImpl: typeof fetch;
  constructor(private readonly opts: GraphOptions) {
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  private url(path: string, query?: Record<string, string>): string {
    const u = new URL(`${this.opts.baseUrl}/${this.opts.version}/${path.replace(/^\//, '')}`);
    for (const [k, v] of Object.entries(query ?? {})) u.searchParams.set(k, v);
    return u.toString();
  }

  async request<T>(method: string, path: string, token: string | null, body?: unknown, query?: Record<string, string>): Promise<T> {
    const res = await this.fetchImpl(this.url(path, query), {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    const json = text ? JSON.parse(text) : {};
    if (!res.ok) {
      const msg = json?.error?.message ?? `Graph API ${method} ${path} failed with ${res.status}`;
      throw new GraphError(msg, res.status, json);
    }
    return json as T;
  }

  /** Exchanges the code returned by Embedded Signup for a business token. */
  async exchangeCode(appId: string, appSecret: string, code: string): Promise<string> {
    const r = await this.request<{ access_token: string }>('GET', 'oauth/access_token', null, undefined, {
      client_id: appId,
      client_secret: appSecret,
      code,
    });
    return r.access_token;
  }

  subscribeApp(wabaId: string, token: string) {
    return this.request<{ success: boolean }>('POST', `${wabaId}/subscribed_apps`, token);
  }

  registerPhone(phoneNumberId: string, token: string, pin: string) {
    return this.request<{ success: boolean }>('POST', `${phoneNumberId}/register`, token, { messaging_product: 'whatsapp', pin });
  }

  getPhoneNumber(phoneNumberId: string, token: string) {
    return this.request<{ display_phone_number?: string; verified_name?: string }>('GET', phoneNumberId, token, undefined, {
      fields: 'display_phone_number,verified_name,quality_rating',
    });
  }

  sendMessage(phoneNumberId: string, token: string, payload: Record<string, unknown>) {
    return this.request<{ messages: { id: string }[] }>('POST', `${phoneNumberId}/messages`, token, {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      ...payload,
    });
  }

  listTemplates(wabaId: string, token: string, after?: string) {
    return this.request<{ data: unknown[]; paging?: unknown }>('GET', `${wabaId}/message_templates`, token, undefined, {
      limit: '100',
      ...(after ? { after } : {}),
    });
  }

  /** The WhatsApp Flows (forms) the business built in WhatsApp Manager. */
  listFlows(wabaId: string, token: string) {
    return this.request<{ data: { id: string; name: string; status: string; categories?: string[] }[] }>('GET', `${wabaId}/flows`, token);
  }

  createTemplate(wabaId: string, token: string, template: Record<string, unknown>) {
    return this.request<{ id: string; status: string; category: string }>('POST', `${wabaId}/message_templates`, token, template);
  }
}

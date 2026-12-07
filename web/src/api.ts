/** Small fetch wrapper: sends cookies, the CSRF header, and turns errors into messages. */
export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly body: any) {
    super(message);
  }
}

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(path, {
    method: opts.method ?? 'GET',
    credentials: 'same-origin',
    headers: {
      'X-Requested-With': 'gateway',
      ...(opts.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  if (res.status === 204) return undefined as T;
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const issue = body?.issues?.[0];
    const msg = body?.message ?? (issue ? `${issue.path?.join('.') || 'input'}: ${issue.message}` : body?.error) ?? `Request failed (${res.status})`;
    throw new ApiError(String(msg).replace(/_/g, ' '), res.status, body);
  }
  return body as T;
}

export interface Me {
  user: { id: string; email: string; name: string; role: 'operator' | 'owner' | 'agent'; tenant_id: string | null };
  tenant: { id: string; name: string } | null;
  brand: string;
}

export const money = (cents: number, currency = 'USD') =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(cents / 100);

export const dateTime = (s: string | null | undefined) => (s ? new Date(s).toLocaleString() : '—');

/** Small fetch wrapper: sends cookies, the CSRF header, and turns errors into messages. */
export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly body: any) {
    super(message);
  }
}

/** The company a Lucelence admin is working in, kept for this browser tab only. */
export interface ActAs { id: string; name: string }
export const getActAs = (): ActAs | null => {
  try {
    return JSON.parse(sessionStorage.getItem('chatshout.actAs') ?? 'null');
  } catch {
    return null;
  }
};
export const setActAs = (a: ActAs | null) => (a ? sessionStorage.setItem('chatshout.actAs', JSON.stringify(a)) : sessionStorage.removeItem('chatshout.actAs'));

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(path, {
    method: opts.method ?? 'GET',
    credentials: 'same-origin',
    headers: {
      'X-Requested-With': 'gateway',
      ...(path.startsWith('/v1/') && getActAs() ? { 'X-Tenant-Id': getActAs()!.id } : {}),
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

export type Role = 'operator' | 'company_admin' | 'company_user' | 'company_it';
export interface Me {
  user: {
    id: string;
    email: string;
    name: string;
    role: Role;
    tenant_id: string | null;
    office_id: string | null;
    locale: 'en' | 'nl';
    permissions: string[];
  };
  tenant: { id: string; name: string; messaging_provider?: 'meta' | 'ycloud' } | null;
  office: { id: string; name: string; country_code: string } | null;
  brand: string;
}

export const can = (me: Me, permission: string) => me.user.permissions.includes(permission);

export const ROLE_LABEL: Record<Role, string> = {
  operator: 'Lucelence admin',
  company_admin: 'Company admin',
  company_user: 'Company user',
  company_it: 'Company IT',
};

export const money = (cents: number, currency = 'USD') =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(cents / 100);

export const dateTime = (s: string | null | undefined) => (s ? new Date(s).toLocaleString() : '—');

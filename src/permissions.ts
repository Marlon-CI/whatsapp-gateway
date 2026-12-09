/**
 * What a signed-in user may do. Each role has defaults; a company admin can switch single
 * permissions on or off per user (stored in users.permissions).
 */
export const PERMISSIONS = [
  'inbox.reply',
  'inbox.all_departments',
  'broadcasts.send',
  'broadcasts.approve',
  'templates.manage',
  'chatbots.manage',
  'contacts.manage',
  'reports.view',
  'audit.view',
  'team.manage',
  'offices.manage',
  'billing.view',
  'api.manage',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

export const CLIENT_ROLES = ['company_admin', 'company_user', 'company_it'] as const;
export type ClientRole = (typeof CLIENT_ROLES)[number];
export type Role = 'operator' | ClientRole;

export const ROLE_DEFAULTS: Record<ClientRole, readonly Permission[]> = {
  company_admin: PERMISSIONS,
  company_user: ['inbox.reply', 'broadcasts.send', 'reports.view'],
  // Company IT connects the company's own systems: API keys and webhooks, nothing else.
  company_it: ['api.manage'],
};

/** Routes every company member may use (null permission) that Company IT may use too. */
export const IT_OPEN_SCOPES = new Set(['org:read']);

export function effectivePermissions(role: Role, overrides: Record<string, boolean> | null | undefined): Permission[] {
  if (role === 'operator') return [...PERMISSIONS];
  const set = new Set<Permission>(ROLE_DEFAULTS[role]);
  for (const [k, v] of Object.entries(overrides ?? {})) {
    if (!(PERMISSIONS as readonly string[]).includes(k)) continue;
    if (v) set.add(k as Permission);
    else set.delete(k as Permission);
  }
  return PERMISSIONS.filter((p) => set.has(p));
}

/**
 * API scopes (used by API keys) and the permission a dashboard user needs for the same route.
 * null: every signed-in member of the company may use it.
 */
export const SCOPE_PERMISSION: Record<string, Permission | null> = {
  'messages:read': null,
  'messages:write': 'inbox.reply',
  'templates:read': null,
  'templates:write': 'templates.manage',
  'usage:read': null,
  'webhooks:write': 'api.manage',
  'keys:manage': 'api.manage',
  'users:manage': 'team.manage',
  'org:read': null,
  'offices:manage': 'offices.manage',
  'audit:read': 'audit.view',
  'inbox:read': 'inbox.reply',
  'inbox:write': 'inbox.reply',
  'contacts:write': 'contacts.manage',
  'replies:manage': 'templates.manage',
  'broadcasts:read': null,
  'broadcasts:write': 'broadcasts.send',
  'broadcasts:approve': 'broadcasts.approve',
  'chatbots:read': null,
  'chatbots:write': 'chatbots.manage',
  'billing:read': 'billing.view',
  'billing:write': 'billing.view',
  'reports:read': 'reports.view',
  'ai:manage': 'api.manage',
};

export function scopesFor(perms: Permission[]): string[] {
  return Object.entries(SCOPE_PERMISSION)
    .filter(([, p]) => p === null || perms.includes(p))
    .map(([s]) => s);
}

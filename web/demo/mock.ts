/**
 * ChatShout click-through demo: answers the dashboard's API calls in the browser, from data captured
 * from a real ChatShout server filled with demo companies. Changes stay until the page is reloaded.
 */
import raw from './fixtures.json';
import { step, newState } from '../../src/services/bot-engine';

type Res = { status: number; body: any };
type Fx = { captured_at: string; scopes: Record<string, Record<string, Res>>; alias: Record<string, string>; messages: Record<string, any[]>; recipients: Record<string, Record<string, any[]>> };

// ---- shift every timestamp so "12 minutes ago" stays "12 minutes ago" ----
const fx = raw as unknown as Fx;
const delta = Date.now() - new Date(fx.captured_at).getTime();
const TS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;
function shift(v: any): any {
  if (typeof v === 'string') return TS.test(v) && !v.includes('T00:00:00') ? new Date(new Date(v).getTime() + delta).toISOString() : v;
  if (Array.isArray(v)) return v.map(shift);
  if (v && typeof v === 'object') { const o: any = {}; for (const k in v) o[k] = shift(v[k]); return o; }
  return v;
}
const data: Fx = shift(fx);

export interface DemoLogin { key: string; email: string; name: string; role: string; company: string; what: string }
export const LOGINS: DemoLogin[] = [
  { key: 'operator', email: 'marlon@lucelence.net', name: 'Marlon', role: 'Lucelence admin', company: 'Lucelence', what: 'All clients, plans, invoices and bundle approvals. Can open any company dashboard.' },
  { key: 'sandra', email: 'sandra@assuria.sr', name: 'Sandra Kromodimedjo', role: 'Company admin (group)', company: 'Assuria, all 4 countries', what: 'Everything for Assuria: offices, team, templates, broadcasts, chatbots, billing.' },
  { key: 'ravi', email: 'ravi@assuria.gy', name: 'Ravi Persaud', role: 'Company admin (office)', company: 'Assuria Guyana only', what: 'Admin for one office: sees Guyana only.' },
  { key: 'priya', email: 'priya@assuria.sr', name: 'Priya Bhagwandin', role: 'Company user', company: 'Assuria Suriname', what: 'Customer service: inbox for her departments, broadcasts, reports.' },
  { key: 'roy', email: 'roy@assuria.sr', name: 'Roy Brunings', role: 'Company IT', company: 'Assuria Suriname', what: 'The IT person: only API keys and webhooks.' },
  { key: 'jerry', email: 'jerry@parasco.sr', name: 'Jerry Ramautar', role: 'Company admin', company: 'Parasco (Starter, prepaid)', what: 'A small prepaid client: bundle balance and plan limits.' },
];

// ---- session ----
const mem: Record<string, string> = {};
export const store = {
  get: (k: string) => { try { return sessionStorage.getItem(k); } catch { return mem[k] ?? null; } },
  set: (k: string, v: string | null) => { try { v === null ? sessionStorage.removeItem(k) : sessionStorage.setItem(k, v); } catch { if (v === null) delete mem[k]; else mem[k] = v; } },
};
let login: string | null = store.get('demo.login');
export const currentLogin = () => login;
export function setLogin(k: string | null) { login = k; store.set('demo.login', k); }

const json = (status: number, body: any): Res => ({ status, body });
const ok = (body: any = { ok: true }) => json(200, body);
const notFound = () => json(404, { error: 'not_found' });
const uid = () => (crypto as any).randomUUID?.() ?? 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => ((Math.random() * 16) | 0).toString(16));
const now = () => new Date().toISOString();

let toastFn: (msg: string) => void = () => {};
export const onToast = (fn: (m: string) => void) => { toastFn = fn; };
const toast = (m: string) => toastFn(m);

function scopeFor(path: string, headers: Record<string, string>): string | null {
  if (!login) return null;
  const tid = headers['x-tenant-id'] ?? headers['X-Tenant-Id'];
  if (login === 'operator' && tid && path.startsWith('/v1/')) return data.alias[`act:${tid}`] ?? `act:${tid}`;
  return login;
}
const S = (scope: string) => (data.scopes[scope] ??= {});
const get = (scope: string, p: string) => S(scope)[p];
const body = (scope: string, p: string) => get(scope, p)?.body;
const me = (scope: string) => body(scope, '/auth/me') ?? body(login!, '/auth/me');
const myUser = (scope: string) => (login === 'operator' ? body('operator', '/auth/me').user : me(scope).user);
const can = (scope: string, perm: string) => login === 'operator' || me(scope)?.user.permissions.includes(perm);
const tenantName = (scope: string) => body(scope, '/v1/overview')?.tenant?.name ?? '';

// ---- templates (the real app reads them from Meta/YCloud) ----
type Tpl = { id: string; name: string; language: string; category: string; status: string; disabled?: boolean; office_id?: string | null; office_name?: string | null; country_code?: string | null; components: { type: string; text?: string }[] };
const T = (name: string, language: string, category: string, text: string, status = 'APPROVED'): Tpl => ({ id: `${name}_${language}`, name, language, category, status, components: [{ type: 'BODY', text }] });
const ASSURIA: Tpl[] = [
  T('premie_herinnering', 'nl', 'UTILITY', 'Beste {{1}}, de premie voor uw polis {{2}} van {{3}} staat nog open. Betaal vóór het einde van de maand om uw dekking te behouden. Vragen? Antwoord op dit bericht.'),
  T('premie_herinnering_2', 'nl', 'UTILITY', 'Beste {{1}}, wij herinneren u nogmaals aan de openstaande premie voor polis {{2}}. Neem contact met ons op als u hulp nodig hebt.'),
  T('polis_verlenging', 'nl', 'UTILITY', 'Beste {{1}}, uw polis {{2}} wordt op 1 januari verlengd. Het nieuwe premiebedrag is {{3}}. Wilt u iets wijzigen? Stuur ons een bericht.'),
  T('schade_status', 'nl', 'UTILITY', 'Beste {{1}}, er is een update over uw schadedossier {{2}}: {{3}}.'),
  T('kerst_reisverzekering', 'nl', 'MARKETING', 'Fijne feestdagen, {{1}}! Op reis deze vakantie? Sluit nu uw reisverzekering af via WhatsApp en ontvang 10% korting.'),
  T('actie_auto', 'nl', 'MARKETING', 'Beste {{1}}, deze maand 10% korting op een nieuwe autoverzekering bij Assuria.'),
  T('actie_zomer_2026', 'nl', 'MARKETING', 'Zomeractie: gratis pechhulp bij elke nieuwe autopolis!'),
  T('premium_reminder', 'en', 'UTILITY', 'Dear {{1}}, the premium for your policy {{2}} of {{3}} is still open. Please pay before the end of the month to keep your cover.'),
  T('hurricane_notice', 'en', 'UTILITY', 'Dear {{1}}, the hurricane season is here. Check that your home insurance covers storm and flood damage. Reply to this message with any questions.'),
  T('claim_update', 'en', 'UTILITY', 'Dear {{1}}, there is an update on your claim {{2}}: {{3}}.'),
  T('rekordatorio_premie', 'pap', 'UTILITY', 'Estimá {{1}}, e premie di bo polisa {{2}} di {{3}} ta pendiente ainda. Paga promé ku fin di luna pa keda kubrí.'),
  T('pasku_greeting', 'pap', 'MARKETING', 'Bon Pasku i un felis Aña Nobo, {{1}}! Danki pa bo konfiansa den Assuria.'),
  T('verificatie_code', 'nl', 'AUTHENTICATION', '{{1}} is uw verificatiecode. Deel deze code met niemand.'),
  T('afspraak_bevestiging', 'nl', 'UTILITY', 'Beste {{1}}, uw afspraak op {{2}} om {{3}} is bevestigd.', 'PENDING'),
  T('nieuwjaar_actie_2027', 'nl', 'MARKETING', 'Gelukkig nieuwjaar {{1}}! Start 2027 goed verzekerd.', 'REJECTED'),
];
const GENERIC = (company: string): Tpl[] => [
  T('saldo_melding', 'nl', 'UTILITY', 'Beste {{1}}, uw saldo is gewijzigd: {{2}}. ' + company),
  T('aanbieding_week', 'nl', 'MARKETING', 'Hallo {{1}}! Deze week bij ' + company + ': {{2}}'),
  T('afspraak_herinnering', 'nl', 'UTILITY', 'Beste {{1}}, herinnering aan uw afspraak morgen om {{2}}.'),
  T('otp_code', 'en', 'AUTHENTICATION', '{{1}} is your verification code.'),
];
const templates: Record<string, Tpl[]> = {};
function tplFor(scope: string): Tpl[] {
  const name = tenantName(scope);
  const key = me(scope)?.tenant?.id ?? scope;
  return (templates[key] ??= (name.startsWith('Assuria') ? ASSURIA : GENERIC(name)).map((x) => {
    // Assuria templates belong to the office (country) that uses them; the verification code is for every office.
    const cc = !name.startsWith('Assuria') || x.name === 'verificatie_code' ? null : TPL_COUNTRY[x.name] ?? 'SR';
    return { ...x, disabled: x.name === 'actie_zomer_2026', ...officeTag(scope, cc) };
  }));
}
const TPL_COUNTRY: Record<string, string> = { premium_reminder: 'GY', claim_update: 'GY', hurricane_notice: 'TT', rekordatorio_premie: 'CW', pasku_greeting: 'CW' };
const officesOf = (scope: string): any[] => {
  const own = body(scope, '/v1/offices')?.data ?? [];
  return own.length > 1 || !tenantName(scope).startsWith('Assuria') ? own : body('sandra', '/v1/offices')?.data ?? own;
};
function officeTag(scope: string, cc: string | null, id?: string | null) {
  const o = officesOf(scope).find((x) => (id ? x.id === id : cc && x.country_code === cc));
  return { office_id: o?.id ?? null, office_name: o?.name ?? null, country_code: o?.country_code ?? null };
}
const myOffice = (scope: string): string | null => (login === 'operator' ? null : myUser(scope)?.office_id ?? null);

const demoSettings = { meta_markup_pct: 0, ycloud_low_balance_usd: 100 };

// ---- conversations ----
const CONV_ALL = '/v1/conversations?view=all&status=all&limit=200';
const convRows = (scope: string): any[] => body(scope, CONV_ALL)?.data ?? [];
const windowOpen = (lastIn: string | null) => !!lastIn && Date.now() - new Date(lastIn).getTime() < 24 * 3600_000;
function listConversations(scope: string, q: URLSearchParams): Res {
  if (!get(scope, CONV_ALL) || get(scope, CONV_ALL).status !== 200) return get(scope, CONV_ALL) ?? notFound();
  const u = myUser(scope);
  const status = q.get('status') ?? 'open';
  const view = q.get('view') ?? 'all';
  const text = (q.get('q') ?? '').trim().replace(/^\+/, '').toLowerCase();
  const rows = convRows(scope)
    .filter((c) => status === 'all' || c.status === status)
    .filter((c) => view !== 'mine' || c.assignee_id === u.id)
    .filter((c) => view !== 'unassigned' || !c.assignee_id)
    .filter((c) => !text || c.wa_id.includes(text) || (c.contact_name ?? '').toLowerCase().includes(text))
    .map((c) => ({ ...c, window_open: windowOpen(c.last_inbound_at) }))
    .sort((a, b) => b.last_message_at.localeCompare(a.last_message_at));
  const all = convRows(scope);
  return ok({
    data: rows,
    counts: {
      open: all.filter((c) => c.status === 'open').length,
      mine: all.filter((c) => c.status !== 'closed' && c.assignee_id === u.id).length,
      unassigned: all.filter((c) => c.status !== 'closed' && !c.assignee_id).length,
      unread: all.filter((c) => c.status !== 'closed').reduce((a, c) => a + c.unread, 0),
    },
    next: null,
  });
}
function convDetail(scope: string, id: string) {
  const d = body(scope, `/v1/conversations/${id}`);
  const row = convRows(scope).find((c) => c.id === id);
  return { d, row };
}
function bumpConversation(scope: string, id: string, preview: string, inbound = false) {
  const { d, row } = convDetail(scope, id);
  const t = now();
  for (const x of [d, row]) if (x) { x.last_message_at = t; x.last_preview = preview.slice(0, 140); if (inbound) x.last_inbound_at = t; }
}
const CUSTOMER_REPLIES = ['Dank u wel!', 'Oké, duidelijk. Bedankt voor de snelle reactie.', 'Top, dan wacht ik even af.', 'Thank you!', 'Danki!'];
function customerReplies(scope: string, id: string) {
  setTimeout(() => {
    const { d, row } = convDetail(scope, id);
    if (!d || d.status === 'closed') return;
    const english = ['GY', 'TT'].includes(d.country_code); const pap = d.country_code === 'CW';
    const text = pap ? 'Danki!' : english ? 'Thank you!' : CUSTOMER_REPLIES[Math.floor(Math.random() * 3)]!;
    d.messages.push({ id: uid(), direction: 'inbound', type: 'text', payload: { type: 'text', text: { body: text } }, status: 'received', error: null, source: 'customer', created_at: now(), sent_by_name: null, preview: text });
    d.unread = (d.unread ?? 0) + 1; if (row) row.unread = d.unread;
    bumpConversation(scope, id, text, true);
  }, 6000);
}

// ---- reports: pick the captured range with the same length ----
function report(scope: string, q: URLSearchParams): Res {
  const from = q.get('from') ?? '', to = q.get('to') ?? '', office = q.get('office_id');
  const span = (Date.parse(to) - Date.parse(from)) / 86400000;
  const keys = Object.keys(S(scope)).filter((p) => p.startsWith('/v1/reports?') && (office ? p.includes(`office_id=${office}`) : !p.includes('office_id')));
  let best: string | undefined; let bestDiff = Infinity;
  for (const k of keys) {
    const p = new URLSearchParams(k.split('?')[1]);
    const s = (Date.parse(p.get('to')!) - Date.parse(p.get('from')!)) / 86400000;
    const diff = Math.abs(s - span) + (p.get('from')!.endsWith('-01') === from.endsWith('-01') ? 0 : 0.5);
    if (diff < bestDiff) { bestDiff = diff; best = k; }
  }
  if (!best) return json(403, { error: 'forbidden' });
  return ok({ ...body(scope, best), from, to });
}

// ---- small helpers for lists ----
const list = (scope: string, p: string): any[] => (body(scope, p)?.data ?? (S(scope)[p] = ok({ data: [] })).body.data);
function addAudit(scope: string, action: string, details: any = null) {
  const a = body(scope, '/v1/audit?limit=50');
  if (!a) return;
  const u = myUser(scope);
  a.data.unshift({ id: String(Date.now()), actor: `user:${u.id}`, action, details, created_at: now(), actor_name: u.name, actor_email: u.email });
}

// ---- the router ----
async function route(method: string, url: URL, headers: Record<string, string>, reqBody: any): Promise<Res> {
  const path = url.pathname;
  const qs = url.searchParams;
  const full = path + url.search;

  // sign in / out
  if (path === '/auth/login' && method === 'POST') {
    const email = String(reqBody?.email ?? '').toLowerCase();
    const l = LOGINS.find((x) => x.email === email) ?? (data.scopes[email.split('@')[0]!] ? { key: email.split('@')[0]! } : null);
    if (!l) return json(401, { error: 'invalid_credentials', brand: 'ChatShout' });
    setLogin(l.key);
    return ok();
  }
  if (path === '/auth/logout') { setLogin(null); store.set('chatshout.actAs', null); return ok(); }
  if (!login) return json(401, { error: 'unauthorized', brand: 'ChatShout' });
  const scope = scopeFor(path, headers)!;
  if (path === '/auth/me') return get(login, '/auth/me');
  if (path === '/auth/preferences') { const m = body(login, '/auth/me'); if (m) m.user.locale = reqBody?.locale ?? m.user.locale; return ok(); }
  if (path === '/auth/password') { toast('Demo: the password is not really changed.'); return ok(); }

  // ---------- reads that are computed ----------
  if (path === '/admin/settings' && login === 'operator') {
    if (method === 'PUT') { Object.assign(demoSettings, reqBody); addAudit('operator', 'settings.updated', reqBody); toast('Saved. In the demo this does not change the invoices shown.'); }
    return ok({ ...demoSettings });
  }
  if (method === 'GET') {
    if (path === '/v1/conversations') return listConversations(scope, qs);
    if (path === '/v1/messages') {
      const all = data.messages[scope]; if (!all) return get(scope, '/v1/messages?limit=100') ?? ok({ data: [] });
      const c = qs.get('contact')?.replace(/^\+/, ''), d = qs.get('direction'), st = qs.get('status');
      return ok({ data: all.filter((m) => (!c || m.contact_wa_id.includes(c)) && (!d || m.direction === d) && (!st || m.status === st)).slice(0, 100) });
    }
    if (path === '/v1/reports') return report(scope, qs);
    if (path === '/v1/templates') {
      const ov = body(scope, '/v1/overview');
      if (ov && !ov.phone_numbers?.length) return json(409, { error: 'no_whatsapp_account' });
      const off = myOffice(scope);
      return ok({ data: tplFor(scope).filter((t) => !off || !t.office_id || t.office_id === off), paging: {} });
    }
    if (path === '/v1/whatsapp-flows') return ok({ data: [{ id: '1187420953221', name: 'Schade melden (formulier)', status: 'PUBLISHED' }, { id: '1187420953888', name: 'Adres wijzigen', status: 'PUBLISHED' }, { id: '1187420954001', name: 'Offerte reisverzekering', status: 'DRAFT' }] });
    if (path === '/admin/ycloud/balance') return ok({ configured: true, amount: 412.58, currency: 'USD', low: false, threshold: 100 });
    if (path === '/v1/audit') {
      const a = body(scope, '/v1/audit?limit=50'); if (!a) return get(scope, '/v1/audit?limit=50') ?? notFound();
      if (qs.get('before')) return ok({ data: [], next: null });
      const f = qs.get('action');
      return ok({ data: f ? a.data.filter((e: any) => e.action.startsWith(f)) : a.data, next: null });
    }
    const bm = /^\/v1\/broadcasts\/([0-9a-f-]{36})$/.exec(path);
    if (bm) {
      const b = body(scope, path); if (!b) return notFound();
      const st = qs.get('status');
      const rec = data.recipients[scope]?.[bm[1]!] ?? [];
      return ok({ ...b, recipients: (st ? rec.filter((r) => r.status === st) : rec).slice(0, 100) });
    }
    if (/^\/v1\/broadcasts\/.+\/report\.csv$/.test(path)) {
      const id = path.split('/')[3]!;
      const rec = data.recipients[scope]?.[id] ?? [];
      return { status: 200, body: '﻿number,name,status,replied\n' + rec.map((r) => `${r.wa_id},${r.name},${r.status},${r.replied ? 'yes' : 'no'}`).join('\n') };
    }
    if (path === '/v1/messages/failed.csv') {
      const seen = new Set<string>();
      const rows = (data.messages[scope] ?? []).filter((m) => m.direction === 'outbound' && m.status === 'failed' && !seen.has(m.contact_wa_id) && seen.add(m.contact_wa_id));
      const q = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
      return { status: 200, body: '\ufeffnumber,failed_at,reason,error_code,send_by_sms,message\n' + rows.map((m) => [m.contact_wa_id, m.created_at, m.failure?.reason ?? '', m.failure?.code ?? '', m.failure?.sms === false ? 'no' : 'yes', m.payload?.text?.body ?? `Template ${m.payload?.template?.name ?? ''}`].map((x) => q(String(x))).join(',')).join('\n') };
    }
    if (path === '/v1/reports/messages.csv') {
      return { status: 200, body: '﻿date,direction,number,type,status\n' + (data.messages[scope] ?? []).map((m) => `${m.created_at},${m.direction},${m.contact_wa_id},${m.type},${m.status}`).join('\n') };
    }
    if (/^\/admin\/invoices\/[0-9a-f-]{36}$/.test(path)) return get('operator', path) ?? notFound();
    const hit = get(scope, full) ?? get(scope, path);
    if (hit) return hit;
    // A company without captured data for this view
    if (/^\/v1\/(broadcasts|chatbots|saved-replies|api-keys|invoices|departments|users|members|offices)$/.test(path)) return ok({ data: [] });
    return notFound();
  }

  // ---------- writes ----------
  const u = myUser(scope);
  const m = method;
  let r: RegExpExecArray | null;

  // Inbox
  if ((r = /^\/v1\/conversations\/([^/]+)\/messages$/.exec(path)) && m === 'POST') {
    const { d } = convDetail(scope, r[1]!); if (!d) return notFound();
    const isTpl = !!reqBody.template;
    if (!isTpl && !windowOpen(d.last_inbound_at)) return json(409, { error: 'window_closed', message: 'The customer last wrote more than 24 hours ago. Send an approved template instead.' });
    const text = isTpl ? `Template: ${reqBody.template.name}` : reqBody.text;
    const msg = { id: uid(), direction: 'outbound', type: isTpl ? 'template' : 'text', payload: isTpl ? { type: 'template', template: { name: reqBody.template.name, language: { code: reqBody.template.language } } } : { type: 'text', text: { body: reqBody.text } }, status: 'sent', error: null, source: 'inbox', created_at: now(), sent_by_name: u.name, preview: text };
    d.messages.push(msg);
    setTimeout(() => { msg.status = 'delivered'; }, 1500);
    setTimeout(() => { msg.status = 'read'; }, 4000);
    bumpConversation(scope, r[1]!, text);
    if (d.status !== 'closed') customerReplies(scope, r[1]!);
    return json(202, { id: msg.id, status: 'queued', created_at: msg.created_at });
  }
  if ((r = /^\/v1\/conversations\/([^/]+)\/read$/.exec(path))) {
    const { d, row } = convDetail(scope, r[1]!); if (d) d.unread = 0; if (row) row.unread = 0; return ok();
  }
  if ((r = /^\/v1\/conversations\/([^/]+)\/notes$/.exec(path))) {
    const { d } = convDetail(scope, r[1]!); if (!d) return notFound();
    const n = { id: uid(), body: reqBody.body, created_at: now(), author_name: u.name };
    d.notes.push(n); return json(201, n);
  }
  if ((r = /^\/v1\/conversations\/([^/]+)$/.exec(path)) && m === 'PATCH') {
    const { d, row } = convDetail(scope, r[1]!); if (!d) return notFound();
    const members = list(scope, '/v1/members'); const depts = list(scope, '/v1/departments');
    for (const x of [d, row]) if (x) {
      if (reqBody.status) x.status = reqBody.status;
      if ('assignee_id' in reqBody) { x.assignee_id = reqBody.assignee_id; x.assignee_name = members.find((mm) => mm.id === reqBody.assignee_id)?.name ?? null; }
      if ('department_id' in reqBody) { x.department_id = reqBody.department_id; x.department_name = depts.find((dd) => dd.id === reqBody.department_id)?.name ?? null; }
      if (reqBody.tags) x.tags = reqBody.tags;
    }
    return ok();
  }
  if ((r = /^\/v1\/contacts\/([^/]+)$/.exec(path))) return ok();

  // Saved replies
  if (path === '/v1/saved-replies' && m === 'POST') {
    const depts = list(scope, '/v1/departments');
    const x = { id: uid(), shortcut: reqBody.shortcut, body: reqBody.body, office_id: myUser(scope).office_id ?? null, department_id: reqBody.department_id, department_name: depts.find((d) => d.id === reqBody.department_id)?.name ?? null };
    list(scope, '/v1/saved-replies').push(x); return json(201, x);
  }
  if ((r = /^\/v1\/saved-replies\/(.+)$/.exec(path)) && m === 'DELETE') {
    const l = list(scope, '/v1/saved-replies'); l.splice(l.findIndex((x) => x.id === r![1]), 1); return json(204, null);
  }

  // Templates
  if ((r = /^\/v1\/templates\/([^/]+)\/([^/]+)\/disabled$/.exec(path))) {
    const tp = tplFor(scope).find((x) => x.name === decodeURIComponent(r![1]!) && x.language === decodeURIComponent(r![2]!));
    if (myOffice(scope) && tp?.office_id !== myOffice(scope)) return json(403, { error: 'other_office', message: 'Only your group admin can change templates of other offices or of all offices.' });
    if (tp) tp.disabled = reqBody.disabled;
    addAudit(scope, reqBody.disabled ? 'template.disabled' : 'template.enabled', { name: tp?.name, language: tp?.language });
    return ok({ name: tp?.name, language: tp?.language, disabled: reqBody.disabled });
  }
  if ((r = /^\/v1\/templates\/([^/]+)\/([^/]+)\/office$/.exec(path))) {
    if (myOffice(scope)) return json(403, { error: 'group_admin_only' });
    const tp = tplFor(scope).find((x) => x.name === decodeURIComponent(r![1]!) && x.language === decodeURIComponent(r![2]!));
    if (tp) Object.assign(tp, officeTag(scope, null, reqBody.office_id ?? null), reqBody.office_id ? {} : { office_id: null, office_name: null, country_code: null });
    addAudit(scope, 'template.office_set', { name: tp?.name, language: tp?.language, office_id: reqBody.office_id ?? null });
    return ok({ name: tp?.name, language: tp?.language, office_id: reqBody.office_id ?? null });
  }
  if (path === '/v1/templates' && m === 'POST') {
    const text = reqBody.components?.find((c: any) => c.type === 'BODY')?.text ?? '';
    const tp: Tpl = { ...T(reqBody.name, reqBody.language, reqBody.category, text, 'PENDING'), ...officeTag(scope, null, myOffice(scope) ?? reqBody.office_id ?? null) };
    tplFor(scope).unshift(tp);
    addAudit(scope, 'template.created', { name: tp.name, language: tp.language, office_id: tp.office_id });
    toast('Demo: in the live app Meta reviews the template, usually within minutes.');
    return json(201, { id: tp.id, status: 'PENDING', category: reqBody.category });
  }

  // Broadcasts
  if (path === '/v1/broadcasts' && m === 'POST') {
    const rows: any[] = reqBody.rows ?? [];
    const seen = new Set<string>(); let dup = 0; const invalid: any[] = []; const recs: any[] = [];
    rows.forEach((row, i) => {
      const n = String(row[reqBody.phone_column] ?? '').replace(/\D/g, '');
      if (n.length < 7) { invalid.push({ row: i + 2, value: String(row[reqBody.phone_column] ?? '') }); return; }
      const wa = n.length <= 7 ? '597' + n : n;
      if (seen.has(wa)) { dup++; return; }
      seen.add(wa);
      const params = Object.keys(reqBody.variables ?? {}).sort().map((k) => String(row[reqBody.variables[k]] ?? ''));
      const optIn = reqBody.opt_in_column ? /^(ja|yes|y|1|true|x)$/i.test(String(row[reqBody.opt_in_column] ?? '')) : true;
      const marketing = String(reqBody.template?.category).toUpperCase() === 'MARKETING';
      const skip = marketing && !optIn;
      recs.push({ wa_id: wa, name: reqBody.name_column ? String(row[reqBody.name_column] ?? '') : null, params, status: skip ? 'skipped' : 'pending', skip_reason: skip ? 'no_opt_in' : null, replied: false, followed_up: false, sms_status: null, updated_at: now() });
    });
    const id = uid();
    const counts = { total: recs.length, pending: recs.filter((x) => x.status === 'pending').length, queued: 0, sent: 0, delivered: 0, read: 0, failed: 0, skipped: recs.filter((x) => x.status === 'skipped').length, opted_out: 0, no_opt_in: recs.filter((x) => x.skip_reason === 'no_opt_in').length, replied: 0, followups: 0, sms: 0 };
    const office = list(scope, '/v1/offices')[0];
    const dept = list(scope, '/v1/departments').find((d) => d.id === reqBody.department_id);
    const detail = {
      id, name: reqBody.name, status: 'draft', template_name: reqBody.template.name, template_language: reqBody.template.language, template_category: reqBody.template.category,
      variables: reqBody.variables, require_opt_in: String(reqBody.template.category).toUpperCase() === 'MARKETING', scheduled_at: reqBody.scheduled_at, quiet_start: reqBody.quiet_start + ':00', quiet_end: reqBody.quiet_end + ':00',
      sms_fallback: reqBody.sms_fallback, sms_text: reqBody.sms_text, followup: reqBody.followup, rejected_reason: null, created_by: u.id, approved_by: null, approved_at: null, started_at: null, finished_at: null,
      created_at: now(), office_id: myUser(scope).office_id ?? office?.id, office_name: office?.name, country_code: office?.country_code, timezone: 'America/Paramaribo', department_id: reqBody.department_id, department_name: dept?.name ?? null,
      created_by_name: u.name, approved_by_name: null, counts, can_approve: can(scope, 'broadcasts.approve'),
    };
    S(scope)[`/v1/broadcasts/${id}`] = ok(detail);
    ((data.recipients[scope] ??= {})[id] = recs);
    list(scope, '/v1/broadcasts').unshift({ id, name: detail.name, status: 'draft', template_name: detail.template_name, template_language: detail.template_language, scheduled_at: detail.scheduled_at, created_at: detail.created_at, started_at: null, finished_at: null, office_name: detail.office_name, country_code: detail.country_code, created_by_name: u.name, counts: { total: counts.total, skipped: counts.skipped, sent: 0, delivered: 0, read: 0, failed: 0, replied: 0 } });
    return json(201, { id, recipients: recs.length, duplicates: dup, invalid_count: invalid.length, invalid: invalid.slice(0, 50), counts });
  }
  if ((r = /^\/v1\/broadcasts\/([^/]+)\/(submit|approve|reject|pause|resume|cancel)$/.exec(path))) {
    const id = r[1]!, what = r[2]!;
    const d = body(scope, `/v1/broadcasts/${id}`); if (!d) return notFound();
    const row = list(scope, '/v1/broadcasts').find((x) => x.id === id);
    const next = { submit: d.scheduled_at ? 'pending_approval' : 'pending_approval', approve: 'sending', reject: 'rejected', pause: 'paused', resume: 'sending', cancel: 'cancelled' }[what]!;
    if (what === 'approve' && d.scheduled_at && new Date(d.scheduled_at) > new Date()) d.status = 'approved'; else d.status = next;
    if (what === 'approve') { d.approved_by_name = u.name; d.approved_at = now(); if (d.status === 'sending') { d.started_at = now(); simulateSending(scope, id); } }
    if (what === 'reject') d.rejected_reason = reqBody?.reason ?? null;
    if (row) row.status = d.status;
    addAudit(scope, `broadcast.${what === 'submit' ? 'submitted' : what === 'approve' ? 'approved' : what === 'reject' ? 'rejected' : what + 'd'}`, { name: d.name });
    return ok({ ok: true, status: d.status });
  }

  // Chatbots
  if (path === '/v1/chatbots' && m === 'POST') {
    const id = uid();
    const company = tenantName(scope);
    const flow = { start: 'welcome', nodes: [
      { id: 'welcome', type: 'buttons', x: 40, y: 60, data: { text: `Welkom bij ${company}! Waarmee kunnen we u helpen?`, options: [{ id: 'info', title: 'Informatie', next: 'info' }, { id: 'agent', title: 'Medewerker', next: 'handover' }] } },
      { id: 'info', type: 'message', x: 380, y: 20, data: { text: 'Wij zijn open van maandag tot en met vrijdag, van 08:00 tot 16:30.' }, next: 'end' },
      { id: 'handover', type: 'handover', x: 380, y: 200, data: { text: 'Een ogenblik alstublieft, een collega helpt u zo.' } },
      { id: 'end', type: 'end', x: 700, y: 20, data: { text: 'Bedankt voor uw bericht!' } },
    ] };
    const bot = { id, tenant_id: me(scope)?.tenant?.id, office_id: myUser(scope).office_id ?? null, name: reqBody.name, phone_number_id: null, enabled: false, trigger: 'new_conversation', keywords: [], language: 'nl', flow, created_by: u.id, created_at: now(), updated_at: now() };
    S(scope)[`/v1/chatbots/${id}`] = ok(bot);
    const l = body(scope, '/v1/chatbots'); l?.data.unshift({ id, name: bot.name, phone_number_id: null, office_id: bot.office_id, office_name: null, enabled: false, trigger: bot.trigger, keywords: [], language: 'nl', updated_at: now(), steps: 4, chats_30d: 0, solved_30d: 0, handover_30d: 0 });
    return json(201, bot);
  }
  if ((r = /^\/v1\/chatbots\/([0-9a-f-]{36})$/.exec(path))) {
    const id = r[1]!;
    if (m === 'PUT') {
      const b = body(scope, path); if (!b) return notFound();
      Object.assign(b, reqBody, { updated_at: now() });
      const row = body(scope, '/v1/chatbots')?.data.find((x: any) => x.id === id);
      if (row) Object.assign(row, { name: b.name, enabled: b.enabled, trigger: b.trigger, language: b.language, updated_at: b.updated_at, steps: b.flow.nodes.length });
      addAudit(scope, 'chatbot.updated', { name: b.name });
      return ok(b);
    }
    if (m === 'DELETE') { const l = body(scope, '/v1/chatbots'); if (l) l.data = l.data.filter((x: any) => x.id !== id); return json(204, null); }
  }
  if ((r = /^\/v1\/chatbots\/([^/]+)\/simulate$/.exec(path))) {
    const bot = body(scope, `/v1/chatbots/${r[1]}`);
    const result = await step(reqBody.flow ?? bot.flow, reqBody.state ?? newState(), reqBody.input, {
      ai: async (_n, history) => {
        const last = (history.filter((h) => h.role === 'customer').pop()?.text ?? '').toLowerCase();
        if (/open|tijd|hours|laat/.test(last)) return { kind: 'reply', text: 'Wij zijn open van maandag t/m vrijdag van 08:00 tot 16:30 en op zaterdag van 08:00 tot 12:00.' };
        if (/groene kaart|green card/.test(last)) return { kind: 'reply', text: 'U kunt uw groene kaart ophalen aan de Grote Hofstraat 1-3, of wij mailen hem naar u. Wat heeft uw voorkeur?' };
        if (/betal|premie|pay/.test(last)) return { kind: 'reply', text: 'U kunt de premie betalen via bankoverschrijving naar Assuria N.V., of aan de kas aan de Grote Hofstraat.' };
        if (/medewerker|mens|agent|klacht/.test(last)) return { kind: 'handover', reason: 'Customer asked for a person' };
        return { kind: 'reply', text: '(Demo AI-assistent) Dank voor uw vraag. In de echte app beantwoordt Claude dit met de kennis die u in deze stap invult. Vraag bijvoorbeeld naar openingstijden of de groene kaart.' };
      },
      history: async () => reqBody.history ?? [],
      callApi: async () => ({ einddatum: '31-03-2027', saldo: 'SRD 0,00', status: 'actief' }),
      now: new Date('2026-12-09T14:00:00Z'), // a weekday morning in Paramaribo, so the office-hours step says open
      timezone: 'America/Paramaribo',
      contactName: u.name, flowToken: 'test', language: reqBody.language ?? bot?.language,
    });
    return ok(result);
  }

  // Messages (send test)
  if (path === '/v1/messages' && m === 'POST') {
    const msg = { id: uid(), direction: 'outbound', wa_message_id: null, contact_wa_id: String(reqBody.to ?? '').replace(/\D/g, ''), type: reqBody.type, payload: reqBody, status: 'sent', error: null, pricing_category: reqBody.type === 'template' ? 'utility' : 'service', client_reference: reqBody.client_reference ?? null, created_at: now() };
    (data.messages[scope] ??= []).unshift(msg);
    setTimeout(() => { msg.status = 'delivered'; }, 2000);
    return json(202, { id: msg.id, status: 'queued' });
  }

  // Team & departments
  if (path === '/v1/users' && m === 'POST') {
    const perms = body(scope, '/v1/permissions');
    const role = reqBody.role ?? 'company_user';
    const defaults: string[] = perms?.defaults?.[role] ?? [];
    const ov = reqBody.permissions ?? {};
    const user = { id: uid(), email: reqBody.email.toLowerCase(), name: reqBody.name, role, office_id: myUser(scope).office_id ?? reqBody.office_id ?? null, overrides: ov, locale: 'en', disabled_at: null, last_login_at: null, created_at: now(), department_ids: reqBody.department_ids ?? [], permissions: (perms?.permissions ?? []).filter((p: string) => (p in ov ? ov[p] : defaults.includes(p))) };
    list(scope, '/v1/users').push(user);
    addAudit(scope, 'user.created', { name: user.name, role });
    return json(201, { user, ...(reqBody.password ? {} : { password: 'Demo-' + Math.random().toString(36).slice(2, 10) }) });
  }
  if ((r = /^\/v1\/users\/([^/]+)$/.exec(path)) && m === 'PATCH') {
    const x = list(scope, '/v1/users').find((y) => y.id === r![1]); if (!x) return notFound();
    if (x.id === u.id) return json(400, { error: 'cannot_change_self' });
    if ('disabled' in reqBody) x.disabled_at = reqBody.disabled ? now() : null;
    if (reqBody.role) x.role = reqBody.role;
    if ('office_id' in reqBody) x.office_id = reqBody.office_id;
    if (reqBody.department_ids) x.department_ids = reqBody.department_ids;
    if (reqBody.permissions) {
      x.overrides = reqBody.permissions;
      const perms = body(scope, '/v1/permissions'); const defaults: string[] = perms?.defaults?.[x.role] ?? [];
      x.permissions = (perms?.permissions ?? []).filter((p: string) => (p in x.overrides ? x.overrides[p] : defaults.includes(p)));
    }
    addAudit(scope, reqBody.disabled === true ? 'user.disabled' : reqBody.disabled === false ? 'user.enabled' : 'user.updated', { name: x.name });
    return ok();
  }
  if (path === '/v1/departments' && m === 'POST') {
    const o = list(scope, '/v1/offices').find((x) => x.id === reqBody.office_id);
    const d = { id: uid(), name: reqBody.name, office_id: reqBody.office_id, office_name: o?.name, users: 0 };
    list(scope, '/v1/departments').push(d); if (o) o.departments++;
    addAudit(scope, 'department.created', { name: d.name });
    return json(201, d);
  }
  if ((r = /^\/v1\/departments\/([^/]+)$/.exec(path))) {
    const l = list(scope, '/v1/departments'); const i = l.findIndex((x) => x.id === r![1]);
    if (m === 'PATCH' && i >= 0) l[i].name = reqBody.name;
    if (m === 'DELETE' && i >= 0) { if (l[i].users > 0) return json(409, { error: 'department_in_use', message: 'Move the people in this department first.' }); l.splice(i, 1); }
    return m === 'DELETE' ? json(204, null) : ok();
  }

  // Offices & numbers
  if (path === '/v1/offices' && m === 'POST') {
    const plan = body(scope, '/v1/billing')?.plan;
    if (plan && !plan.multi_country && list(scope, '/v1/offices').length >= 1) return json(409, { error: 'plan_limit', message: `More offices need the Enterprise plan. Your plan is ${plan.name}.` });
    const o = { id: uid(), ...reqBody, created_at: now(), departments: 0, users: 0, phone_numbers: [], sent_this_month: 0 };
    list(scope, '/v1/offices').push(o);
    addAudit(scope, 'office.created', { name: o.name, country_code: o.country_code });
    return json(201, o);
  }
  if ((r = /^\/v1\/offices\/([^/]+)$/.exec(path))) {
    const l = list(scope, '/v1/offices'); const i = l.findIndex((x) => x.id === r![1]);
    if (m === 'DELETE') { if (i >= 0 && (l[i].phone_numbers.length || l[i].users)) return json(409, { error: 'office_in_use', message: 'Move this office\'s numbers and people first.' }); if (i >= 0) l.splice(i, 1); return json(204, null); }
    if (i >= 0) Object.assign(l[i], reqBody); return ok();
  }
  if ((r = /^\/v1\/phone-numbers\/(.+)$/.exec(path))) {
    for (const o of list(scope, '/v1/offices')) for (const n of o.phone_numbers) if (n.phone_number_id === decodeURIComponent(r[1]!)) Object.assign(n, reqBody);
    return ok();
  }
  if (path === '/v1/onboarding-link' || /^\/admin\/tenants\/[^/]+\/onboarding-link$/.test(path)) {
    return ok({ url: 'https://chatshout.lucelence.net/onboarding?token=demo', expires_in_days: 7 });
  }

  // API keys and webhook
  if (path === '/v1/api-keys' && m === 'POST') {
    const key = 'gw_live_' + Array.from({ length: 32 }, () => 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'[Math.floor(Math.random() * 56)]).join('');
    list(scope, '/v1/api-keys').unshift({ id: uid(), name: reqBody.name, prefix: key.slice(0, 12), scopes: ['messages:write', 'messages:read', 'templates:read'], last_used_at: null, revoked_at: null, created_at: now() });
    addAudit(scope, 'api_key.created', { name: reqBody.name });
    return json(201, { key });
  }
  if ((r = /^\/v1\/api-keys\/(.+)$/.exec(path)) && m === 'DELETE') {
    const k = list(scope, '/v1/api-keys').find((x) => x.id === r![1]); if (k) k.revoked_at = now(); return json(204, null);
  }
  if (path === '/v1/webhook-endpoint' && m === 'PUT') {
    S(scope)['/v1/webhook-endpoint'] = ok({ url: reqBody.url, enabled: reqBody.enabled ?? true, updated_at: now() });
    return ok({ url: reqBody.url, secret: 'whsec_' + Math.random().toString(36).slice(2, 18), enabled: true });
  }

  // Billing (company)
  if (path === '/v1/credit-requests' && m === 'POST') {
    const b = body(scope, '/v1/billing');
    const price = Math.round(reqBody.messages * (Number(b?.plan?.overage_cents ?? 10)) * 0.9);
    const req = { id: uid(), messages: reqBody.messages, price_cents: price, status: 'requested', note: reqBody.note ?? null, created_at: now() };
    if (b) (b.credit_requests ??= []).unshift(req);
    const ops = body('operator', '/admin/credit-requests');
    ops?.data.unshift({ ...req, tenant_id: me(scope)?.tenant?.id, tenant_name: tenantName(scope), requested_by_name: u.name, prepaid_balance: b?.tenant?.prepaid_balance ?? 0 });
    toast('Request sent. Sign in as the Lucelence admin to approve it under Invoices.');
    return json(201, req);
  }
  if (path === '/v1/billing' && m === 'PATCH') { const b = body(scope, '/v1/billing'); if (b) Object.assign(b.tenant, reqBody); return ok(); }

  // ---------- Lucelence admin ----------
  if (login === 'operator') {
    if (path === '/admin/tenants' && m === 'POST') {
      const id = uid();
      const plans = list('operator', '/admin/plans');
      const plan = plans.find((p) => p.id === reqBody.plan_id);
      const t = { id, name: reqBody.name, status: 'active', monthly_fee_cents: 0, per_message_fee_cents: '0.0000', currency: 'USD', billing_mode: reqBody.billing_mode ?? 'postpaid', prepaid_balance: 0, plan_name: plan?.name ?? null, phone_numbers: 0, sent: 0, inbound: 0, fees_cents: plan?.monthly_fee_cents ?? 0 };
      body('operator', '/admin/overview').tenants.push(t);
      S('operator')[`/admin/tenants/${id}`] = ok({ tenant: { ...t, created_at: now(), ai_agent: false, plan_id: reqBody.plan_id ?? null, chatbot_addon: false, billing_email: null, billing_address: null, messaging_provider: null, effective_provider: 'ycloud' }, phone_numbers: [], users: [], api_keys: [] });
      S('operator')[`/admin/tenants/${id}/usage`] = ok({ month: body('operator', '/admin/overview').month, metrics: {}, gateway_fees: { currency: 'USD', monthly_fee_cents: 0, messages_sent: 0, per_message_fee_cents: 0, message_fees_cents: 0, total_cents: plan?.monthly_fee_cents ?? 0, lines: plan ? [{ description: `${plan.name} plan`, quantity: 1, unit_cents: plan.monthly_fee_cents, amount_cents: plan.monthly_fee_cents }] : [] } });
      const office = reqBody.first_office ?? { name: 'Suriname', country_code: 'SR', languages: ['nl', 'en'] };
      const sc = `act:${id}`;
      S(sc)['/v1/overview'] = ok({ tenant: { id, name: t.name, status: 'active', currency: 'USD' }, phone_numbers: [], daily: [], month: {}, recent: [] });
      S(sc)['/v1/offices'] = ok({ data: [{ id: uid(), ...office, billing: 'group', created_at: now(), departments: 0, users: 0, phone_numbers: [], sent_this_month: 0 }] });
      S(sc)['/v1/permissions'] = body('sandra', '/v1/permissions') ? ok(body('sandra', '/v1/permissions')) : ok({});
      S(sc)['/v1/billing'] = ok({ tenant: { name: t.name, currency: 'USD', billing_mode: t.billing_mode, chatbot_addon: false, ai_agent: false, prepaid_balance: 0, billing_email: null, billing_address: null }, plan: plan ?? null, month: body('operator', '/admin/overview').month, usage: { sent: 0, chatbots_on: 0, chatbot_limit: plan?.max_chatbots ?? null, offices: 1, numbers: 0 }, estimate: [], credit_requests: [] });
      return json(201, { id, ...t });
    }
    if ((r = /^\/admin\/tenants\/([^/]+)$/.exec(path)) && m === 'PATCH') {
      const d = body('operator', path); const row = body('operator', '/admin/overview').tenants.find((x: any) => x.id === r![1]);
      for (const x of [d?.tenant, row]) if (x) Object.assign(x, reqBody);
      return ok(d?.tenant);
    }
    if ((r = /^\/admin\/tenants\/([^/]+)\/billing$/.exec(path))) {
      const d = body('operator', `/admin/tenants/${r[1]}`); const row = body('operator', '/admin/overview').tenants.find((x: any) => x.id === r![1]);
      const plans = list('operator', '/admin/plans');
      if (d) {
        if (reqBody.plan_id) { d.tenant.plan_id = reqBody.plan_id; if (row) row.plan_name = plans.find((p) => p.id === reqBody.plan_id)?.name; }
        for (const k of ['billing_mode', 'chatbot_addon', 'ai_agent', 'billing_email', 'billing_address']) if (k in reqBody) d.tenant[k] = reqBody[k];
        if (reqBody.adjust_balance) { d.tenant.prepaid_balance += reqBody.adjust_balance; if (row) row.prepaid_balance = d.tenant.prepaid_balance; }
      }
      return ok();
    }
    if ((r = /^\/admin\/tenants\/([^/]+)\/users$/.exec(path))) {
      const d = body('operator', `/admin/tenants/${r[1]}`);
      const user = { id: uid(), email: reqBody.email.toLowerCase(), name: reqBody.name, role: reqBody.role ?? 'company_admin', disabled_at: null, last_login_at: null };
      d?.users.push(user);
      return json(201, { user, ...(reqBody.password ? {} : { password: 'Demo-' + Math.random().toString(36).slice(2, 10) }) });
    }
    if ((r = /^\/admin\/tenants\/([^/]+)\/ycloud\/sync-numbers$/.exec(path))) return ok({ synced: body('operator', `/admin/tenants/${r[1]}`)?.phone_numbers.length ?? 0 });
    if ((r = /^\/admin\/credit-requests\/([^/]+)\/(approve|reject)$/.exec(path))) {
      const l = list('operator', '/admin/credit-requests'); const c = l.find((x) => x.id === r![1]); if (!c) return notFound();
      c.status = r[2] === 'approve' ? 'approved' : 'rejected'; c.decided_at = now();
      if (reqBody?.price_cents) c.price_cents = reqBody.price_cents;
      if (c.status === 'approved') {
        const d = body('operator', `/admin/tenants/${c.tenant_id}`); if (d) d.tenant.prepaid_balance += c.messages;
        const row = body('operator', '/admin/overview').tenants.find((x: any) => x.id === c.tenant_id); if (row) row.prepaid_balance += c.messages;
        for (const sc of Object.keys(data.scopes)) { const b = body(sc, '/v1/billing'); if (b?.tenant && b.tenant.name === c.tenant_name) { b.tenant.prepaid_balance += c.messages; const cr = b.credit_requests?.find((x: any) => x.id === c.id); if (cr) cr.status = 'approved'; } }
        toast(`${c.messages.toLocaleString()} messages added to ${c.tenant_name}. In the live app a bundle invoice is made too.`);
      }
      return ok(c);
    }
    if ((r = /^\/admin\/invoices\/([^/]+)$/.exec(path)) && m === 'PATCH') {
      const inv = body('operator', `/admin/invoices/${r[1]}`); if (inv) { inv.status = reqBody.status; if (reqBody.status === 'paid') inv.paid_at = now(); }
      for (const p of Object.keys(S('operator')).filter((p) => p.startsWith('/admin/invoices?') || p === '/admin/invoices')) {
        const row = body('operator', p).data.find((x: any) => x.id === r![1]); if (row) { row.status = reqBody.status; if (reqBody.status === 'paid') row.paid_at = now(); }
      }
      return ok(inv);
    }
    if (path === '/admin/invoices/generate') { toast('Demo: invoices for that month were already made.'); return ok({ made: 0 }); }
    if ((r = /^\/admin\/plans\/([^/]+)$/.exec(path))) {
      const p = list('operator', '/admin/plans').find((x) => x.id === r![1]); if (p) Object.assign(p, reqBody); return ok(p);
    }
    if ((r = /^\/admin\/api-keys\/(.+)$/.exec(path))) return json(204, null);
  }

  toast('Demo: this action is not simulated.');
  return ok();
}

let tick: number | undefined;
function simulateSending(scope: string, id: string) {
  const d = body(scope, `/v1/broadcasts/${id}`); const row = list(scope, '/v1/broadcasts').find((x) => x.id === id);
  const rec = data.recipients[scope]?.[id] ?? [];
  clearInterval(tick);
  tick = window.setInterval(() => {
    if (!d || d.status !== 'sending') return;
    const c = d.counts; const batch = Math.max(1, Math.ceil(c.total / 12));
    const n = Math.min(batch, c.pending);
    c.pending -= n; c.read += Math.round(n * 0.55); c.delivered += Math.round(n * 0.33); c.sent += n - Math.round(n * 0.55) - Math.round(n * 0.33);
    for (const x of rec.filter((x) => x.status === 'pending').slice(0, Math.ceil((n / Math.max(c.total, 1)) * rec.length) + 1)) x.status = Math.random() < 0.6 ? 'read' : 'delivered';
    if (c.pending <= 0) { d.status = 'done'; d.finished_at = now(); clearInterval(tick); }
    if (row) Object.assign(row, { status: d.status, counts: { ...row.counts, sent: c.sent, delivered: c.delivered, read: c.read } });
  }, 2500);
}

// ---- install ----
export function installMock() {
  const realFetch = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, 'https://demo.chatshout.local');
    if (!/^\/(v1|admin|auth)\//.test(url.pathname)) return realFetch(input as any, init);
    const headers: Record<string, string> = {};
    new Headers(init.headers ?? {}).forEach((v, k) => (headers[k.toLowerCase()] = v));
    const reqBody = typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
    await new Promise((r) => setTimeout(r, 60 + Math.random() * 120));
    let res: Res;
    try {
      res = await route((init.method ?? 'GET').toUpperCase(), url, headers, reqBody);
    } catch (e) {
      console.error('[demo]', e);
      res = json(500, { error: 'demo_error', message: 'The demo could not do this step.' });
    }
    if (res.status === 204) return new Response(null, { status: 204 });
    const isText = typeof res.body === 'string';
    return new Response(isText ? res.body : JSON.stringify(structuredClone(res.body)), { status: res.status, headers: { 'content-type': isText ? 'text/csv' : 'application/json' } });
  };
}

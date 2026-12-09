const B = 'http://localhost:3000';
const out = { captured_at: new Date().toISOString(), scopes: {} };
async function login(email) {
  const r = await fetch(B + '/auth/login', { method: 'POST', headers: { 'content-type': 'application/json', 'X-Requested-With': 'gateway' }, body: JSON.stringify({ email, password: 'demo-password-123' }) });
  return r.headers.get('set-cookie').split(';')[0];
}
function client(cookie, tenant) {
  return async (path) => {
    const r = await fetch(B + path, { headers: { cookie, 'X-Requested-With': 'gateway', ...(tenant ? { 'X-Tenant-Id': tenant } : {}) } });
    const txt = await r.text();
    let body; try { body = JSON.parse(txt); } catch { body = txt; }
    return { status: r.status, body };
  };
}
const iso = (d) => d.toISOString().slice(0, 10);
function presets() {
  const now = new Date(); const res = [];
  for (const n of [7, 30, 90]) res.push({ from: iso(new Date(Date.now() - (n - 1) * 86400000)), to: iso(now) });
  res.push({ from: iso(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))), to: iso(now) });
  res.push({ from: iso(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1))), to: iso(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0))) });
  return res;
}
async function crawlTenant(get, scope) {
  const S = (out.scopes[scope] = {});
  const put = async (p) => { const r = await get(p); S[p] = r; return r.body; };
  const me = await put('/auth/me');
  for (const p of ['/v1/overview', '/v1/members', '/v1/saved-replies', '/v1/broadcasts', '/v1/chatbots', '/v1/messages?limit=100', '/v1/departments', '/v1/offices', '/v1/users', '/v1/permissions', '/v1/audit?limit=50', '/v1/api-keys', '/v1/webhook-endpoint', '/v1/billing', '/v1/invoices']) await put(p);
  for (const d of S['/v1/messages?limit=100'].body?.data ? [] : []) void d;
  // all conversations (status=all) for the mock to filter
  const all = await put('/v1/conversations?view=all&status=all&limit=200');
  for (const c of all?.data ?? []) await put(`/v1/conversations/${c.id}`);
  for (const b of S['/v1/broadcasts'].body?.data ?? []) {
    await put(`/v1/broadcasts/${b.id}`);
    for (const st of ['read', 'delivered', 'sent', 'failed', 'skipped', 'pending']) await put(`/v1/broadcasts/${b.id}?status=${st}`);
  }
  for (const b of S['/v1/chatbots'].body?.data ?? []) await put(`/v1/chatbots/${b.id}`);
  for (const i of S['/v1/invoices'].body?.data ?? []) await put(`/v1/invoices/${i.id}`);
  const offices = S['/v1/offices'].body?.data ?? [];
  for (const r of presets()) {
    await put(`/v1/reports?from=${r.from}&to=${r.to}`);
    if (!me.user.office_id) for (const o of offices) await put(`/v1/reports?from=${r.from}&to=${r.to}&office_id=${o.id}`);
  }
  // more messages filters
  for (const f of ['direction=inbound', 'direction=outbound', 'status=failed', 'status=read', 'status=delivered', 'status=sent', 'status=received']) await put(`/v1/messages?limit=100&${f}`);
}
const users = { operator: 'marlon@lucelence.net', sandra: 'sandra@assuria.sr', ravi: 'ravi@assuria.gy', priya: 'priya@assuria.sr', roy: 'roy@assuria.sr', jerry: 'jerry@parasco.sr', sharon: 'ict@finabank.sr' };
for (const [scope, email] of Object.entries(users)) {
  const cookie = await login(email);
  if (scope !== 'operator') { await crawlTenant(client(cookie), scope); continue; }
  const get = client(cookie);
  const S = (out.scopes.operator = {});
  const put = async (p) => { const r = await get(p); S[p] = r; return r.body; };
  await put('/auth/me');
  const ov = await put('/admin/overview');
  await put('/admin/plans'); await put('/admin/credit-requests');
  for (const st of ['', '?status=draft', '?status=sent', '?status=paid', '?status=void']) await put('/admin/invoices' + st);
  for (const i of S['/admin/invoices'].body.data) await put(`/admin/invoices/${i.id}`);
  for (const t of ov.tenants) {
    await put(`/admin/tenants/${t.id}`); await put(`/admin/tenants/${t.id}/usage`);
    await crawlTenant(client(cookie, t.id), 'act:' + t.id);
  }
}
const fs = await import('node:fs');
fs.writeFileSync('/home/user/demo/fixtures.json', JSON.stringify(out));
for (const [s, v] of Object.entries(out.scopes)) {
  const bad = Object.entries(v).filter(([, r]) => r.status >= 400).map(([p, r]) => `${r.status} ${p}`);
  console.log(s, Object.keys(v).length, 'paths; errors:', bad.slice(0, 12).join(' | '));
}
console.log('bytes', JSON.stringify(out).length);

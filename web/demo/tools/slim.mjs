import fs from 'node:fs';
const f = JSON.parse(fs.readFileSync('/home/user/demo/fixtures.json', 'utf8'));
const out = { captured_at: f.captured_at, scopes: {}, alias: {}, messages: {}, recipients: {} };
const tenantOf = (s) => f.scopes[s]['/auth/me'].body.user.tenant_id;
for (const s of ['sandra', 'jerry', 'sharon']) out.alias['act:' + tenantOf(s)] = s;
for (const [scope, paths] of Object.entries(f.scopes)) {
  if (out.alias[scope]) continue;
  const S = (out.scopes[scope] = {}); const msgs = new Map(); const rec = {};
  for (const [p, r] of Object.entries(paths)) {
    if (p.startsWith('/v1/messages?')) { for (const m of r.body?.data ?? []) msgs.set(m.id, m); continue; }
    const bm = /^\/v1\/broadcasts\/([0-9a-f-]{36})(\?status=(\w+))?$/.exec(p);
    if (bm && r.status === 200) {
      const list = (rec[bm[1]] ??= new Map());
      const per = {};
      for (const x of r.body.recipients) { per[x.status] = (per[x.status] ?? 0) + 1; if (per[x.status] <= 25) list.set(x.wa_id, x); }
      if (bm[2]) continue;
      S[p] = { status: 200, body: { ...r.body, recipients: [] } };
      continue;
    }
    S[p] = r;
  }
  if (msgs.size) out.messages[scope] = [...msgs.values()].sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 200);
  out.recipients[scope] = Object.fromEntries(Object.entries(rec).map(([k, v]) => [k, [...v.values()]]));
}
fs.mkdirSync('/home/user/whatsapp-gateway/web/demo', { recursive: true });
fs.writeFileSync('/home/user/whatsapp-gateway/web/demo/fixtures.json', JSON.stringify(out));
console.log('slim bytes', JSON.stringify(out).length, Object.keys(out.scopes));

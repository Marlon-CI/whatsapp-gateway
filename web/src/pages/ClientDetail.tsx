import { useEffect, useState } from 'react';
import { api, dateTime, money, ROLE_LABEL, setActAs } from '../api';
import { useApi } from '../hooks';
import { Card, Empty, ErrorNote, Field, Loading, OneTimeSecret, PageHeader, Stat, StatusBadge, useSubmit } from '../ui';
import { t as tr } from '../i18n';

interface Detail {
  tenant: { id: string; name: string; status: string; monthly_fee_cents: number; per_message_fee_cents: string; currency: string; created_at: string; ai_agent?: boolean };
  phone_numbers: { phone_number_id: string; display_phone: string | null; verified_name: string | null; is_default: boolean; created_at: string }[];
  users: { id: string; email: string; name: string; role: string; disabled_at: string | null; last_login_at: string | null }[];
  api_keys: { id: string; name: string; prefix: string; last_used_at: string | null; revoked_at: string | null; created_at: string }[];
}
interface Usage {
  metrics: Record<string, number>;
  gateway_fees: { currency: string; total_cents: number; message_fees_cents: number };
}

export function ClientDetail({ id }: { id: string }) {
  const { data, error, loading, reload } = useApi<Detail>(`/admin/tenants/${id}`);
  const usage = useApi<Usage>(`/admin/tenants/${id}/usage`);
  if (loading && !data) return <Loading />;
  if (error || !data) return <ErrorNote error={error} />;
  const t = data.tenant;
  const m = usage.data?.metrics ?? {};
  return (
    <>
      <p><a href="#/clients">← All clients</a></p>
      <PageHeader
        title={t.name}
        sub={`Client since ${new Date(t.created_at).toLocaleDateString()}`}
        action={
          <span className="row-actions">
            <StatusBadge status={t.status} />
            <button
              className="btn btn-primary"
              onClick={() => {
                setActAs({ id: t.id, name: t.name });
                window.location.hash = '#/team';
                window.location.reload();
              }}
            >
              {tr('Open company dashboard')}
            </button>
          </span>
        }
      />
      <div className="stats">
        <Stat label="Sent this month" value={(m.sent ?? 0).toLocaleString()} />
        <Stat label="Received" value={(m.inbound ?? 0).toLocaleString()} />
        <Stat label="Failed" value={(m.failed ?? 0).toLocaleString()} />
        <Stat label="Fees so far" value={usage.data ? money(usage.data.gateway_fees.total_cents, usage.data.gateway_fees.currency) : '—'} />
      </div>
      <div className="grid-2">
        <Onboarding id={t.id} numbers={data.phone_numbers} />
        <Settings tenant={t} onSaved={reload} />
      </div>
      <Logins id={t.id} users={data.users} onChange={reload} />
      <Card title="API keys">
        {!data.api_keys.length ? <Empty>The client has not created API keys yet.</Empty> : (
          <table className="table">
            <thead><tr><th>Name</th><th>Key</th><th>Last used</th><th>Status</th></tr></thead>
            <tbody>{data.api_keys.map((k) => (
              <tr key={k.id} className={k.revoked_at ? 'dim' : ''}><td>{k.name}</td><td><code>{k.prefix}…</code></td><td>{dateTime(k.last_used_at)}</td><td>{k.revoked_at ? 'revoked' : 'active'}</td></tr>
            ))}</tbody>
          </table>
        )}
      </Card>
    </>
  );
}

function Onboarding({ id, numbers }: { id: string; numbers: Detail['phone_numbers'] }) {
  const [link, setLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const make = useSubmit(async () => setLink((await api<{ url: string }>(`/admin/tenants/${id}/onboarding-link`, { method: 'POST' })).url));
  return (
    <Card title="WhatsApp numbers">
      {!numbers.length ? <Empty>No number connected yet.</Empty> : (
        <ul className="list">{numbers.map((p) => (
          <li key={p.phone_number_id}><strong>{p.display_phone ?? p.phone_number_id}</strong> <span className="muted">{p.verified_name}</span> {p.is_default && <span className="badge badge-neutral">default</span>}</li>
        ))}</ul>
      )}
      <p className="muted small">Send the client a link to connect a number through Meta. Links work for 7 days.</p>
      {link ? (
        <div className="secret-row">
          <code className="truncate">{link}</code>
          <button className="btn btn-small" onClick={async () => { await navigator.clipboard.writeText(link); setCopied(true); }}>{copied ? 'Copied' : 'Copy link'}</button>
        </div>
      ) : (
        <button className="btn" disabled={make.busy} onClick={() => void make.submit()}>Create onboarding link</button>
      )}
      <ErrorNote error={make.error} />
    </Card>
  );
}

function Settings({ tenant, onSaved }: { tenant: Detail['tenant']; onSaved: () => void }) {
  const [f, setF] = useState({ name: '', monthly: '', perMessage: '', status: 'active', ai: false });
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    setF({ name: tenant.name, monthly: (tenant.monthly_fee_cents / 100).toFixed(2), perMessage: String(Number(tenant.per_message_fee_cents) / 100), status: tenant.status, ai: !!tenant.ai_agent });
  }, [tenant]);
  const { busy, error, submit } = useSubmit(async () => {
    if (f.status === 'suspended' && tenant.status !== 'suspended' && !window.confirm('Suspend this client? Their API keys and logins stop working.')) return;
    await api(`/admin/tenants/${tenant.id}`, {
      method: 'PATCH',
      body: { name: f.name, status: f.status, ai_agent: f.ai, monthly_fee_cents: Math.round(Number(f.monthly) * 100), per_message_fee_cents: Number(f.perMessage) * 100 },
    });
    setSaved(true);
    onSaved();
  });
  return (
    <Card title="Plan and status">
      <form className="form" onSubmit={submit}>
        <Field label="Name"><input value={f.name} onChange={(e) => { setF({ ...f, name: e.target.value }); setSaved(false); }} required /></Field>
        <div className="row">
          <Field label={`Monthly fee (${tenant.currency})`}><input type="number" min="0" step="0.01" value={f.monthly} onChange={(e) => { setF({ ...f, monthly: e.target.value }); setSaved(false); }} /></Field>
          <Field label="Per sent message"><input type="number" min="0" step="0.0001" value={f.perMessage} onChange={(e) => { setF({ ...f, perMessage: e.target.value }); setSaved(false); }} /></Field>
        </div>
        <Field label="Status">
          <select value={f.status} onChange={(e) => { setF({ ...f, status: e.target.value }); setSaved(false); }}>
            <option value="active">Active</option>
            <option value="suspended">Suspended</option>
          </select>
        </Field>
        <label className="check">
          <input type="checkbox" checked={f.ai} onChange={(e) => { setF({ ...f, ai: e.target.checked }); setSaved(false); }} />
          <span><strong>AI agent add-on</strong><span className="muted small"> Chatbot AI steps answer with Claude. Billed per AI answer (counted as ai_answers).</span></span>
        </label>
        <ErrorNote error={error} />
        {saved && <p className="note note-ok" role="status">Saved.</p>}
        <button className="btn btn-primary" disabled={busy}>Save</button>
      </form>
    </Card>
  );
}

function Logins({ id, users, onChange }: { id: string; users: Detail['users']; onChange: () => void }) {
  const [f, setF] = useState({ name: '', email: '' });
  const [created, setCreated] = useState<{ email: string; password: string } | null>(null);
  const add = useSubmit(async () => {
    const r = await api<{ user: { email: string }; password?: string }>(`/admin/tenants/${id}/users`, { method: 'POST', body: { ...f, role: 'company_admin' } });
    if (r.password) setCreated({ email: r.user.email, password: r.password });
    setF({ name: '', email: '' });
    onChange();
  });
  return (
    <Card title="Dashboard logins">
      {created && <OneTimeSecret label={`Temporary password for ${created.email}`} value={created.password} onDone={() => setCreated(null)} />}
      {users.length > 0 && (
        <table className="table">
          <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Last sign-in</th></tr></thead>
          <tbody>{users.map((u) => (
            <tr key={u.id} className={u.disabled_at ? 'dim' : ''}><td>{u.name}</td><td>{u.email}</td><td>{tr(ROLE_LABEL[u.role as keyof typeof ROLE_LABEL] ?? u.role)}</td><td>{dateTime(u.last_login_at)}</td></tr>
          ))}</tbody>
        </table>
      )}
      <form className="row" onSubmit={add.submit}>
        <Field label="Owner name"><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required /></Field>
        <Field label="Email"><input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} required /></Field>
        <div className="field-end"><button className="btn btn-primary" disabled={add.busy}>Add owner login</button></div>
      </form>
      <ErrorNote error={add.error} />
    </Card>
  );
}

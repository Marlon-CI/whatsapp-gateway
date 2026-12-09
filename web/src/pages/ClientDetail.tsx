import { useEffect, useState } from 'react';
import { api, dateTime, money, ROLE_LABEL, setActAs } from '../api';
import { useApi } from '../hooks';
import { Card, Empty, ErrorNote, Field, Loading, OneTimeSecret, PageHeader, Stat, StatusBadge, useSubmit } from '../ui';
import { t as tr } from '../i18n';

interface Detail {
  tenant: { id: string; name: string; status: string; monthly_fee_cents: number; per_message_fee_cents: string; currency: string; created_at: string; ai_agent?: boolean; plan_id: string | null; billing_mode: 'postpaid' | 'prepaid'; chatbot_addon: boolean; prepaid_balance: number; messaging_provider: 'meta' | 'ycloud' | null; effective_provider: 'meta' | 'ycloud' };
  phone_numbers: { phone_number_id: string; display_phone: string | null; verified_name: string | null; is_default: boolean; created_at: string; provider: 'meta' | 'ycloud' }[];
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
        <Onboarding id={t.id} numbers={data.phone_numbers} provider={t.effective_provider} onSynced={reload} />
        <Settings tenant={t} onSaved={reload} />
      </div>
      <ClientBilling tenant={t} onSaved={() => { reload(); void usage.reload(); }} />
      <ClientAi id={t.id} />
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

function Onboarding({ id, numbers, provider, onSynced }: { id: string; numbers: Detail['phone_numbers']; provider: 'meta' | 'ycloud'; onSynced: () => void }) {
  const [link, setLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [synced, setSynced] = useState<number | null>(null);
  const make = useSubmit(async () => setLink((await api<{ url: string }>(`/admin/tenants/${id}/onboarding-link`, { method: 'POST' })).url));
  const sync = useSubmit(async () => {
    setSynced((await api<{ synced: number }>(`/admin/tenants/${id}/ycloud/sync-numbers`, { method: 'POST' })).synced);
    onSynced();
  });
  return (
    <Card title="WhatsApp numbers">
      {!numbers.length ? <Empty>No number connected yet.</Empty> : (
        <ul className="list">{numbers.map((p) => (
          <li key={p.phone_number_id}>
            <strong>{p.display_phone ?? p.phone_number_id}</strong> <span className="muted">{p.verified_name}</span>{' '}
            {p.is_default && <span className="badge badge-neutral">default</span>}{' '}
            <span className="badge badge-neutral">{p.provider === 'ycloud' ? 'via YCloud' : 'Meta direct'}</span>
          </li>
        ))}</ul>
      )}
      <p className="muted small">
        {provider === 'ycloud'
          ? 'Send the client a link. It opens a ChatShout signup page, then Meta. Meta’s charges are paid from the YCloud balance and passed on in the invoice. Links work for 7 days.'
          : 'Send the client a link to connect a number through Meta. Links work for 7 days.'}
      </p>
      {link ? (
        <div className="secret-row">
          <code className="truncate">{link}</code>
          <button className="btn btn-small" onClick={async () => { await navigator.clipboard.writeText(link); setCopied(true); }}>{copied ? 'Copied' : 'Copy link'}</button>
        </div>
      ) : (
        <button className="btn" disabled={make.busy} onClick={() => void make.submit()}>Create onboarding link</button>
      )}
      {provider === 'ycloud' && (
        <p>
          <button className="btn btn-small" disabled={sync.busy} onClick={() => void sync.submit()}>Sync numbers from YCloud</button>
          {synced !== null && <span className="muted small"> {synced} number{synced === 1 ? '' : 's'} found.</span>}
        </p>
      )}
      <ErrorNote error={make.error ?? sync.error} />
    </Card>
  );
}

function Settings({ tenant, onSaved }: { tenant: Detail['tenant']; onSaved: () => void }) {
  const [f, setF] = useState({ name: '', status: 'active', ai: false, provider: '' as '' | 'meta' | 'ycloud' });
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    setF({ name: tenant.name, status: tenant.status, ai: !!tenant.ai_agent, provider: tenant.messaging_provider ?? '' });
  }, [tenant]);
  const { busy, error, submit } = useSubmit(async () => {
    if (f.status === 'suspended' && tenant.status !== 'suspended' && !window.confirm('Suspend this client? Their API keys and logins stop working.')) return;
    await api(`/admin/tenants/${tenant.id}`, {
      method: 'PATCH',
      body: { name: f.name, status: f.status, ai_agent: f.ai, messaging_provider: f.provider || null },
    });
    setSaved(true);
    onSaved();
  });
  return (
    <Card title="Settings">
      <form className="form" onSubmit={submit}>
        <Field label="Name"><input value={f.name} onChange={(e) => { setF({ ...f, name: e.target.value }); setSaved(false); }} required /></Field>
        <Field label="Status">
          <select value={f.status} onChange={(e) => { setF({ ...f, status: e.target.value }); setSaved(false); }}>
            <option value="active">Active</option>
            <option value="suspended">Suspended</option>
          </select>
        </Field>
        <Field label="WhatsApp backend" hint="With YCloud, Meta’s charges are paid from the YCloud balance and put on the client’s invoice. Used when the client connects a new number; numbers already connected keep their backend.">
          <select value={f.provider} onChange={(e) => { setF({ ...f, provider: e.target.value as '' | 'meta' | 'ycloud' }); setSaved(false); }}>
            <option value="">Platform default</option>
            <option value="ycloud">YCloud (Lucelence pays Meta)</option>
            <option value="meta">Meta direct (client pays Meta)</option>
          </select>
        </Field>
        <label className="check">
          <input type="checkbox" checked={f.ai} onChange={(e) => { setF({ ...f, ai: e.target.checked }); setSaved(false); }} />
          <span><strong>AI agent add-on</strong><span className="muted small"> Chatbot AI steps answer with Claude. Monthly add-on fee with AI replies included; prices under AI agent below.</span></span>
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

function ClientBilling({ tenant, onSaved }: { tenant: Detail['tenant']; onSaved: () => void }) {
  const plans = useApi<{ data: { id: string; name: string; monthly_fee_cents: number; max_chatbots: number | null; chatbot_addon_cents: number; active: boolean }[] }>('/admin/plans');
  const [f, setF] = useState({ plan: '', mode: 'postpaid', addon: false, adjust: '' });
  const [saved, setSaved] = useState(false);
  useEffect(() => setF({ plan: tenant.plan_id ?? '', mode: tenant.billing_mode, addon: tenant.chatbot_addon, adjust: '' }), [tenant]);
  const plan = plans.data?.data.find((p) => p.id === f.plan);
  const { busy, error, submit } = useSubmit(async () => {
    const adjust = Number(f.adjust || 0);
    if (adjust && !window.confirm(`${adjust > 0 ? 'Add' : 'Take off'} ${Math.abs(adjust).toLocaleString()} prepaid messages?`)) return;
    await api(`/admin/tenants/${tenant.id}/billing`, {
      method: 'PATCH',
      body: { plan_id: f.plan || null, billing_mode: f.mode, chatbot_addon: f.addon, ...(adjust ? { prepaid_adjust: adjust } : {}) },
    });
    setSaved(true);
    onSaved();
  });
  const ch = (p: Partial<typeof f>) => { setF({ ...f, ...p }); setSaved(false); };
  return (
    <Card title="Plan and billing">
      <form className="form" onSubmit={submit}>
        <div className="row align-start">
          <Field label="Plan">
            <select value={f.plan} onChange={(e) => ch({ plan: e.target.value })}>
              <option value="">No plan (no invoices)</option>
              {plans.data?.data.filter((p) => p.active || p.id === tenant.plan_id).map((p) => <option key={p.id} value={p.id}>{p.name} ({money(p.monthly_fee_cents)} a month)</option>)}
            </select>
          </Field>
          <Field label="Pays" hint={f.mode === 'prepaid' ? 'Sending stops when the bundle is used up.' : 'One invoice after each month.'}>
            <select value={f.mode} onChange={(e) => ch({ mode: e.target.value })}>
              <option value="postpaid">Monthly afterwards</option>
              <option value="prepaid">In advance (bundles)</option>
            </select>
          </Field>
        </div>
        {plan && plan.max_chatbots === 0 && (
          <label className="check">
            <input type="checkbox" checked={f.addon} onChange={(e) => ch({ addon: e.target.checked })} />
            <span><strong>Chatbot builder add-on</strong><span className="muted small"> {money(plan.chatbot_addon_cents)} a month</span></span>
          </label>
        )}
        {f.mode === 'prepaid' && (
          <div className="row align-start">
            <Field label="Prepaid messages left"><input value={tenant.prepaid_balance.toLocaleString()} readOnly /></Field>
            <Field label="Correct the balance" hint="Plus to add, minus to take off. Bundles paid for are added from Invoices."><input type="number" step="1" value={f.adjust} onChange={(e) => ch({ adjust: e.target.value })} placeholder="0" /></Field>
          </div>
        )}
        <ErrorNote error={error} />
        {saved && <p className="note note-ok" role="status">Saved.</p>}
        <div className="row-actions">
          <button className="btn btn-primary" disabled={busy}>Save</button>
          <a className="btn btn-ghost" href={`#/invoices`}>Invoices</a>
        </div>
      </form>
    </Card>
  );
}

interface AiDetail {
  ai_agent: boolean;
  own_key: { last4: string; status: 'ok' | 'failed'; error: string | null; failed_at: string | null; updated_at: string } | null;
  prices: { addon_cents: number; included: number; answer_cents: number; own_addon_cents: number; own_answer_cents: number; limit: number | null };
  custom: { addon_cents: number | null; included: number | null; answer_cents: number | null; own_addon_cents: number | null; own_answer_cents: number | null; limit: number | null };
  usage: { answers: number; own_answers: number; handovers: number; calls: number; limit_hit: number; cost_microusd: number };
}

/** Lucelence admin: the client's AI use and cost this month, special AI prices, and its own Claude key. */
function ClientAi({ id }: { id: string }) {
  const { data, error, loading, reload } = useApi<AiDetail>(`/admin/tenants/${id}/ai`);
  const blank = { addon: '', included: '', answer: '', ownAddon: '', own: '', limit: '' };
  const [f, setF] = useState(blank);
  const [saved, setSaved] = useState(false);
  const dollars = (cents: number | null) => (cents === null ? '' : String(cents / 100));
  useEffect(() => {
    if (!data) return;
    const c = data.custom;
    setF({ addon: dollars(c.addon_cents), included: c.included === null ? '' : String(c.included), answer: dollars(c.answer_cents), ownAddon: dollars(c.own_addon_cents), own: dollars(c.own_answer_cents), limit: c.limit === null ? '' : String(c.limit) });
  }, [data]);
  const cents = (v: string) => (v === '' ? null : Math.round(Number(v) * 10000) / 100);
  const whole = (v: string) => (v === '' ? null : Number(v));
  const save = useSubmit(async () => {
    await api(`/admin/tenants/${id}/billing`, {
      method: 'PATCH',
      body: { ai_custom: { addon_cents: whole(f.addon) === null ? null : Math.round(Number(f.addon) * 100), included: whole(f.included), answer_cents: cents(f.answer), own_addon_cents: whole(f.ownAddon) === null ? null : Math.round(Number(f.ownAddon) * 100), own_answer_cents: cents(f.own), limit: whole(f.limit) } },
    });
    setSaved(true);
    void reload();
  });
  const removeKey = useSubmit(async () => {
    if (!window.confirm('Remove the client’s own AI key? Their AI steps then run on Lucelence’s key, with the normal add-on prices.')) return;
    await api(`/admin/tenants/${id}/ai-key`, { method: 'DELETE' });
    void reload();
  });
  if (loading && !data) return <Card title="AI agent"><Loading /></Card>;
  if (error || !data) return <Card title="AI agent"><ErrorNote error={error} /></Card>;
  const p = data.prices;
  const u = data.usage;
  const ch = (k: keyof typeof blank) => (e: React.ChangeEvent<HTMLInputElement>) => { setF({ ...f, [k]: e.target.value }); setSaved(false); };
  return (
    <Card title="AI agent">
      {!data.ai_agent && <p className="note note-info">The AI agent add-on is off for this client. Switch it on under Settings.</p>}
      <div className="stats">
        <Stat label="AI replies this month" value={(u.answers + u.own_answers).toLocaleString()} hint={data.own_key ? 'On the client’s own key' : `${p.included.toLocaleString()} included`} />
        <Stat label="Hand-overs (free)" value={u.handovers.toLocaleString()} />
        <Stat label="Anthropic cost to Lucelence" value={`$${(u.cost_microusd / 1_000_000).toFixed(2)}`} hint={data.own_key ? 'The client pays Anthropic itself' : 'Lucelence’s key, this month'} />
        <Stat label="Monthly limit" value={p.limit === null ? 'None' : `${u.calls.toLocaleString()} / ${p.limit.toLocaleString()}`} hint={u.limit_hit ? `Reached: ${u.limit_hit} AI steps went to the inbox` : undefined} />
      </div>
      <h3 className="small">Client’s own AI key</h3>
      {!data.own_key ? <p className="muted small">None. The client’s IT person or company admin can add one under API &amp; webhooks.</p> : (
        <div className="row-actions">
          <span><code>sk-ant-…{data.own_key.last4}</code> <StatusBadge status={data.own_key.status === 'ok' ? 'active' : 'failed'} /></span>
          {data.own_key.error && <span className="muted small">{data.own_key.error}</span>}
          <button type="button" className="btn btn-small btn-danger" disabled={removeKey.busy} onClick={() => void removeKey.submit()}>Remove key</button>
        </div>
      )}
      <h3 className="small">Special AI prices for this client</h3>
      <p className="muted small">Leave a field empty to use the plan’s price (shown in grey).</p>
      <form className="form compact" onSubmit={save.submit}>
        <div className="row">
          <Field label="Add-on per month ($)"><input type="number" min="0" step="0.01" value={f.addon} onChange={ch('addon')} placeholder={data.custom.addon_cents === null ? `Plan: ${p.addon_cents / 100}` : ''} /></Field>
          <Field label="AI replies included"><input type="number" min="0" step="1" value={f.included} onChange={ch('included')} placeholder={data.custom.included === null ? `Plan: ${p.included}` : ''} /></Field>
          <Field label="Each extra AI reply ($)"><input type="number" min="0" step="0.001" value={f.answer} onChange={ch('answer')} placeholder={data.custom.answer_cents === null ? `Plan: ${p.answer_cents / 100}` : ''} /></Field>
        </div>
        <div className="row">
          <Field label="Add-on with own AI ($)"><input type="number" min="0" step="0.01" value={f.ownAddon} onChange={ch('ownAddon')} placeholder={data.custom.own_addon_cents === null ? `Plan: ${p.own_addon_cents / 100}` : ''} /></Field>
          <Field label="Each AI reply with own AI ($)"><input type="number" min="0" step="0.001" value={f.own} onChange={ch('own')} placeholder={data.custom.own_answer_cents === null ? `Plan: ${p.own_answer_cents / 100}` : ''} /></Field>
          <Field label="AI limit a month"><input type="number" min="0" step="1" value={f.limit} onChange={ch('limit')} placeholder={data.custom.limit === null ? (p.limit === null ? 'Plan: no limit' : `Plan: ${p.limit}`) : ''} /></Field>
        </div>
        <ErrorNote error={save.error ?? removeKey.error} />
        {saved && <p className="note note-ok" role="status">Saved. Counts from the next invoice.</p>}
        <button className="btn btn-primary" disabled={save.busy}>Save AI prices</button>
      </form>
    </Card>
  );
}

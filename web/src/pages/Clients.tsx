import { useState } from 'react';
import { api, money } from '../api';
import { useApi } from '../hooks';
import { Card, Empty, ErrorNote, Field, Loading, PageHeader, Stat, StatusBadge, useSubmit } from '../ui';
import { t } from '../i18n';

interface Row {
  id: string;
  name: string;
  status: string;
  monthly_fee_cents: number;
  per_message_fee_cents: string;
  currency: string;
  plan_name: string | null;
  billing_mode: 'postpaid' | 'prepaid';
  prepaid_balance: number;
  fees_cents: number;
  phone_numbers: number;
  sent: number;
  inbound: number;
}

export function Clients() {
  const { data, error, loading, reload } = useApi<{ month: string; tenants: Row[]; estimated_revenue_cents: number }>('/admin/overview');
  const balance = useApi<{ configured: boolean; amount?: number; currency?: string; low?: boolean; threshold?: number; error?: string; message?: string }>('/admin/ycloud/balance');
  const [adding, setAdding] = useState(false);
  const active = data?.tenants.filter((t) => t.status === 'active') ?? [];
  return (
    <>
      <PageHeader title={t('Clients')} sub="Everyone using the gateway, with this month's activity" action={<button className="btn btn-primary" onClick={() => setAdding(true)}>New client</button>} />
      {adding && <NewClient onClose={() => setAdding(false)} onDone={(id) => { window.location.hash = `#/clients/${id}`; void reload(); }} />}
      {data && (
        <div className="stats">
          <Stat label="Active clients" value={active.length} />
          <Stat label="Connected numbers" value={data.tenants.reduce((s, t) => s + t.phone_numbers, 0)} />
          <Stat label="Messages sent this month" value={data.tenants.reduce((s, t) => s + t.sent, 0).toLocaleString()} />
          <Stat label="Expected fees this month" value={money(data.estimated_revenue_cents)} hint="What this month's invoices would be today" />
          {balance.data?.configured && (
            <Stat
              label="YCloud balance"
              value={balance.data.amount !== undefined ? money(Math.round(balance.data.amount * 100)) : '—'}
              hint="Prepaid balance that pays Meta's charges for clients on YCloud"
            />
          )}
        </div>
      )}
      {balance.data?.low && (
        <p className="note note-warn" role="alert">
          The YCloud balance is below {money(Math.round((balance.data.threshold ?? 0) * 100))}. Top it up in the YCloud console: when it runs out, clients on YCloud cannot send WhatsApp messages.
        </p>
      )}
      {balance.data?.error && <p className="note note-error" role="alert">Could not read the YCloud balance: {balance.data.message}</p>}
      <Card>
        <ErrorNote error={error} />
        {loading && !data ? <Loading /> : !data?.tenants.length ? <Empty>No clients yet. Create the first one.</Empty> : (
          <table className="table clickable">
            <thead><tr><th>Client</th><th>Status</th><th>Plan</th><th className="right">Numbers</th><th className="right">Sent</th><th className="right">Received</th><th className="right">Fees so far</th></tr></thead>
            <tbody>
              {data.tenants.map((t) => (
                <tr key={t.id} onClick={() => (window.location.hash = `#/clients/${t.id}`)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && (window.location.hash = `#/clients/${t.id}`)}>
                  <td><strong>{t.name}</strong></td>
                  <td><StatusBadge status={t.status} /></td>
                  <td>{t.plan_name ?? <span className="muted">none</span>}{t.billing_mode === 'prepaid' && <span className="muted small"> · prepaid, {t.prepaid_balance.toLocaleString()} left</span>}</td>
                  <td className="right">{t.phone_numbers}</td>
                  <td className="right">{t.sent.toLocaleString()}</td>
                  <td className="right">{t.inbound.toLocaleString()}</td>
                  <td className="right">{money(t.fees_cents, t.currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </>
  );
}

function NewClient({ onClose, onDone }: { onClose: () => void; onDone: (id: string) => void }) {
  const plans = useApi<{ data: { id: string; name: string; monthly_fee_cents: number; active: boolean }[] }>('/admin/plans');
  const [f, setF] = useState({ name: '', plan: '', mode: 'postpaid', currency: 'USD' });
  const { busy, error, submit } = useSubmit(async () => {
    const t = await api<{ id: string }>('/admin/tenants', {
      method: 'POST',
      body: {
        name: f.name,
        currency: f.currency,
        billing_mode: f.mode,
        ...(f.plan ? { plan_id: f.plan } : {}),
      },
    });
    onDone(t.id);
  });
  return (
    <Card title="New client" action={<button className="btn btn-ghost btn-small" onClick={onClose}>Cancel</button>}>
      <form className="row" onSubmit={submit}>
        <Field label="Name"><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required /></Field>
        <Field label="Plan">
          <select value={f.plan} onChange={(e) => setF({ ...f, plan: e.target.value })} required>
            <option value="">Choose…</option>
            {plans.data?.data.filter((p) => p.active).map((p) => <option key={p.id} value={p.id}>{p.name} ({money(p.monthly_fee_cents)})</option>)}
          </select>
        </Field>
        <Field label="Pays">
          <select value={f.mode} onChange={(e) => setF({ ...f, mode: e.target.value })}>
            <option value="postpaid">Monthly afterwards</option>
            <option value="prepaid">In advance (bundles)</option>
          </select>
        </Field>
        <Field label="Currency"><select value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value })}><option>USD</option></select></Field>
        <div className="field-end"><button className="btn btn-primary" disabled={busy}>Create</button></div>
      </form>
      <ErrorNote error={error} />
    </Card>
  );
}

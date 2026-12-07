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
  phone_numbers: number;
  sent: number;
  inbound: number;
}

export function Clients() {
  const { data, error, loading, reload } = useApi<{ month: string; tenants: Row[]; estimated_revenue_cents: number }>('/admin/overview');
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
          <Stat label="Expected fees this month" value={money(data.estimated_revenue_cents)} hint="Monthly fees plus per-message fees so far" />
        </div>
      )}
      <Card>
        <ErrorNote error={error} />
        {loading && !data ? <Loading /> : !data?.tenants.length ? <Empty>No clients yet. Create the first one.</Empty> : (
          <table className="table clickable">
            <thead><tr><th>Client</th><th>Status</th><th className="right">Numbers</th><th className="right">Sent</th><th className="right">Received</th><th className="right">Fees so far</th></tr></thead>
            <tbody>
              {data.tenants.map((t) => (
                <tr key={t.id} onClick={() => (window.location.hash = `#/clients/${t.id}`)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && (window.location.hash = `#/clients/${t.id}`)}>
                  <td><strong>{t.name}</strong></td>
                  <td><StatusBadge status={t.status} /></td>
                  <td className="right">{t.phone_numbers}</td>
                  <td className="right">{t.sent.toLocaleString()}</td>
                  <td className="right">{t.inbound.toLocaleString()}</td>
                  <td className="right">{money(t.monthly_fee_cents + Math.round(t.sent * Number(t.per_message_fee_cents)), t.currency)}</td>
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
  const [f, setF] = useState({ name: '', monthly: '', perMessage: '', currency: 'USD' });
  const { busy, error, submit } = useSubmit(async () => {
    const t = await api<{ id: string }>('/admin/tenants', {
      method: 'POST',
      body: {
        name: f.name,
        currency: f.currency,
        monthly_fee_cents: Math.round(Number(f.monthly || 0) * 100),
        per_message_fee_cents: Number(f.perMessage || 0) * 100,
      },
    });
    onDone(t.id);
  });
  return (
    <Card title="New client" action={<button className="btn btn-ghost btn-small" onClick={onClose}>Cancel</button>}>
      <form className="row" onSubmit={submit}>
        <Field label="Name"><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required /></Field>
        <Field label="Monthly fee"><input type="number" min="0" step="0.01" value={f.monthly} onChange={(e) => setF({ ...f, monthly: e.target.value })} placeholder="100.00" /></Field>
        <Field label="Fee per sent message"><input type="number" min="0" step="0.0001" value={f.perMessage} onChange={(e) => setF({ ...f, perMessage: e.target.value })} placeholder="0.01" /></Field>
        <Field label="Currency"><select value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value })}><option>USD</option><option>EUR</option><option>SRD</option></select></Field>
        <div className="field-end"><button className="btn btn-primary" disabled={busy}>Create</button></div>
      </form>
      <ErrorNote error={error} />
    </Card>
  );
}

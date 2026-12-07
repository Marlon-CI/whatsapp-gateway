import { useState } from 'react';
import { api, dateTime, money } from '../api';
import { useApi } from '../hooks';
import { Card, Empty, ErrorNote, Field, Loading, PageHeader, StatusBadge, useSubmit } from '../ui';
import { t } from '../i18n';
import { InvoiceView } from './Invoice';

interface Row { id: string; number: string; kind: string; period_start: string | null; status: string; currency: string; total_cents: number; issued_at: string | null; created_at: string; tenant_name: string; office_name: string | null; tenant_id: string }
interface Credit { id: string; tenant_name: string; messages: number; price_cents: number; status: string; created_at: string; requested_by_name: string | null; prepaid_balance: number; note: string | null }

/** Lucelence admin: bundle requests to approve, and every invoice (make, send, mark paid). */
export function AdminInvoices({ sub }: { sub?: string[] }) {
  if (sub?.[0]) return <AdminInvoice id={sub[0]} />;
  return (
    <>
      <PageHeader title={t('Invoices')} sub={t('Drafts are made on the 1st of each month at 06:00 Suriname time. Check them, then send.')} />
      <CreditRequests />
      <InvoiceList />
    </>
  );
}

function AdminInvoice({ id }: { id: string }) {
  const [key, setKey] = useState(0);
  const inv = useApi<{ status: string }>(`/admin/invoices/${id}?k=${key}`);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const set = async (status: string) => {
    if (status === 'void' && !window.confirm(t('Void this invoice? It stays in the list as void.'))) return;
    setBusy(true);
    setErr(null);
    try {
      await api(`/admin/invoices/${id}`, { method: 'PATCH', body: { status } });
      setKey(key + 1);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const s = inv.data?.status;
  return (
    <>
      <div className="no-print invoice-actions">
        {s === 'draft' && <button className="btn btn-primary btn-small" disabled={busy} onClick={() => void set('sent')}>{t('Mark as sent')}</button>}
        {s === 'sent' && <button className="btn btn-primary btn-small" disabled={busy} onClick={() => void set('paid')}>{t('Mark as paid')}</button>}
        {(s === 'draft' || s === 'sent') && <button className="btn btn-ghost btn-small" disabled={busy} onClick={() => void set('void')}>{t('Void')}</button>}
      </div>
      <ErrorNote error={err} />
      <InvoiceView key={key} path={`/admin/invoices/${id}`} back="#/invoices" />
    </>
  );
}

function CreditRequests() {
  const { data, reload } = useApi<{ data: Credit[] }>('/admin/credit-requests');
  const [price, setPrice] = useState<Record<string, string>>({});
  const [err, setErr] = useState<string | null>(null);
  const decide = async (r: Credit, approve: boolean) => {
    setErr(null);
    try {
      if (approve) {
        const p = price[r.id];
        await api(`/admin/credit-requests/${r.id}/approve`, { method: 'POST', body: p ? { price_cents: Math.round(Number(p) * 100) } : {} });
      } else {
        if (!window.confirm(t('Reject this request?'))) return;
        await api(`/admin/credit-requests/${r.id}/reject`, { method: 'POST', body: {} });
      }
      reload();
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const open = data?.data.filter((r) => r.status === 'requested') ?? [];
  const done = data?.data.filter((r) => r.status !== 'requested').slice(0, 10) ?? [];
  return (
    <Card title={t('Bundle requests')}>
      <p className="muted small">{t('Prepaid clients ask for message bundles. Approve once payment is in: the messages are added and a paid bundle invoice is made.')}</p>
      {!open.length ? <Empty>{t('No requests waiting.')}</Empty> : (
        <table className="table">
          <thead><tr><th>{t('Client')}</th><th className="right">{t('Messages')}</th><th className="right">{t('Price')}</th><th>{t('Requested')}</th><th className="right">{t('Balance now')}</th><th /></tr></thead>
          <tbody>{open.map((r) => (
            <tr key={r.id}>
              <td><strong>{r.tenant_name}</strong>{r.requested_by_name && <div className="muted small">{r.requested_by_name}</div>}</td>
              <td className="right num">{r.messages.toLocaleString()}</td>
              <td className="right">
                <input className="input-price" type="number" min="0" step="0.01" aria-label={t('Price ($)')} placeholder={String(r.price_cents / 100)} value={price[r.id] ?? ''} onChange={(e) => setPrice({ ...price, [r.id]: e.target.value })} />
              </td>
              <td>{dateTime(r.created_at)}</td>
              <td className="right num">{r.prepaid_balance.toLocaleString()}</td>
              <td><div className="invoice-actions">
                <button className="btn btn-primary btn-small" onClick={() => void decide(r, true)}>{t('Paid, approve')}</button>
                <button className="btn btn-ghost btn-small" onClick={() => void decide(r, false)}>{t('Reject')}</button>
              </div></td>
            </tr>
          ))}</tbody>
        </table>
      )}
      <ErrorNote error={err} />
      {done.length > 0 && (
        <details>
          <summary className="small">{t('Recent decisions')}</summary>
          <table className="table small">
            <tbody>{done.map((r) => <tr key={r.id}><td>{r.tenant_name}</td><td className="right num">{r.messages.toLocaleString()}</td><td className="right num">{money(r.price_cents)}</td><td><StatusBadge status={r.status} /></td></tr>)}</tbody>
          </table>
        </details>
      )}
    </Card>
  );
}

function InvoiceList() {
  const [status, setStatus] = useState('');
  const { data, error, loading, reload } = useApi<{ data: Row[]; last_month: string }>(`/admin/invoices${status ? `?status=${status}` : ''}`);
  const [month, setMonth] = useState('');
  const [made, setMade] = useState<number | null>(null);
  const gen = useSubmit(async () => {
    const r = await api<{ made: number }>('/admin/invoices/generate', { method: 'POST', body: { month: month || data!.last_month } });
    setMade(r.made);
    reload();
  });
  const totals = (data?.data ?? []).reduce<Record<string, number>>((a, r) => ((a[r.status] = (a[r.status] ?? 0) + r.total_cents), a), {});
  return (
    <Card title={t('All invoices')}>
      <div className="filters">
        <div className="segmented" role="group" aria-label={t('Status')}>
          {[['', 'All'], ['draft', 'Draft'], ['sent', 'Sent'], ['paid', 'Paid'], ['void', 'Void']].map(([k, l]) => (
            <button key={k} type="button" className={status === k ? 'on' : ''} aria-pressed={status === k} onClick={() => setStatus(k!)}>{t(l!)}</button>
          ))}
        </div>
        <form className="inline-form" onSubmit={gen.submit}>
          <Field label={t('Make drafts for')}>
            <input type="month" value={month || data?.last_month || ''} max={data?.last_month} onChange={(e) => setMonth(e.target.value)} />
          </Field>
          <button className="btn" disabled={gen.busy || !data}>{t('Make drafts')}</button>
        </form>
      </div>
      <ErrorNote error={gen.error} />
      {made !== null && <p className="note note-ok" role="status">{made ? t('{n} draft invoices made.', { n: made }) : t('Every client already has an invoice for that month.')}</p>}
      {!status && data && data.data.length > 0 && (
        <p className="muted small">
          {t('Open (sent)')}: <strong>{money(totals.sent ?? 0)}</strong> · {t('Drafts')}: {money(totals.draft ?? 0)} · {t('Paid')}: {money(totals.paid ?? 0)}
        </p>
      )}
      {loading && !data ? <Loading /> : error ? <ErrorNote error={error} /> : !data!.data.length ? <Empty>{t('No invoices.')}</Empty> : (
        <table className="table">
          <thead><tr><th>{t('Number')}</th><th>{t('Client')}</th><th>{t('For')}</th><th className="right">{t('Amount')}</th><th>{t('Status')}</th></tr></thead>
          <tbody>{data!.data.map((r) => (
            <tr key={r.id}>
              <td><a href={`#/invoices/${r.id}`}>{r.number}</a></td>
              <td>{r.tenant_name}{r.office_name ? <span className="muted"> · {r.office_name}</span> : ''}</td>
              <td>{r.kind === 'bundle' ? t('Message bundle') : r.period_start!.slice(0, 7)}</td>
              <td className="right num">{money(r.total_cents, r.currency)}</td>
              <td><StatusBadge status={r.status} /></td>
            </tr>
          ))}</tbody>
        </table>
      )}
    </Card>
  );
}

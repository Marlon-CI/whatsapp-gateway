import { money } from '../api';
import { useApi } from '../hooks';
import { ErrorNote, Loading, StatusBadge } from '../ui';
import { t } from '../i18n';

export interface InvoiceLine { description: string; quantity: number; unit_cents: number; amount_cents: number }
export interface InvoiceFull {
  id: string;
  number: string;
  kind: 'monthly' | 'bundle';
  meta_charges_on_invoice?: boolean;
  status: string;
  currency: string;
  period_start: string | null;
  period_end: string | null;
  issued_at: string | null;
  due_at: string | null;
  paid_at: string | null;
  created_at: string;
  lines: InvoiceLine[];
  total_cents: number;
  tenant_name: string;
  office_name: string | null;
  billing_address: string | null;
  billing_email: string | null;
}

const day = (s: string | null) => (s ? new Date(s).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' }) : '—');
/** Unit prices can have fractions of a cent (e.g. $0.085 a message). */
export const unit = (cents: number, currency: string) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency, minimumFractionDigits: 2, maximumFractionDigits: 4 }).format(cents / 100);

/** A printable invoice. "Print" uses the browser, which can also save it as PDF. */
export function InvoiceView({ path, back }: { path: string; back: string }) {
  const { data: inv, error, loading } = useApi<InvoiceFull>(path);
  if (loading && !inv) return <Loading />;
  if (error || !inv) return <ErrorNote error={error} />;
  return (
    <>
      <div className="no-print invoice-actions">
        <a href={back}>← {t('Back')}</a>
        <button className="btn btn-primary btn-small" onClick={() => window.print()}>{t('Print or save as PDF')}</button>
      </div>
      <article className="invoice">
        <header className="invoice-head">
          <div>
            <img src="/app/lucelence.png" alt="Lucelence Solutions" className="invoice-logo" />
            <p className="small muted">Lucelence N.V. · Paramaribo, Suriname</p>
          </div>
          <div className="right">
            <h1>{t('Invoice')}</h1>
            <p className="invoice-no">{inv.number}</p>
            <StatusBadge status={inv.status} />
          </div>
        </header>
        <div className="invoice-meta">
          <div>
            <span className="field-label">{t('Billed to')}</span>
            <strong>{inv.tenant_name}{inv.office_name ? ` · ${inv.office_name}` : ''}</strong>
            {inv.billing_address && <span className="pre">{inv.billing_address}</span>}
            {inv.billing_email && <span>{inv.billing_email}</span>}
          </div>
          <dl className="kv">
            <dt>{t('For')}</dt>
            <dd>{inv.kind === 'bundle' ? t('Prepaid message bundle') : `${day(inv.period_start)} – ${day(inv.period_end)}`}</dd>
            <dt>{t('Invoice date')}</dt><dd>{day(inv.issued_at ?? inv.created_at)}</dd>
            <dt>{t('Due')}</dt><dd>{day(inv.due_at)}</dd>
            {inv.paid_at && <><dt>{t('Paid')}</dt><dd>{day(inv.paid_at)}</dd></>}
          </dl>
        </div>
        <table className="table invoice-lines">
          <thead><tr><th>{t('Description')}</th><th className="right">{t('Quantity')}</th><th className="right">{t('Price')}</th><th className="right">{t('Amount')}</th></tr></thead>
          <tbody>
            {inv.lines.map((l, i) => l.amount_cents === 0 && l.unit_cents === 0 ? (
              <tr key={i} className="muted"><td colSpan={4}>{l.description}</td></tr>
            ) : (
              <tr key={i}>
                <td>{l.description}</td>
                <td className="right num">{l.quantity.toLocaleString()}</td>
                <td className="right num">{unit(l.unit_cents, inv.currency)}</td>
                <td className="right num">{money(l.amount_cents, inv.currency)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot><tr><th colSpan={3} className="right">{t('Total')}</th><th className="right num">{money(inv.total_cents, inv.currency)}</th></tr></tfoot>
        </table>
        <p className="small muted">
          {inv.kind === 'bundle' ? null : inv.meta_charges_on_invoice
            ? t('Meta’s charges for your WhatsApp messages are included in this invoice.')
            : t("WhatsApp's own conversation charges are billed to you directly by Meta and are not part of this invoice.")}
        </p>
      </article>
    </>
  );
}

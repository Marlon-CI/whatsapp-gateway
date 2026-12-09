import { useEffect, useState } from 'react';
import { api, dateTime, money } from '../api';
import { useApi } from '../hooks';
import { Card, Empty, ErrorNote, Field, Loading, PageHeader, Stat, StatusBadge, useSubmit } from '../ui';
import { Meter } from '../Chart';
import { t } from '../i18n';
import { InvoiceView, unit, type InvoiceLine } from './Invoice';

interface Plan {
  name: string;
  monthly_fee_cents: number;
  included_messages: number;
  overage_cents: string;
  max_chatbots: number | null;
  multi_country: boolean;
  included_offices: number;
  included_numbers: number;
}
interface BillingData {
  tenant: { name: string; currency: string; billing_mode: 'postpaid' | 'prepaid'; chatbot_addon: boolean; ai_agent: boolean; prepaid_balance: number; billing_email: string | null; billing_address: string | null };
  plan: Plan | null;
  month: string;
  office_scope?: { own_invoice: boolean } | null;
  meta_charges_on_invoice?: boolean;
  usage: {
    sent: number; chatbots_on: number; chatbot_limit: number | null; offices: number; numbers: number;
    ai: null | { answers: number; own_answers: number; handovers: number; calls: number; own_key: boolean; addon_cents: number; included: number; answer_cents: number; own_addon_cents: number; own_answer_cents: number; limit: number | null };
  };
  estimate: { office_name: string | null; lines: InvoiceLine[]; total_cents: number }[];
  credit_requests: { id: string; messages: number; price_cents: number; status: string; created_at: string; requested_by_name: string | null }[];
  bundles: { messages: number; price_cents: number }[];
}
interface InvoiceRow { id: string; number: string; kind: string; period_start: string | null; status: string; currency: string; total_cents: number; issued_at: string | null; office_name: string | null }

export function Billing({ sub }: { sub?: string[] }) {
  if (sub?.[0] === 'invoice' && sub[1]) return <InvoiceView path={`/v1/invoices/${sub[1]}`} back="#/billing" />;
  return <BillingHome />;
}

function BillingHome() {
  const { data, error, loading, reload } = useApi<BillingData>('/v1/billing');
  const invoices = useApi<{ data: InvoiceRow[] }>('/v1/invoices');
  if (loading && !data) return <Loading />;
  if (error || !data) return <ErrorNote error={error} />;
  const { plan, usage, tenant: tn } = data;
  const cur = tn.currency;
  const monthName = new Date(`${data.month}-01T00:00:00`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  const estimateTotal = data.estimate.reduce((a, e) => a + e.total_cents, 0);
  const prepaid = tn.billing_mode === 'prepaid';

  return (
    <>
      <PageHeader title={t('Billing')} sub={t('Your plan, this month so far, and your invoices.')} />
      {data.office_scope && !data.office_scope.own_invoice && <p className="note note-info">{t('Your office is on the group invoice. Your group admin sees the bill.')}</p>}
      <div className="stats">
        <Stat label={t('Plan')} value={plan?.name ?? t('No plan yet')} hint={plan ? t('{fee} a month', { fee: money(plan.monthly_fee_cents, cur) }) : undefined} />
        <Stat label={t('Sent in {month}', { month: monthName })} value={usage.sent.toLocaleString()} />
        {prepaid ? (
          <Stat label={t('Prepaid messages left')} value={tn.prepaid_balance.toLocaleString()} hint={tn.prepaid_balance + Math.max(0, (plan?.included_messages ?? 0) - usage.sent) < 200 ? t('Running low: request a bundle below.') : plan && usage.sent < plan.included_messages ? t('Used after your {n} included messages this month.', { n: plan.included_messages.toLocaleString() }) : undefined} />
        ) : data.office_scope && !data.office_scope.own_invoice ? null : (
          <Stat label={t('Estimate this month')} value={money(estimateTotal, cur)} hint={t('Final amount on your invoice after the month ends.')} />
        )}
      </div>

      <div className="grid-2">
        <Card title={t('Your plan')}>
          {!plan ? <Empty>{t('Lucelence has not set a plan for your company yet.')}</Empty> : (
            <>
              <div className="meters">
                <Meter label={t('Messages included this month')} used={Math.min(usage.sent, plan.included_messages)} limit={plan.included_messages} />
                <Meter label={t('Chatbots switched on')} used={usage.chatbots_on} limit={usage.chatbot_limit} />
                <Meter label={t('Offices')} used={usage.offices} limit={plan.multi_country ? null : 1} />
                <Meter label={t('WhatsApp numbers')} used={usage.numbers} limit={null} />
                {usage.ai && !usage.ai.own_key && <Meter label={t('AI replies included this month')} used={Math.min(usage.ai.answers, usage.ai.included)} limit={usage.ai.included} />}
                {usage.ai?.own_key && <Meter label={t('AI replies this month (your own AI account)')} used={usage.ai.own_answers} limit={null} />}
              </div>
              <ul className="list small">
                <li>{prepaid ? t('{n} messages included each month, then from your bundle ({price} a message)', { n: plan.included_messages.toLocaleString(), price: unit(Number(plan.overage_cents), cur) }) : t('{n} messages included, then {price} a message', { n: plan.included_messages.toLocaleString(), price: unit(Number(plan.overage_cents), cur) })}</li>
                <li>{plan.max_chatbots === null ? t('Unlimited chatbots') : tn.chatbot_addon ? t('Chatbot builder add-on active') : t('{n} chatbots', { n: plan.max_chatbots })}</li>
                <li>{plan.multi_country ? t('Offices in more countries') : t('One office')}</li>
                {usage.ai && (usage.ai.own_key
                  ? <li>{t('AI agent add-on with your own AI account: {fee} a month, plus {price} per AI reply', { fee: money(usage.ai.own_addon_cents, cur), price: unit(usage.ai.own_answer_cents, cur) })}</li>
                  : <li>{t('AI agent add-on: {fee} a month, {n} AI replies included, then {price} per AI reply', { fee: money(usage.ai.addon_cents, cur), n: usage.ai.included.toLocaleString(), price: unit(usage.ai.answer_cents, cur) })}</li>)}
                {usage.ai && <li>{t('When the AI hands a chat to a colleague, that is not billed.')}</li>}
              </ul>
              <p className="muted small">{t('To change your plan, contact your Lucelence account manager.')}</p>
            </>
          )}
        </Card>
        {prepaid ? <Bundles data={data} onDone={reload} /> : (
          <Card title={t('Estimate for {month}', { month: monthName })}>
            {data.estimate.map((e, i) => (
              <div key={i}>
                {data.estimate.length > 1 && <h3 className="small">{e.office_name ? t('Office {name} (own invoice)', { name: e.office_name }) : t('Group invoice')}</h3>}
                <table className="table">
                  <tbody>{e.lines.map((l, k) => <tr key={k}><td>{l.description}</td><td className="right num">{money(l.amount_cents, cur)}</td></tr>)}</tbody>
                  <tfoot><tr><th>{t('Total so far')}</th><th className="right num">{money(e.total_cents, cur)}</th></tr></tfoot>
                </table>
              </div>
            ))}
            <p className="muted small">
              {data.meta_charges_on_invoice
                ? t('Meta’s charges for your WhatsApp messages are included in this invoice.')
                : t("WhatsApp's own conversation charges are billed to you directly by Meta.")}
            </p>
          </Card>
        )}
      </div>

      <Card title={t('Invoices')}>
        {!invoices.data?.data.length ? <Empty>{t('No invoices yet. Your first invoice comes after your first full month.')}</Empty> : (
          <table className="table">
            <thead><tr><th>{t('Number')}</th><th>{t('For')}</th><th>{t('Date')}</th><th className="right">{t('Amount')}</th><th>{t('Status')}</th></tr></thead>
            <tbody>
              {invoices.data.data.map((i) => (
                <tr key={i.id}>
                  <td><a href={`#/billing/invoice/${i.id}`}>{i.number}</a></td>
                  <td>{i.kind === 'bundle' ? t('Message bundle') : new Date(`${i.period_start!.slice(0, 10)}T12:00:00`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}{i.office_name ? ` · ${i.office_name}` : ''}</td>
                  <td>{i.issued_at ? new Date(i.issued_at).toLocaleDateString() : '—'}</td>
                  <td className="right num">{money(i.total_cents, i.currency)}</td>
                  <td><StatusBadge status={i.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      <Details tenant={tn} onSaved={reload} />
    </>
  );
}

function Bundles({ data, onDone }: { data: BillingData; onDone: () => void }) {
  const [pick, setPick] = useState<number>(data.bundles[0]?.messages ?? 1000);
  const open = data.credit_requests.find((r) => r.status === 'requested');
  const cur = data.tenant.currency;
  const { busy, error, submit } = useSubmit(async () => {
    await api('/v1/credit-requests', { method: 'POST', body: { messages: pick } });
    onDone();
  });
  return (
    <Card title={t('Message bundles')}>
      <p className="muted small">{t('Your company pays in advance. Pick a bundle; Lucelence sends the invoice and adds the messages once it is paid.')}</p>
      {open ? (
        <p className="note note-info" role="status">{t('Your request for {n} messages is waiting for Lucelence.', { n: open.messages.toLocaleString() })}</p>
      ) : (
        <form className="form" onSubmit={submit}>
          <div className="bundle-grid" role="radiogroup" aria-label={t('Bundle')}>
            {data.bundles.map((b) => (
              <label key={b.messages} className={`bundle${pick === b.messages ? ' on' : ''}`}>
                <input type="radio" name="bundle" className="sr-only" checked={pick === b.messages} onChange={() => setPick(b.messages)} />
                <strong>{b.messages.toLocaleString()}</strong>
                <span className="small">{t('messages')}</span>
                <span className="num">{money(b.price_cents, cur)}</span>
              </label>
            ))}
          </div>
          <ErrorNote error={error} />
          <button className="btn btn-primary" disabled={busy}>{t('Request bundle')}</button>
        </form>
      )}
      {data.credit_requests.length > 0 && (
        <table className="table small">
          <thead><tr><th>{t('Requested')}</th><th className="right">{t('Messages')}</th><th className="right">{t('Price')}</th><th>{t('Status')}</th></tr></thead>
          <tbody>{data.credit_requests.map((r) => (
            <tr key={r.id}><td>{dateTime(r.created_at)}</td><td className="right num">{r.messages.toLocaleString()}</td><td className="right num">{money(r.price_cents, cur)}</td><td><StatusBadge status={r.status} /></td></tr>
          ))}</tbody>
        </table>
      )}
    </Card>
  );
}

function Details({ tenant, onSaved }: { tenant: BillingData['tenant']; onSaved: () => void }) {
  const [f, setF] = useState({ email: '', address: '' });
  const [saved, setSaved] = useState(false);
  useEffect(() => setF({ email: tenant.billing_email ?? '', address: tenant.billing_address ?? '' }), [tenant]);
  const { busy, error, submit } = useSubmit(async () => {
    await api('/v1/billing', { method: 'PATCH', body: { billing_email: f.email || null, billing_address: f.address || null } });
    setSaved(true);
    onSaved();
  });
  return (
    <Card title={t('Invoice details')}>
      <form className="form" onSubmit={submit}>
        <div className="grid-2 align-start">
          <Field label={t('Invoices go to')}><input type="email" value={f.email} onChange={(e) => { setF({ ...f, email: e.target.value }); setSaved(false); }} placeholder="finance@company.sr" /></Field>
          <Field label={t('Address on the invoice')}><textarea rows={3} value={f.address} onChange={(e) => { setF({ ...f, address: e.target.value }); setSaved(false); }} /></Field>
        </div>
        <ErrorNote error={error} />
        {saved && <p className="note note-ok" role="status">{t('Saved.')}</p>}
        <div><button className="btn" disabled={busy}>{t('Save')}</button></div>
      </form>
    </Card>
  );
}

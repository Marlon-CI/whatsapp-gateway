import { useEffect, useState } from 'react';
import { api, money } from '../api';
import { useApi } from '../hooks';
import { Card, ErrorNote, Field, Loading, PageHeader, useSubmit } from '../ui';
import { t } from '../i18n';
import { unit } from './Invoice';

export interface PlanRow {
  id: string;
  code: string;
  name: string;
  monthly_fee_cents: number;
  included_messages: number;
  overage_cents: string;
  max_chatbots: number | null;
  chatbots_per_office?: boolean;
  addon_chatbots: number;
  chatbot_addon_cents: number;
  multi_country: boolean;
  included_offices: number;
  extra_office_cents: number;
  included_numbers: number;
  extra_number_cents: number;
  ai_answer_cents: string;
  ai_addon_cents: number;
  ai_included_answers: number;
  ai_own_addon_cents: number;
  ai_own_answer_cents: string;
  ai_monthly_limit: number | null;
  active: boolean;
}

/** Lucelence admin: the price list. Changes apply to the next invoices of every company on the plan. */
export function Plans() {
  const { data, error, loading, reload } = useApi<{ data: PlanRow[] }>('/admin/plans');
  if (loading && !data) return <Loading />;
  if (error || !data) return <ErrorNote error={error} />;
  return (
    <>
      <PageHeader title={t('Plans')} sub={t('Prices in US dollars. A change counts for the next invoices of every company on that plan.')} />
      <SettingsEditor />
      <div className="plan-grid">
        {data.data.map((p) => <PlanEditor key={p.id} plan={p} onSaved={reload} />)}
      </div>
    </>
  );
}

interface Settings { meta_markup_pct: number; ycloud_low_balance_usd: number }

/** Lucelence-wide: margin on Meta's charges and the low YCloud balance warning. */
function SettingsEditor() {
  const { data, reload } = useApi<Settings>('/admin/settings');
  const [f, setF] = useState({ markup: '', low: '' });
  const [saved, setSaved] = useState(false);
  useEffect(() => { if (data) setF({ markup: String(data.meta_markup_pct), low: String(data.ycloud_low_balance_usd) }); }, [data]);
  const { busy, error, submit } = useSubmit(async () => {
    await api('/admin/settings', { method: 'PUT', body: { meta_markup_pct: Number(f.markup), ycloud_low_balance_usd: Number(f.low) } });
    setSaved(true);
    void reload();
  });
  if (!data) return null;
  return (
    <Card title={t('Meta charges and YCloud balance')}>
      <form className="settings-form" onSubmit={submit}>
        <Field label={t('Margin on Meta’s charges (%)')} hint={t('Added to the “WhatsApp charges by Meta” line on invoices of companies on YCloud. 0 means at cost. Counts from the next invoice.')}>
          <input type="number" min={0} max={100} step="0.5" value={f.markup} onChange={(e) => { setF({ ...f, markup: e.target.value }); setSaved(false); }} />
        </Field>
        <Field label={t('Warn when the YCloud balance is below (USD)')} hint={t('The Clients page shows a warning and the audit trail records it. If the balance runs out, companies on YCloud stop sending.')}>
          <input type="number" min={0} step="10" value={f.low} onChange={(e) => { setF({ ...f, low: e.target.value }); setSaved(false); }} />
        </Field>
        <div className="row-inline">
          <button className="btn btn-primary" disabled={busy}>{t('Save')}</button>
          {saved && <span className="muted small">{t('Saved.')}</span>}
        </div>
        <ErrorNote error={error} />
      </form>
    </Card>
  );
}

const d = (cents: number | string) => String(Number(cents) / 100);
const c = (dollars: string) => Math.round(Number(dollars) * 100);

function PlanEditor({ plan, onSaved }: { plan: PlanRow; onSaved: () => void }) {
  const init = () => ({
    name: plan.name, fee: d(plan.monthly_fee_cents), included: String(plan.included_messages), overage: d(plan.overage_cents),
    bots: plan.max_chatbots === null ? '' : String(plan.max_chatbots), addonBots: String(plan.addon_chatbots), addon: d(plan.chatbot_addon_cents),
    perOffice: !!plan.chatbots_per_office, multi: plan.multi_country, offices: String(plan.included_offices), office: d(plan.extra_office_cents),
    numbers: String(plan.included_numbers), number: d(plan.extra_number_cents), ai: d(plan.ai_answer_cents), active: plan.active,
    aiAddon: d(plan.ai_addon_cents), aiIncluded: String(plan.ai_included_answers), aiOwnAddon: d(plan.ai_own_addon_cents),
    aiOwn: d(plan.ai_own_answer_cents), aiLimit: plan.ai_monthly_limit === null ? '' : String(plan.ai_monthly_limit),
  });
  const [f, setF] = useState(init);
  const [saved, setSaved] = useState(false);
  useEffect(() => setF(init()), [plan]);
  const set = (k: keyof ReturnType<typeof init>) => (e: React.ChangeEvent<HTMLInputElement>) => {
    setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
    setSaved(false);
  };
  const { busy, error, submit } = useSubmit(async () => {
    await api(`/admin/plans/${plan.id}`, {
      method: 'PUT',
      body: {
        name: f.name, monthly_fee_cents: c(f.fee), included_messages: Number(f.included), overage_cents: Number(f.overage) * 100,
        max_chatbots: f.bots === '' ? null : Number(f.bots), chatbots_per_office: f.perOffice, addon_chatbots: Number(f.addonBots), chatbot_addon_cents: c(f.addon),
        multi_country: f.multi, included_offices: Number(f.offices), extra_office_cents: c(f.office),
        included_numbers: Number(f.numbers), extra_number_cents: c(f.number), ai_answer_cents: Number(f.ai) * 100, active: f.active,
        ai_addon_cents: c(f.aiAddon), ai_included_answers: Number(f.aiIncluded), ai_own_addon_cents: c(f.aiOwnAddon),
        ai_own_answer_cents: Number(f.aiOwn) * 100, ai_monthly_limit: f.aiLimit === '' ? null : Number(f.aiLimit),
      },
    });
    setSaved(true);
    onSaved();
  });
  return (
    <Card title={plan.name} action={<span className="plan-price">{money(plan.monthly_fee_cents)}<span className="muted small"> / {t('month')}</span></span>}>
      <p className="muted small">
        {t('{n} messages included, then {price} a message', { n: plan.included_messages.toLocaleString(), price: unit(Number(plan.overage_cents), 'USD') })}
        {'. '}
        {plan.max_chatbots === null
          ? t(plan.chatbots_per_office ? 'Unlimited chatbots, per office.' : 'Unlimited chatbots.')
          : plan.max_chatbots === 0
            ? t('Chatbots only with the add-on ({price} a month).', { price: money(plan.chatbot_addon_cents) })
            : t(plan.chatbots_per_office ? '{n} chatbots per office included in the price.' : '{n} chatbots included in the price.', { n: plan.max_chatbots })}
      </p>
      <form className="form compact" onSubmit={submit}>
        <Field label={t('Name')}><input value={f.name} onChange={set('name')} required /></Field>
        <div className="row">
          <Field label={t('Monthly fee ($)')}><input type="number" min="0" step="0.01" value={f.fee} onChange={set('fee')} /></Field>
          <Field label={t('Messages included')}><input type="number" min="0" step="1" value={f.included} onChange={set('included')} /></Field>
          <Field label={t('Each extra message ($)')}><input type="number" min="0" step="0.001" value={f.overage} onChange={set('overage')} /></Field>
        </div>
        <div className="row">
          <Field label={t('Chatbots')} hint={t('Included in the monthly fee. Empty = unlimited')}><input type="number" min="0" step="1" value={f.bots} onChange={set('bots')} /></Field>
          <Field label={t('Chatbots with add-on')}><input type="number" min="0" step="1" value={f.addonBots} onChange={set('addonBots')} /></Field>
          <Field label={t('Add-on price ($)')}><input type="number" min="0" step="0.01" value={f.addon} onChange={set('addon')} /></Field>
        </div>
        <div className="row">
          <Field label={t('Offices included')}><input type="number" min="1" step="1" value={f.offices} onChange={set('offices')} /></Field>
          <Field label={t('Extra office ($)')}><input type="number" min="0" step="0.01" value={f.office} onChange={set('office')} /></Field>
        </div>
        <div className="row">
          <Field label={t('Numbers included')}><input type="number" min="0" step="1" value={f.numbers} onChange={set('numbers')} /></Field>
          <Field label={t('Extra number ($)')}><input type="number" min="0" step="0.01" value={f.number} onChange={set('number')} /></Field>
        </div>
        <label className="check"><input type="checkbox" checked={f.perOffice} onChange={set('perOffice')} /><span>{t('Chatbots per office: the number counts per office (country)')}</span></label>
        <h3 className="small">{t('AI agent add-on')}</h3>
        <div className="row">
          <Field label={t('Add-on per month ($)')}><input type="number" min="0" step="0.01" value={f.aiAddon} onChange={set('aiAddon')} /></Field>
          <Field label={t('AI replies included')}><input type="number" min="0" step="1" value={f.aiIncluded} onChange={set('aiIncluded')} /></Field>
          <Field label={t('Each extra AI reply ($)')}><input type="number" min="0" step="0.001" value={f.ai} onChange={set('ai')} /></Field>
        </div>
        <div className="row">
          <Field label={t('Add-on with own AI ($)')} hint={t('When the client connects its own Claude key')}><input type="number" min="0" step="0.01" value={f.aiOwnAddon} onChange={set('aiOwnAddon')} /></Field>
          <Field label={t('Each AI reply with own AI ($)')}><input type="number" min="0" step="0.001" value={f.aiOwn} onChange={set('aiOwn')} /></Field>
          <Field label={t('AI limit a month')} hint={t('AI steps; then chats go to the inbox. Empty = no limit')}><input type="number" min="0" step="1" value={f.aiLimit} onChange={set('aiLimit')} /></Field>
        </div>
        <p className="muted small">{t('Hand-overs to a colleague are never billed.')}</p>
        <label className="check"><input type="checkbox" checked={f.multi} onChange={set('multi')} /><span>{t('Offices in more countries')}</span></label>
        <label className="check"><input type="checkbox" checked={f.active} onChange={set('active')} /><span>{t('Can be chosen for new clients')}</span></label>
        <ErrorNote error={error} />
        {saved && <p className="note note-ok" role="status">{t('Saved.')}</p>}
        <button className="btn btn-primary" disabled={busy}>{t('Save plan')}</button>
      </form>
    </Card>
  );
}

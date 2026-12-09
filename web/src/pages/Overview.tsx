import { Fragment } from 'react';
import { money } from '../api';
import { useApi } from '../hooks';
import { Card, Empty, ErrorNote, Loading, PageHeader, Stat } from '../ui';
import { t } from '../i18n';
import { DailyChart } from '../Chart';

interface OverviewData {
  tenant: { name: string; currency: string };
  phone_numbers: { phone_number_id: string; display_phone: string | null; verified_name: string | null; is_default: boolean }[];
  daily: { day: string; direction: string; count: number }[];
  usage: {
    month: string;
    metrics: Record<string, number>;
    gateway_fees: { currency: string; monthly_fee_cents: number; message_fees_cents: number; total_cents: number; per_message_fee_cents: number; lines?: { description: string; amount_cents: number }[] } | null;
  };
  bill_note?: string | null;
}

export function Overview() {
  const { data, error, loading } = useApi<OverviewData>('/v1/overview');
  if (loading && !data) return <Loading />;
  if (error || !data) return <ErrorNote error={error} />;
  const m = data.usage.metrics;
  const fees = data.usage.gateway_fees;
  const monthName = new Date(`${data.usage.month}-01T00:00:00`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  const metaBillable = Object.entries(m).filter(([k]) => k.startsWith('meta_billable:'));

  return (
    <>
      <PageHeader title={t('Overview')} sub={monthName} />
      <div className="stats">
        <Stat label="Sent" value={(m.sent ?? 0).toLocaleString()} />
        <Stat label="Delivered" value={(m.delivered ?? 0).toLocaleString()} />
        <Stat label="Received" value={(m.inbound ?? 0).toLocaleString()} />
        <Stat label="Failed" value={(m.failed ?? 0).toLocaleString()} />
      </div>
      <Card title="Messages, last 14 days">
        <DailyChart daily={data.daily} />
      </Card>
      <div className={fees || data.bill_note ? 'grid-2' : ''}>
        <Card title="WhatsApp numbers">
          {data.phone_numbers.length === 0 ? (
            <Empty>No number connected yet. Ask your account manager for an onboarding link.</Empty>
          ) : (
            <ul className="list">
              {data.phone_numbers.map((p) => (
                <li key={p.phone_number_id}>
                  <strong>{p.display_phone ?? p.phone_number_id}</strong>
                  <span className="muted"> {p.verified_name ?? ''}</span>
                  {p.is_default && <span className="badge badge-neutral">default</span>}
                </li>
              ))}
            </ul>
          )}
        </Card>
        {(fees || data.bill_note) && <Card title="This month's bill">
          {!fees ? <p className="muted">{t(data.bill_note ?? '')}</p> : fees.lines ? (
            <dl className="kv">
              {fees.lines.map((l, i) => <Fragment key={i}><dt>{l.description}</dt><dd>{money(l.amount_cents, fees.currency)}</dd></Fragment>)}
              <dt><strong>{t('Total so far')}</strong></dt><dd><strong>{money(fees.total_cents, fees.currency)}</strong></dd>
            </dl>
          ) : (
          <dl className="kv">
            <dt>Monthly fee</dt><dd>{money(fees.monthly_fee_cents, fees.currency)}</dd>
            <dt>Message fees ({(m.sent ?? 0).toLocaleString()} × {money(fees.per_message_fee_cents, fees.currency)})</dt><dd>{money(fees.message_fees_cents, fees.currency)}</dd>
            <dt><strong>Total so far</strong></dt><dd><strong>{money(fees.total_cents, fees.currency)}</strong></dd>
          </dl>
          )}
          {fees && <p className="muted small">
            WhatsApp's own message charges are billed to you by Meta.
            {metaBillable.length > 0 && <> Meta-billable so far: {metaBillable.map(([k, v]) => `${v} ${k.split(':')[1]}`).join(', ')}.</>}
          </p>}
        </Card>}
      </div>
    </>
  );
}

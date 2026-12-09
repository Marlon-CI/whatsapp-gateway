import { useState } from 'react';
import { getActAs, type Me } from '../api';
import { useApi } from '../hooks';
import { Card, Empty, ErrorNote, Loading, PageHeader, Stat } from '../ui';
import { RangeChart } from '../Chart';
import { t } from '../i18n';

interface ReportData {
  from: string;
  to: string;
  totals: { sent: number; delivered: number; read: number; failed: number; received: number };
  days: { day: string; sent: number; delivered: number; read: number; failed: number; received: number }[];
  sources: { source: string; n: number }[];
  offices: { id: string; name: string; country_code: string; sent: number; received: number }[];
  departments: { id: string | null; name: string; conversations: number; answered: number; median_first_reply_min: number | null }[];
  inbox: { conversations: number; customer_messages: number; team_replies: number; app_replies: number };
  chatbots: { id: string; name: string; chats: number; solved: number; handed_over: number }[];
  meta_categories: { category: string; n: number }[];
}

const SOURCE: Record<string, string> = {
  api: 'Notifications from your systems (API)',
  broadcast: 'Broadcasts',
  inbox: 'Replies from the inbox',
  app: 'Replies from the WhatsApp Business app',
  bot: 'Chatbots',
};

const iso = (d: Date) => d.toISOString().slice(0, 10);
function preset(p: string): { from: string; to: string } {
  const now = new Date();
  if (p === 'this-month') return { from: iso(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))), to: iso(now) };
  if (p === 'last-month') {
    const s = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
    return { from: iso(s), to: iso(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0))) };
  }
  const n = Number(p);
  return { from: iso(new Date(Date.now() - (n - 1) * 86400_000)), to: iso(now) };
}
const PRESETS: [string, string][] = [['7', 'Last 7 days'], ['30', 'Last 30 days'], ['90', 'Last 90 days'], ['this-month', 'This month'], ['last-month', 'Last month']];
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : '—');

export function Reports({ me }: { me: Me }) {
  const [range, setRange] = useState(preset('30'));
  const [which, setWhich] = useState('30');
  const [office, setOffice] = useState('');
  const offices = useApi<{ data: { id: string; name: string }[] }>(me.user.office_id ? null : '/v1/offices');
  const q = `from=${range.from}&to=${range.to}${office ? `&office_id=${office}` : ''}`;
  const { data, error, loading } = useApi<ReportData>(`/v1/reports?${q}`);
  const [csvError, setCsvError] = useState<string | null>(null);

  // A download through fetch, so it carries the same sign-in (and act-as company) as the page.
  const downloadCsv = async (path = '/v1/reports/messages.csv', name = 'chatshout-messages') => {
    setCsvError(null);
    try {
      const res = await fetch(`${path}?${q}`, {
        credentials: 'same-origin',
        headers: { 'X-Requested-With': 'gateway', ...(getActAs() ? { 'X-Tenant-Id': getActAs()!.id } : {}) },
      });
      if (!res.ok) throw new Error(`Download failed (${res.status})`);
      const url = URL.createObjectURL(await res.blob());
      const a = Object.assign(document.createElement('a'), { href: url, download: `${name}-${range.from}-${range.to}.csv` });
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setCsvError((e as Error).message);
    }
  };

  const multiOffice = (offices.data?.data.length ?? 0) > 1;
  return (
    <>
      <PageHeader title={t('Reports')} sub={t('What was sent, what customers read, and how fast your team answers.')} action={
          <div className="header-actions">
            <button className="btn" onClick={() => void downloadCsv('/v1/messages/failed.csv', 'chatshout-failed')} title={t('One row per number, with the reason and the message text, ready to send by SMS through SMSShout.')}>{t('Failed numbers (for SMS)')}</button>
            <button className="btn" onClick={() => void downloadCsv()}>{t('Download CSV')}</button>
          </div>
        } />
      <div className="filters" role="group" aria-label={t('Period')}>
        <div className="segmented">
          {PRESETS.map(([k, label]) => (
            <button key={k} type="button" className={which === k ? 'on' : ''} aria-pressed={which === k} onClick={() => { setWhich(k); setRange(preset(k)); }}>{t(label)}</button>
          ))}
        </div>
        <input type="date" aria-label={t('From')} value={range.from} max={range.to} onChange={(e) => { setWhich(''); setRange({ ...range, from: e.target.value }); }} />
        <input type="date" aria-label={t('To')} value={range.to} min={range.from} onChange={(e) => { setWhich(''); setRange({ ...range, to: e.target.value }); }} />
        {multiOffice && (
          <select aria-label={t('Office')} value={office} onChange={(e) => setOffice(e.target.value)}>
            <option value="">{t('All offices')}</option>
            {offices.data!.data.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
        )}
      </div>
      <ErrorNote error={csvError} />
      {loading && !data ? <Loading /> : error || !data ? <ErrorNote error={error} /> : <ReportBody data={data} multiOffice={multiOffice && !office} />}
    </>
  );
}

function ReportBody({ data, multiOffice }: { data: ReportData; multiOffice: boolean }) {
  const tt = data.totals;
  const sourcesTotal = data.sources.reduce((a, s) => a + s.n, 0);
  return (
    <>
      <div className="stats">
        <Stat label={t('Sent')} value={tt.sent.toLocaleString()} />
        <Stat label={t('Delivered')} value={tt.delivered.toLocaleString()} hint={t('{p} of sent', { p: pct(tt.delivered, tt.sent) })} />
        <Stat label={t('Read')} value={tt.read.toLocaleString()} hint={t('{p} of delivered', { p: pct(tt.read, tt.delivered) })} />
        <Stat label={t('Failed')} value={tt.failed.toLocaleString()} />
        <Stat label={t('Received')} value={tt.received.toLocaleString()} />
      </div>
      <Card title={t('Messages per day')}>
        <RangeChart
          days={data.days}
          label={t('Messages sent and received per day')}
          series={[{ key: 'sent', label: t('Sent'), cls: 's1' }, { key: 'received', label: t('Received'), cls: 's2' }]}
        />
      </Card>
      <div className="grid-2">
        <Card title={t('Where sent messages came from')}>
          {!sourcesTotal ? <Empty>{t('Nothing sent in this period.')}</Empty> : (
            <div className="funnel">
              {data.sources.map((s) => (
                <div key={s.source} className="funnel-row funnel-wide">
                  <span>{t(SOURCE[s.source] ?? s.source)}</span>
                  <span className="funnel-bar"><span style={{ width: `${(s.n / sourcesTotal) * 100}%` }} /></span>
                  <span className="num">{s.n.toLocaleString()}</span>
                </div>
              ))}
            </div>
          )}
        </Card>
        <Card title={t('Delivery')}>
          <div className="funnel">
            {([['Sent', tt.sent], ['Delivered', tt.delivered], ['Read', tt.read]] as const).map(([label, v]) => (
              <div key={label} className="funnel-row">
                <span>{t(label)}</span>
                <span className="funnel-bar"><span style={{ width: tt.sent ? `${(v / tt.sent) * 100}%` : 0 }} /></span>
                <span className="num">{pct(v, tt.sent)}</span>
              </div>
            ))}
          </div>
          {data.meta_categories.length > 0 && (
            <p className="muted small">
              {t('Delivered, by Meta price category')}: {data.meta_categories.map((c) => `${c.category} ${c.n.toLocaleString()}`).join(' · ')}
            </p>
          )}
        </Card>
      </div>
      <Card title={t('Support inbox')}>
        <div className="stats">
          <Stat label={t('Conversations')} value={data.inbox.conversations.toLocaleString()} />
          <Stat label={t('Customer messages')} value={data.inbox.customer_messages.toLocaleString()} />
          <Stat label={t('Team replies')} value={(data.inbox.team_replies + data.inbox.app_replies).toLocaleString()} hint={data.inbox.app_replies ? t('{n} from the WhatsApp Business app', { n: data.inbox.app_replies }) : undefined} />
        </div>
        {data.departments.length > 0 && (
          <table className="table">
            <thead><tr><th>{t('Department')}</th><th className="right">{t('Conversations')}</th><th className="right">{t('Answered')}</th><th className="right">{t('Median first reply')}</th></tr></thead>
            <tbody>{data.departments.map((d) => (
              <tr key={d.id ?? 'none'}>
                <td>{d.id ? d.name : t('No department')}</td>
                <td className="right num">{d.conversations.toLocaleString()}</td>
                <td className="right num">{pct(d.answered, d.conversations)}</td>
                <td className="right num">{d.median_first_reply_min === null ? '—' : fmtMinutes(d.median_first_reply_min)}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </Card>
      <div className="grid-2">
        {multiOffice && (
          <Card title={t('Per office')}>
            <table className="table">
              <thead><tr><th>{t('Office')}</th><th className="right">{t('Sent')}</th><th className="right">{t('Received')}</th></tr></thead>
              <tbody>{data.offices.map((o) => (
                <tr key={o.id}><td>{o.name} <span className="muted">{o.country_code}</span></td><td className="right num">{o.sent.toLocaleString()}</td><td className="right num">{o.received.toLocaleString()}</td></tr>
              ))}</tbody>
            </table>
          </Card>
        )}
        <Card title={t('Chatbots')}>
          {!data.chatbots.length ? <Empty>{t('No chatbots yet.')}</Empty> : (
            <table className="table">
              <thead><tr><th>{t('Chatbot')}</th><th className="right">{t('Chats')}</th><th className="right">{t('Solved by the bot')}</th><th className="right">{t('Handed to a colleague')}</th></tr></thead>
              <tbody>{data.chatbots.map((b) => (
                <tr key={b.id}><td>{b.name}</td><td className="right num">{b.chats.toLocaleString()}</td><td className="right num">{pct(b.solved, b.chats)}</td><td className="right num">{pct(b.handed_over, b.chats)}</td></tr>
              ))}</tbody>
            </table>
          )}
        </Card>
      </div>
    </>
  );
}

function fmtMinutes(m: number) {
  if (m < 1) return t('under a minute');
  if (m < 60) return t('{n} min', { n: Math.round(m) });
  return t('{h} h {m} min', { h: Math.floor(m / 60), m: Math.round(m % 60) });
}

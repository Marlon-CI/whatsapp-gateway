import { useEffect, useState } from 'react';
import { api, dateTime } from '../api';
import { t } from '../i18n';
import { Card, Empty, ErrorNote, Loading, PageHeader } from '../ui';

interface Entry { id: string; actor: string; actor_name: string | null; actor_email: string | null; action: string; details: unknown; created_at: string }

const describe = (d: unknown) => {
  if (!d || typeof d !== 'object') return '';
  return Object.entries(d as Record<string, unknown>)
    .filter(([k]) => k !== 'id')
    .map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`)
    .join(' · ');
};

export function Audit() {
  const [rows, setRows] = useState<Entry[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  const load = async (before: string | null, replace: boolean) => {
    setLoading(true);
    try {
      const q = new URLSearchParams({ limit: '50', ...(before ? { before } : {}), ...(filter ? { action: filter } : {}) });
      const r = await api<{ data: Entry[]; next: string | null }>(`/v1/audit?${q}`);
      setRows((old) => (replace ? r.data : [...old, ...r.data]));
      setNext(r.next);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    void load(null, true);
  }, [filter]);
  return (
    <>
      <PageHeader title={t('Audit trail')} sub={t('Every change is kept in the audit trail.')} />
      <div className="filters">
        <select value={filter} onChange={(e) => setFilter(e.target.value)} aria-label={t('What')}>
          <option value="">—</option>
          {['user.', 'office.', 'department.', 'api_key.', 'whatsapp.', 'template.', 'message.'].map((a) => <option key={a} value={a}>{a.replace('.', '')}</option>)}
        </select>
      </div>
      <Card>
        <ErrorNote error={error} />
        {loading && !rows.length ? <Loading /> : !rows.length ? <Empty>{t('Nothing recorded yet.')}</Empty> : (
          <table className="table">
            <thead><tr><th>{t('When')}</th><th>{t('Who')}</th><th>{t('What')}</th><th>{t('Details')}</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="nowrap">{dateTime(r.created_at)}</td>
                  <td>{r.actor_name ?? (r.actor === 'admin' ? 'Lucelence' : r.actor)}{r.actor_email && <div className="muted small">{r.actor_email}</div>}</td>
                  <td><code>{r.action}</code></td>
                  <td className="small truncate" title={describe(r.details)}>{describe(r.details)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {next && <div><button className="btn" disabled={loading} onClick={() => void load(next, false)}>{t('Load more')}</button></div>}
      </Card>
    </>
  );
}

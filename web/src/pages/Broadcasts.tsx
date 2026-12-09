import { useEffect, useMemo, useState } from 'react';
import { api, can, dateTime, getActAs, type Me } from '../api';
import { useApi } from '../hooks';
import { t } from '../i18n';
import { Card, Empty, ErrorNote, Field, Loading, PageHeader, Stat } from '../ui';

interface Counts { total: number; sent: number; delivered: number; read: number; failed: number; skipped: number; replied: number }
interface Row {
  id: string; name: string; status: string; template_name: string; template_language: string; scheduled_at: string | null;
  created_at: string; office_name: string | null; country_code: string | null; created_by_name: string | null; counts: Counts;
}
interface Template { name: string; language: string; category: string; status: string; disabled?: boolean; components?: { type: string; text?: string }[] }
type Sheet = { columns: string[]; rows: Record<string, unknown>[] };

const STATUS_CLASS: Record<string, string> = {
  draft: '', pending_approval: 'badge-warn', approved: 'badge-info', sending: 'badge-info', paused: 'badge-warn',
  done: 'badge-good', cancelled: '', rejected: 'badge-bad',
};
export const STATUS_LABEL: Record<string, string> = {
  draft: 'Draft', pending_approval: 'Waiting for approval', approved: 'Approved', sending: 'Sending', paused: 'Paused',
  done: 'Done', cancelled: 'Cancelled', rejected: 'Rejected',
};
const pct = (n: number, of: number) => (of ? `${Math.round((n / of) * 100)}%` : '—');

export function Broadcasts({ me, id }: { me: Me; id?: string }) {
  if (id === 'new') return <NewBroadcast />;
  if (id) return <BroadcastDetail id={id} me={me} />;
  return <BroadcastList me={me} />;
}

function BroadcastList({ me }: { me: Me }) {
  const { data, error, loading } = useApi<{ data: Row[] }>('/v1/broadcasts');
  const waiting = data?.data.filter((b) => b.status === 'pending_approval') ?? [];
  return (
    <>
      <PageHeader
        title={t('Broadcasts')}
        sub={t('Send an approved template to a list from Excel or CSV. Opted-out numbers are skipped automatically.')}
        action={can(me, 'broadcasts.send') && <a className="btn btn-primary" href="#/broadcasts/new">{t('New broadcast')}</a>}
      />
      {can(me, 'broadcasts.approve') && waiting.length > 0 && (
        <p className="note note-warn">{t('{n} broadcast(s) waiting for your approval.', { n: waiting.length })}</p>
      )}
      <Card>
        <ErrorNote error={error} />
        {loading && !data ? <Loading /> : !data?.data.length ? <Empty>{t('No broadcasts yet.')}</Empty> : (
          <table className="table">
            <thead><tr><th>{t('Name')}</th><th>{t('Template')}</th><th>{t('Status')}</th><th>{t('Recipients')}</th><th>{t('Delivered')}</th><th>{t('Read')}</th><th>{t('Replied')}</th><th>{t('Created')}</th></tr></thead>
            <tbody>
              {data.data.map((b) => {
                const n = b.counts.total - b.counts.skipped;
                return (
                  <tr key={b.id} className="clickable" onClick={() => (window.location.hash = `#/broadcasts/${b.id}`)}>
                    <td><a href={`#/broadcasts/${b.id}`}><strong>{b.name}</strong></a>{b.office_name && <div className="muted small">{b.office_name}</div>}</td>
                    <td><code>{b.template_name}</code> <span className="muted small">{b.template_language}</span></td>
                    <td><span className={`badge ${STATUS_CLASS[b.status] ?? ''}`}>{t(STATUS_LABEL[b.status] ?? b.status)}</span></td>
                    <td>{n.toLocaleString()}</td>
                    <td>{pct(b.counts.delivered, n)}</td>
                    <td>{pct(b.counts.read, n)}</td>
                    <td>{b.counts.replied.toLocaleString()}</td>
                    <td className="nowrap">{dateTime(b.created_at)}<div className="muted small">{b.created_by_name}</div></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </Card>
    </>
  );
}

/** Reads .xlsx in the browser, or CSV with , or ; as separator. The first row holds the column names. */
async function readFile(file: File): Promise<Sheet> {
  let grid: unknown[][];
  if (/\.xlsx$/i.test(file.name)) {
    const { readSheet } = await import('read-excel-file/browser');
    grid = (await readSheet(file)) as unknown[][];
  } else {
    const text = (await file.text()).replace(/^﻿/, '');
    const sep = (text.split('\n')[0]!.match(/;/g)?.length ?? 0) > (text.split('\n')[0]!.match(/,/g)?.length ?? 0) ? ';' : ',';
    grid = [];
    let row: string[] = [], cell = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i]!;
      if (q) {
        if (ch === '"' && text[i + 1] === '"') (cell += '"'), i++;
        else if (ch === '"') q = false;
        else cell += ch;
      } else if (ch === '"') q = true;
      else if (ch === sep) row.push(cell), (cell = '');
      else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && text[i + 1] === '\n') i++;
        row.push(cell), grid.push(row), (row = []), (cell = '');
      } else cell += ch;
    }
    if (cell || row.length) row.push(cell), grid.push(row);
  }
  const header = (grid[0] ?? []).map((h, i) => String(h ?? '').trim() || `Column ${i + 1}`);
  const rows = grid
    .slice(1)
    .filter((r) => r.some((c) => String(c ?? '').trim()))
    .map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] instanceof Date ? (r[i] as Date).toISOString().slice(0, 10) : r[i] ?? ''])));
  return { columns: header, rows };
}

const guess = (cols: string[], re: RegExp) => cols.find((c) => re.test(c)) ?? '';

function NewBroadcast() {
  const templates = useApi<{ data: Template[] }>('/v1/templates');
  const depts = useApi<{ data: { id: string; name: string }[] }>('/v1/departments');
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [fileName, setFileName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<any>(null);
  const [f, setF] = useState({
    name: '', tpl: '', manualName: '', manualLang: 'nl', manualCategory: 'UTILITY', phone: '', person: '', optIn: '',
    vars: {} as Record<string, string>, department: '', when: 'now', at: '', quietStart: '21:00', quietEnd: '08:00',
    sms: false, smsText: '', follow: false, followHours: 48, followWhen: 'not_read', followTpl: '',
  });
  const set = (p: Partial<typeof f>) => setF((o) => ({ ...o, ...p }));

  const usable = (templates.data?.data ?? []).filter((x) => x.status === 'APPROVED' && !x.disabled);
  const chosen = usable.find((x) => `${x.name}|${x.language}` === f.tpl);
  const tplName = chosen?.name ?? f.manualName;
  const tplLang = chosen?.language ?? f.manualLang;
  const category = chosen?.category ?? f.manualCategory;
  const body = chosen?.components?.find((c) => c.type === 'BODY')?.text ?? '';
  const varNums = useMemo(() => {
    const found = [...new Set([...body.matchAll(/\{\{(\d+)\}\}/g)].map((m) => m[1]!))].sort((a, b) => Number(a) - Number(b));
    return chosen ? found : Object.keys(f.vars).length ? Object.keys(f.vars) : ['1'];
  }, [body, chosen]);
  const sample = sheet?.rows[0];
  const preview = body.replace(/\{\{(\d+)\}\}/g, (_m, n) => String((sample && f.vars[n] ? sample[f.vars[n]!] : `{{${n}}}`) ?? ''));

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    try {
      const s = await readFile(file);
      if (!s.rows.length) throw new Error(t('The file has no rows under the header.'));
      setSheet(s);
      setFileName(file.name);
      set({
        name: f.name || file.name.replace(/\.[^.]+$/, ''),
        phone: guess(s.columns, /nummer|number|phone|telefoon|mobiel|mobile|gsm|whatsapp/i),
        person: guess(s.columns, /naam|name/i),
        optIn: guess(s.columns, /toestemming|opt|consent|akkoord/i),
      });
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const create = async () => {
    if (!sheet) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api('/v1/broadcasts', {
        method: 'POST',
        body: {
          name: f.name,
          template: { name: tplName, language: tplLang, category },
          phone_column: f.phone,
          name_column: f.person || null,
          variables: Object.fromEntries(Object.entries(f.vars).filter(([k, v]) => v && varNums.includes(k))),
          opt_in_column: f.optIn || null,
          rows: sheet.rows,
          department_id: f.department || null,
          scheduled_at: f.when === 'later' && f.at ? new Date(f.at).toISOString() : null,
          quiet_start: f.quietStart,
          quiet_end: f.quietEnd,
          sms_fallback: f.sms,
          sms_text: f.sms ? f.smsText : null,
          followup: f.follow && f.followTpl ? { after_hours: Number(f.followHours), when: f.followWhen, template_name: f.followTpl.split('|')[0], template_language: f.followTpl.split('|')[1] } : null,
        },
      });
      setResult(r);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (result) {
    const c = result.counts;
    return (
      <>
        <PageHeader title={t('Check the list')} sub={f.name} />
        <div className="stats">
          <Stat label={t('Will receive it')} value={c.pending.toLocaleString()} />
          <Stat label={t('Skipped: opted out')} value={(c.opted_out ?? 0).toLocaleString()} />
          <Stat label={t('Skipped: no opt-in')} value={(c.no_opt_in ?? 0).toLocaleString()} />
          <Stat label={t('Duplicates removed')} value={result.duplicates.toLocaleString()} />
        </div>
        {result.invalid_count > 0 && (
          <Card title={t('{n} rows without a valid number', { n: result.invalid_count })}>
            <p className="muted">{t('These rows are left out. Fix them in the file and import again if needed.')}</p>
            <ul className="small">{result.invalid.map((x: any) => <li key={x.row}>{t('Row')} {x.row}: <code>{x.value}</code></li>)}</ul>
          </Card>
        )}
        <div className="row-actions">
          <button
            className="btn btn-primary"
            onClick={async () => {
              await api(`/v1/broadcasts/${result.id}/submit`, { method: 'POST' });
              window.location.hash = `#/broadcasts/${result.id}`;
            }}
          >
            {t('Send for approval')}
          </button>
          <a className="btn" href={`#/broadcasts/${result.id}`}>{t('Keep as draft')}</a>
        </div>
      </>
    );
  }

  return (
    <>
      <p><a href="#/broadcasts">← {t('Broadcasts')}</a></p>
      <PageHeader title={t('New broadcast')} sub={t('Upload your list, choose a template, link the columns, and send it for approval.')} />
      <ErrorNote error={error} />
      <Card title={`1. ${t('List')}`}>
        <label className="dropzone">
          <input type="file" accept=".xlsx,.csv,text/csv" onChange={(e) => onFile(e.target.files?.[0])} />
          <strong>{fileName || t('Choose an Excel (.xlsx) or CSV file')}</strong>
          <span className="muted small">{sheet ? t('{n} rows, columns: {cols}', { n: sheet.rows.length.toLocaleString(), cols: sheet.columns.join(', ') }) : t('The first row must hold the column names.')}</span>
        </label>
        {!sheet && <SampleList />}
      </Card>
      {sheet && (
        <>
          <Card title={`2. ${t('Template and columns')}`}>
            <div className="form-row">
              <Field label={t('Name of this broadcast')}><input value={f.name} onChange={(e) => set({ name: e.target.value })} /></Field>
              <Field label={t('Template')}>
                {usable.length ? (
                  <select value={f.tpl} onChange={(e) => set({ tpl: e.target.value })}>
                    <option value="">{t('Choose a template')}</option>
                    {usable.map((x) => <option key={x.name + x.language} value={`${x.name}|${x.language}`}>{x.name} ({x.language}) · {x.category.toLowerCase()}</option>)}
                  </select>
                ) : (
                  <span className="inline-fields">
                    <input placeholder={t('Template name')} value={f.manualName} onChange={(e) => set({ manualName: e.target.value })} />
                    <select value={f.manualLang} onChange={(e) => set({ manualLang: e.target.value })}>{['nl', 'en', 'es', 'pap'].map((l) => <option key={l}>{l}</option>)}</select>
                    <select value={f.manualCategory} onChange={(e) => set({ manualCategory: e.target.value })}>{['UTILITY', 'MARKETING'].map((l) => <option key={l}>{l}</option>)}</select>
                  </span>
                )}
              </Field>
            </div>
            <div className="form-row">
              <Field label={t('Column with the WhatsApp number')}>
                <select value={f.phone} onChange={(e) => set({ phone: e.target.value })}><option value="">—</option>{sheet.columns.map((c) => <option key={c}>{c}</option>)}</select>
              </Field>
              <Field label={t('Column with the name (optional)')}>
                <select value={f.person} onChange={(e) => set({ person: e.target.value })}><option value="">—</option>{sheet.columns.map((c) => <option key={c}>{c}</option>)}</select>
              </Field>
              <Field label={t('Column with consent, yes/no (optional)')}>
                <select value={f.optIn} onChange={(e) => set({ optIn: e.target.value })}><option value="">—</option>{sheet.columns.map((c) => <option key={c}>{c}</option>)}</select>
              </Field>
            </div>
            {varNums.length > 0 && (
              <div className="form-row">
                {varNums.map((n) => (
                  <Field key={n} label={`${t('Fills')} {{${n}}}`}>
                    <select value={f.vars[n] ?? ''} onChange={(e) => set({ vars: { ...f.vars, [n]: e.target.value } })}><option value="">—</option>{sheet.columns.map((c) => <option key={c}>{c}</option>)}</select>
                  </Field>
                ))}
              </div>
            )}
            {body && (
              <div className="wa-preview">
                <span className="muted small">{t('Preview with the first row')}</span>
                <div className="bubble outbound">{preview}</div>
              </div>
            )}
            {category === 'MARKETING' && <p className="note note-warn">{t('Marketing template: only people who gave consent will get it (Meta rule).')}</p>}
          </Card>
          <Card title={`3. ${t('When and how')}`}>
            <div className="form-row">
              <Field label={t('Send')}>
                <select value={f.when} onChange={(e) => set({ when: e.target.value })}>
                  <option value="now">{t('As soon as it is approved')}</option>
                  <option value="later">{t('At a set time')}</option>
                </select>
              </Field>
              {f.when === 'later' && <Field label={t('Date and time')}><input type="datetime-local" value={f.at} onChange={(e) => set({ at: e.target.value })} /></Field>}
              <Field label={t('Quiet hours: no sending from')} hint={t("Office's local time")}>
                <span className="inline-fields">
                  <input type="time" value={f.quietStart} onChange={(e) => set({ quietStart: e.target.value })} />
                  <span>{t('to')}</span>
                  <input type="time" value={f.quietEnd} onChange={(e) => set({ quietEnd: e.target.value })} />
                </span>
              </Field>
              <Field label={t('Replies go to department')}>
                <select value={f.department} onChange={(e) => set({ department: e.target.value })}>
                  <option value="">{t('Number default')}</option>
                  {depts.data?.data.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                </select>
              </Field>
            </div>
            <label className="check"><input type="checkbox" checked={f.follow} onChange={(e) => set({ follow: e.target.checked })} />{t('Send a follow-up automatically')}</label>
            {f.follow && (
              <div className="form-row indent">
                <Field label={t('After')}><span className="inline-fields"><input type="number" min={1} max={336} value={f.followHours} onChange={(e) => set({ followHours: Number(e.target.value) })} /><span>{t('hours')}</span></span></Field>
                <Field label={t('To people who')}>
                  <select value={f.followWhen} onChange={(e) => set({ followWhen: e.target.value })}>
                    <option value="not_read">{t('have not read it')}</option>
                    <option value="no_reply">{t('have not replied')}</option>
                  </select>
                </Field>
                <Field label={t('Follow-up template')}>
                  <select value={f.followTpl} onChange={(e) => set({ followTpl: e.target.value })}>
                    <option value="">—</option>
                    {usable.map((x) => <option key={x.name + x.language} value={`${x.name}|${x.language}`}>{x.name} ({x.language})</option>)}
                  </select>
                </Field>
              </div>
            )}
            <label className="check"><input type="checkbox" checked={f.sms} onChange={(e) => set({ sms: e.target.checked })} />{t('Send an SMS through SMSShout when WhatsApp cannot deliver')}</label>
            {f.sms && (
              <Field label={t('SMS text')} hint={t('{{1}}, {{2}} work here too, like in the template.')}>
                <textarea rows={2} maxLength={918} value={f.smsText} onChange={(e) => set({ smsText: e.target.value })} />
              </Field>
            )}
          </Card>
          <div className="row-actions">
            <button className="btn btn-primary" disabled={busy || !f.name || !f.phone || !tplName} onClick={create}>
              {busy ? t('Checking the list…') : t('Check the list')}
            </button>
            <span className="muted small">{t('Nothing is sent yet. You see the numbers first.')}</span>
          </div>
        </>
      )}
    </>
  );
}

function BroadcastDetail({ id, me }: { id: string; me: Me }) {
  const [status, setStatus] = useState('');
  const { data, error, loading, reload } = useApi<any>(`/v1/broadcasts/${id}${status ? `?status=${status}` : ''}`);
  const [actionError, setActionError] = useState<string | null>(null);
  useEffect(() => {
    if (data?.status !== 'sending') return;
    const timer = setInterval(reload, 5000);
    return () => clearInterval(timer);
  }, [data?.status, reload]);
  if (loading && !data) return <Loading />;
  if (error || !data) return <ErrorNote error={error} />;
  const c = data.counts;
  const n = c.total - c.skipped;
  const act = async (what: string, body?: unknown) => {
    try {
      await api(`/v1/broadcasts/${id}/${what}`, { method: 'POST', body });
      setActionError(null);
      await reload();
    } catch (e) {
      setActionError((e as Error).message);
    }
  };
  const mine = can(me, 'broadcasts.send');
  return (
    <>
      <p><a href="#/broadcasts">← {t('Broadcasts')}</a></p>
      <PageHeader
        title={data.name}
        sub={`${data.template_name} (${data.template_language}) · ${data.office_name ?? ''} · ${t('created by {name}', { name: data.created_by_name ?? '—' })}`}
        action={<span className={`badge ${STATUS_CLASS[data.status] ?? ''}`}>{t(STATUS_LABEL[data.status] ?? data.status)}</span>}
      />
      <ErrorNote error={actionError} />
      {data.status === 'rejected' && data.rejected_reason && <p className="note note-error">{t('Rejected')}: {data.rejected_reason}</p>}
      <div className="row-actions">
        {data.status === 'draft' && mine && <button className="btn btn-primary" onClick={() => act('submit')}>{t('Send for approval')}</button>}
        {data.status === 'pending_approval' && data.can_approve && (
          <>
            <button className="btn btn-primary" onClick={() => act('approve')}>{t('Approve and send')}</button>
            <button
              className="btn btn-danger"
              onClick={() => {
                const reason = prompt(t('Why is it rejected?'));
                if (reason) void act('reject', { reason });
              }}
            >
              {t('Reject')}
            </button>
          </>
        )}
        {['approved', 'sending'].includes(data.status) && mine && <button className="btn" onClick={() => act('pause')}>{t('Pause')}</button>}
        {data.status === 'paused' && mine && <button className="btn btn-primary" onClick={() => act('resume')}>{t('Resume')}</button>}
        {!['done', 'cancelled'].includes(data.status) && mine && (
          <button className="btn btn-ghost btn-danger" onClick={() => confirm(t('Cancel this broadcast?')) && act('cancel')}>{t('Cancel')}</button>
        )}
        <button
          className="btn btn-ghost"
          onClick={async () => {
            const act = getActAs();
            const res = await fetch(`/v1/broadcasts/${id}/report.csv`, { credentials: 'same-origin', headers: { 'X-Requested-With': 'gateway', ...(act ? { 'X-Tenant-Id': act.id } : {}) } });
            if (!res.ok) return setActionError(t('Download failed'));
            const url = URL.createObjectURL(await res.blob());
            const a = document.createElement('a');
            a.href = url;
            a.download = `${data.name.replace(/[^\w-]+/g, '_')}.csv`;
            a.click();
            URL.revokeObjectURL(url);
          }}
        >
          {t('Download report (Excel)')}
        </button>
      </div>
      <div className="stats">
        <Stat label={t('Recipients')} value={n.toLocaleString()} hint={c.skipped ? t('{n} skipped', { n: c.skipped }) : undefined} />
        <Stat label={t('Delivered')} value={(c.delivered + c.read).toLocaleString()} hint={pct(c.delivered + c.read, n)} />
        <Stat label={t('Read')} value={c.read.toLocaleString()} hint={pct(c.read, n)} />
        <Stat label={t('Replied')} value={c.replied.toLocaleString()} hint={pct(c.replied, n)} />
        <Stat label={t('Failed')} value={c.failed.toLocaleString()} hint={c.sms ? t('{n} sent by SMS', { n: c.sms }) : undefined} />
      </div>
      <div className="grid-2">
        <Card title={t('Settings')}>
          <dl className="kv">
            <dt>{t('Send')}</dt><dd>{data.scheduled_at ? dateTime(data.scheduled_at) : t('As soon as it is approved')}</dd>
            <dt>{t('Quiet hours')}</dt><dd>{data.quiet_start.slice(0, 5)}–{data.quiet_end.slice(0, 5)} ({data.timezone})</dd>
            <dt>{t('Consent needed')}</dt><dd>{data.require_opt_in ? t('Yes') : t('No')}</dd>
            <dt>{t('Follow-up')}</dt><dd>{data.followup ? t('{t} after {h} hours, to people who {w}', { t: data.followup.template_name, h: data.followup.after_hours, w: t(data.followup.when === 'not_read' ? 'have not read it' : 'have not replied') }) : '—'}</dd>
            <dt>{t('SMS fallback')}</dt><dd>{data.sms_fallback ? data.sms_text : '—'}</dd>
            <dt>{t('Approved by')}</dt><dd>{data.approved_by_name ? `${data.approved_by_name} · ${dateTime(data.approved_at)}` : '—'}</dd>
          </dl>
        </Card>
        <Card title={t('Progress')}>
          <div className="funnel">
            {[
              ['Sent', c.sent + c.delivered + c.read + c.failed],
              ['Delivered', c.delivered + c.read],
              ['Read', c.read],
              ['Replied', c.replied],
            ].map(([label, v]) => (
              <div key={label as string} className="funnel-row">
                <span>{t(label as string)}</span>
                <span className="funnel-bar"><span style={{ width: n ? `${Math.round(((v as number) / n) * 100)}%` : 0 }} /></span>
                <span className="num">{(v as number).toLocaleString()}</span>
              </div>
            ))}
          </div>
        </Card>
      </div>
      <Card
        title={t('Recipients')}
        action={
          <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label={t('Status')}>
            <option value="">{t('All')}</option>
            {['pending', 'queued', 'sent', 'delivered', 'read', 'failed', 'skipped'].map((s) => <option key={s} value={s}>{t(s)}</option>)}
          </select>
        }
      >
        {!data.recipients.length ? <Empty>{t('Nobody here.')}</Empty> : (
          <table className="table">
            <thead><tr><th>{t('Number')}</th><th>{t('Name')}</th><th>{t('Status')}</th><th>{t('Replied')}</th><th>{t('Updated')}</th></tr></thead>
            <tbody>
              {data.recipients.map((r: any) => (
                <tr key={r.wa_id}>
                  <td>+{r.wa_id}</td>
                  <td>{r.name ?? '—'}</td>
                  <td>{t(r.status)}{r.skip_reason && <span className="muted small"> · {t(r.skip_reason)}</span>}{r.sms_status === 'sent' && <span className="muted small"> · SMS</span>}{r.followed_up && <span className="muted small"> · {t('follow-up sent')}</span>}</td>
                  <td>{r.replied ? '✓' : ''}</td>
                  <td className="nowrap">{dateTime(r.updated_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="muted small">{t('Shows the latest 100. The report has everyone.')}</p>
      </Card>
    </>
  );
}

/** What the spreadsheet should look like: one row per person, column names in the first row. */
const SAMPLE_ROWS = [
  ['Naam', 'Nummer', 'Polisnummer', 'Bedrag', 'Toestemming'],
  ['Shirley Doekhie', '8812345', 'AU-2291847', 'SRD 612,50', 'ja'],
  ['Anand Jagessar', '+597 712-3987', 'AU-2290012', 'SRD 488,00', 'ja'],
  ['Marcia Pengel', '5978456123', 'AU-2288734', 'SRD 1.050,00', 'nee'],
];
function SampleList() {
  const csv = '\uFEFF' + SAMPLE_ROWS.map((r) => r.join(';')).join('\n') + '\n';
  return (
    <div className="sample-list">
      <p className="small"><strong>{t('What your file should look like')}</strong></p>
      <div className="table-wrap">
        <table className="table table-compact">
          <thead><tr>{SAMPLE_ROWS[0]!.map((c) => <th key={c}>{c}</th>)}</tr></thead>
          <tbody>{SAMPLE_ROWS.slice(1).map((r) => <tr key={r[0]}>{r.map((c, i) => <td key={i}>{c}</td>)}</tr>)}</tbody>
        </table>
      </div>
      <ul className="muted small">
        <li>{t('One row per person. The first row holds the column names; you choose the names yourself.')}</li>
        <li>{t('A column with the WhatsApp number. Local numbers get the country code of your office (597 for Suriname); spaces, dashes and + are fine.')}</li>
        <li>{t('Optional: a name column, columns for the values in the template ({{1}}, {{2}}, ...), and a consent column (ja/nee or yes/no) for marketing.')}</li>
        <li>{t('Excel (.xlsx) or CSV. Duplicate numbers are sent once.')}</li>
      </ul>
      <a className="btn btn-small" href={`data:text/csv;charset=utf-8,${encodeURIComponent(csv)}`} download="chatshout-voorbeeldlijst.csv">{t('Download example file')}</a>
    </div>
  );
}

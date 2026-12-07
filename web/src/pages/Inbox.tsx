import { useEffect, useMemo, useRef, useState } from 'react';
import { api, can, type Me } from '../api';
import { t } from '../i18n';
import { Empty, ErrorNote, Loading } from '../ui';

interface ConvRow {
  id: string;
  status: 'open' | 'pending' | 'closed';
  unread: number;
  last_message_at: string;
  last_preview: string | null;
  department_id: string | null;
  department_name: string | null;
  office_name: string | null;
  country_code: string | null;
  assignee_id: string | null;
  assignee_name: string | null;
  contact_id: string;
  wa_id: string;
  contact_name: string | null;
  tags: string[];
  window_open: boolean;
}
interface Msg {
  id: string;
  direction: 'inbound' | 'outbound';
  type: string;
  payload: any;
  status: string;
  source: string;
  created_at: string;
  sent_by_name: string | null;
  preview: string;
}
interface Note { id: string; body: string; created_at: string; author_name: string | null }
interface Detail extends ConvRow {
  office_id: string | null;
  window_closes_at: string | null;
  messages: Msg[];
  notes: Note[];
}
interface Member { id: string; name: string; office_id: string | null; department_ids: string[] }
interface Dept { id: string; name: string; office_id: string }
interface Reply { id: string; shortcut: string; body: string }
interface Counts { open: number; mine: number; unassigned: number; unread: number }

const FLAG: Record<string, string> = { SR: '🇸🇷', GY: '🇬🇾', TT: '🇹🇹', CW: '🇨🇼', AW: '🇦🇼', BQ: '🇧🇶', NL: '🇳🇱', US: '🇺🇸' };
const time = (s: string) => {
  const d = new Date(s);
  const today = new Date().toDateString() === d.toDateString();
  return today ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : d.toLocaleDateString([], { day: 'numeric', month: 'short' });
};
const fmtPhone = (wa: string) => '+' + wa.replace(/^(\d{3})(\d{3})(\d+)$/, '$1 $2 $3');
const initials = (name: string | null, wa: string) =>
  name ? name.split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase()).join('') : wa.slice(-2);
const hoursLeft = (until: string | null) => (until ? Math.max(0, Math.round((new Date(until).getTime() - Date.now()) / 3600_000)) : 0);

const TICKS: Record<string, string> = { queued: '🕓', accepted: '✓', sent: '✓', delivered: '✓✓', read: '✓✓', failed: '!' };

export function Inbox({ me }: { me: Me }) {
  const [view, setView] = useState<'mine' | 'unassigned' | 'all'>('all');
  const [status, setStatus] = useState<'open' | 'pending' | 'closed'>('open');
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<ConvRow[] | null>(null);
  const [counts, setCounts] = useState<Counts | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [depts, setDepts] = useState<Dept[]>([]);
  const [replies, setReplies] = useState<Reply[]>([]);

  const loadList = async () => {
    try {
      const p = new URLSearchParams({ view, status, ...(q.trim() ? { q: q.trim() } : {}) });
      const r = await api<{ data: ConvRow[]; counts: Counts }>(`/v1/conversations?${p}`);
      setRows(r.data);
      setCounts(r.counts);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  useEffect(() => {
    void loadList();
    const timer = setInterval(loadList, 10_000);
    return () => clearInterval(timer);
  }, [view, status, q]);
  useEffect(() => {
    void api<{ data: Member[] }>('/v1/members').then((r) => setMembers(r.data)).catch(() => {});
    void api<{ data: Dept[] }>('/v1/departments').then((r) => setDepts(r.data)).catch(() => {});
    void api<{ data: Reply[] }>('/v1/saved-replies').then((r) => setReplies(r.data)).catch(() => {});
  }, []);

  const tabs: { key: typeof view; label: string; n?: number }[] = [
    { key: 'mine', label: t('Mine'), n: counts?.mine },
    { key: 'unassigned', label: t('Unassigned'), n: counts?.unassigned },
    { key: 'all', label: t('All') },
  ];

  return (
    <div className="inbox">
      <section className="inbox-list" aria-label={t('Conversations')}>
        <div className="inbox-list-head">
          <h1>{t('Inbox')}</h1>
          <div className="seg" role="tablist">
            {tabs.map((tb) => (
              <button key={tb.key} role="tab" aria-selected={view === tb.key} className={view === tb.key ? 'on' : ''} onClick={() => setView(tb.key)}>
                {tb.label}
                {tb.n ? <span className="count">{tb.n}</span> : null}
              </button>
            ))}
          </div>
          <div className="inbox-filters">
            <input type="search" placeholder={t('Search name or number')} value={q} onChange={(e) => setQ(e.target.value)} aria-label={t('Search name or number')} />
            <select value={status} onChange={(e) => setStatus(e.target.value as any)} aria-label={t('Status')}>
              <option value="open">{t('Open')}</option>
              <option value="pending">{t('Waiting')}</option>
              <option value="closed">{t('Closed')}</option>
            </select>
          </div>
        </div>
        <ErrorNote error={error} />
        {!rows ? (
          <Loading />
        ) : !rows.length ? (
          <Empty>{t('No conversations here.')}</Empty>
        ) : (
          <ul className="conv-list">
            {rows.map((r) => (
              <li key={r.id}>
                <button className={'conv' + (r.id === openId ? ' active' : '') + (r.unread ? ' unread' : '')} onClick={() => setOpenId(r.id)}>
                  <span className="avatar-c" aria-hidden="true">{initials(r.contact_name, r.wa_id)}</span>
                  <span className="conv-main">
                    <span className="conv-top">
                      <strong>{r.contact_name ?? fmtPhone(r.wa_id)}</strong>
                      <span className="conv-time">{time(r.last_message_at)}</span>
                    </span>
                    <span className="conv-preview">{r.last_preview}</span>
                    <span className="conv-meta">
                      {r.country_code && <span title={r.office_name ?? ''}>{FLAG[r.country_code] ?? r.country_code}</span>}
                      {r.department_name && <span className="chip-s">{r.department_name}</span>}
                      <span className={r.assignee_name ? '' : 'muted'}>{r.assignee_name ?? t('Unassigned')}</span>
                      {!r.window_open && <span className="chip-s chip-warn">{t('24h closed')}</span>}
                    </span>
                  </span>
                  {r.unread > 0 && <span className="badge-unread" aria-label={t('{n} unread', { n: r.unread })}>{r.unread}</span>}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
      {openId ? (
        <Thread key={openId} id={openId} me={me} members={members} depts={depts} replies={replies} onChanged={loadList} />
      ) : (
        <section className="inbox-empty">
          <div>
            <h2>{t('Pick a conversation')}</h2>
            <p className="muted">{t('Customers who message your WhatsApp number show up on the left. Messages sent from the WhatsApp Business app on your phone appear here too.')}</p>
          </div>
        </section>
      )}
    </div>
  );
}

function Thread({ id, me, members, depts, replies, onChanged }: { id: string; me: Me; members: Member[]; depts: Dept[]; replies: Reply[]; onChanged: () => void }) {
  const [c, setC] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [tpl, setTpl] = useState({ name: '', language: me.user.locale === 'nl' ? 'nl' : 'en' });
  const [templates, setTemplates] = useState<{ name: string; language: string; status: string }[] | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  const load = async (markRead = false) => {
    try {
      const d = await api<Detail>(`/v1/conversations/${id}`);
      setC(d);
      setError(null);
      if (markRead && d.unread) {
        await api(`/v1/conversations/${id}/read`, { method: 'POST' });
        onChanged();
      }
    } catch (e) {
      setError((e as Error).message);
    }
  };
  useEffect(() => {
    void load(true);
    const timer = setInterval(() => load(true), 5000);
    return () => clearInterval(timer);
  }, [id]);
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' });
  }, [c?.messages.length]);
  useEffect(() => {
    if (c && !c.window_open && templates === null) {
      void api<{ data: any[] }>('/v1/templates')
        .then((r) => setTemplates(r.data.filter((x) => x.status === 'APPROVED' && !x.disabled)))
        .catch(() => setTemplates([]));
    }
  }, [c?.window_open]);

  const suggestions = useMemo(() => {
    const m = /^\/(\S*)$/.exec(text);
    return m ? replies.filter((r) => r.shortcut.startsWith(m[1]!)).slice(0, 6) : [];
  }, [text, replies]);

  if (error && !c) return <section className="thread"><ErrorNote error={error} /></section>;
  if (!c) return <section className="thread"><Loading /></section>;

  const update = async (body: Record<string, unknown>) => {
    try {
      await api(`/v1/conversations/${id}`, { method: 'PATCH', body });
      await load();
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const send = async (body: Record<string, unknown>) => {
    setBusy(true);
    try {
      await api(`/v1/conversations/${id}/messages`, { method: 'POST', body });
      setText('');
      await load();
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const addNote = async () => {
    if (!note.trim()) return;
    try {
      await api(`/v1/conversations/${id}/notes`, { method: 'POST', body: { body: note } });
      setNote('');
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const officeDepts = depts.filter((d) => !c.office_id || d.office_id === c.office_id);
  const assignable = members.filter((m) => !m.office_id || !c.office_id || m.office_id === c.office_id);
  const left = hoursLeft(c.window_closes_at);

  return (
    <>
      <section className="thread" aria-label={t('Conversation')}>
        <header className="thread-head">
          <span className="avatar-c" aria-hidden="true">{initials(c.contact_name, c.wa_id)}</span>
          <div className="thread-who">
            <strong>{c.contact_name ?? fmtPhone(c.wa_id)}</strong>
            <span className="muted small">{fmtPhone(c.wa_id)}{c.office_name ? ` · ${c.office_name}` : ''}</span>
          </div>
          <div className="thread-actions">
            <label className="sr-only" htmlFor="dept">{t('Department')}</label>
            <select id="dept" value={c.department_id ?? ''} onChange={(e) => update({ department_id: e.target.value || null })}>
              <option value="">{t('No department')}</option>
              {officeDepts.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
            <label className="sr-only" htmlFor="assignee">{t('Assigned to')}</label>
            <select id="assignee" value={c.assignee_id ?? ''} onChange={(e) => update({ assignee_id: e.target.value || null })}>
              <option value="">{t('Unassigned')}</option>
              {assignable.map((m) => <option key={m.id} value={m.id}>{m.id === me.user.id ? t('Me ({name})', { name: m.name }) : m.name}</option>)}
            </select>
            {c.status === 'closed' ? (
              <button className="btn btn-small" onClick={() => update({ status: 'open' })}>{t('Reopen')}</button>
            ) : (
              <>
                {c.status !== 'pending' && <button className="btn btn-small btn-ghost" onClick={() => update({ status: 'pending' })}>{t('Waiting')}</button>}
                <button className="btn btn-small btn-primary" onClick={() => update({ status: 'closed' })}>{t('Close')}</button>
              </>
            )}
          </div>
        </header>
        <div className="thread-body">
          {c.messages.map((m) => (
            <div key={m.id} className={'bubble-row ' + m.direction}>
              <div className={'bubble ' + m.direction + (m.status === 'failed' ? ' failed' : '')}>
                {m.type === 'template' && <span className="tag-tpl">{t('Template')}</span>}
                <MessageBody m={m} />
                <div className="bubble-meta">
                  {m.direction === 'outbound' && (
                    <span>{m.source === 'app' ? t('WhatsApp Business app') : m.source === 'api' ? 'API' : m.source === 'bot' ? t('Chatbot') : m.sent_by_name ?? ''}</span>
                  )}
                  <span>{time(m.created_at)}</span>
                  {m.direction === 'outbound' && <span className={'tick ' + m.status} title={m.status}>{TICKS[m.status] ?? ''}</span>}
                </div>
              </div>
            </div>
          ))}
          <div ref={endRef} />
        </div>
        <ErrorNote error={error} />
        {can(me, 'inbox.reply') && (
          c.window_open ? (
            <form
              className="composer"
              onSubmit={(e) => {
                e.preventDefault();
                if (text.trim()) void send({ text });
              }}
            >
              <div className="window-note ok">{t('Free reply possible for {h} more hours.', { h: left })}</div>
              {suggestions.length > 0 && (
                <ul className="suggest" role="listbox" aria-label={t('Saved replies')}>
                  {suggestions.map((r) => (
                    <li key={r.id}>
                      <button type="button" onClick={() => setText(r.body)}><code>/{r.shortcut}</code> {r.body}</button>
                    </li>
                  ))}
                </ul>
              )}
              <div className="composer-row">
                <textarea
                  rows={2}
                  value={text}
                  placeholder={t('Type a reply. Start with / for saved replies.')}
                  aria-label={t('Reply')}
                  onChange={(e) => setText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      if (text.trim()) void send({ text });
                    }
                  }}
                />
                <button className="btn btn-primary" disabled={busy || !text.trim()}>{t('Send')}</button>
              </div>
            </form>
          ) : (
            <form
              className="composer"
              onSubmit={(e) => {
                e.preventDefault();
                if (tpl.name) void send({ template: tpl });
              }}
            >
              <div className="window-note warn">{t('The customer last wrote more than 24 hours ago. WhatsApp only allows an approved template now.')}</div>
              <div className="composer-row">
                {templates && templates.length ? (
                  <select
                    aria-label={t('Template')}
                    value={`${tpl.name}|${tpl.language}`}
                    onChange={(e) => {
                      const [name, language] = e.target.value.split('|');
                      setTpl({ name: name!, language: language! });
                    }}
                  >
                    <option value="|">{t('Choose a template')}</option>
                    {templates.map((x) => <option key={x.name + x.language} value={`${x.name}|${x.language}`}>{x.name} ({x.language})</option>)}
                  </select>
                ) : (
                  <>
                    <input aria-label={t('Template name')} placeholder={t('Template name')} value={tpl.name} onChange={(e) => setTpl({ ...tpl, name: e.target.value })} />
                    <select aria-label={t('Language')} value={tpl.language} onChange={(e) => setTpl({ ...tpl, language: e.target.value })}>
                      {['nl', 'en', 'es', 'pap'].map((l) => <option key={l}>{l}</option>)}
                    </select>
                  </>
                )}
                <button className="btn btn-primary" disabled={busy || !tpl.name}>{t('Send template')}</button>
              </div>
            </form>
          )
        )}
      </section>
      <aside className="thread-side" aria-label={t('Customer')}>
        <h2>{t('Customer')}</h2>
        <dl className="kv">
          <dt>{t('Name')}</dt><dd>{c.contact_name ?? '—'}</dd>
          <dt>{t('WhatsApp')}</dt><dd>{fmtPhone(c.wa_id)}</dd>
          <dt>{t('Office')}</dt><dd>{c.country_code ? `${FLAG[c.country_code] ?? ''} ` : ''}{c.office_name ?? '—'}</dd>
          <dt>{t('Tags')}</dt><dd>{c.tags.length ? c.tags.map((x) => <span key={x} className="chip-s">{x}</span>) : '—'}</dd>
        </dl>
        <h2>{t('Internal notes')}</h2>
        <p className="muted small">{t('Only your team sees notes. The customer never does.')}</p>
        <ul className="notes">
          {c.notes.map((n) => (
            <li key={n.id}>
              <p>{n.body}</p>
              <span className="muted small">{n.author_name ?? '—'} · {time(n.created_at)}</span>
            </li>
          ))}
        </ul>
        {can(me, 'inbox.reply') && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void addNote();
            }}
          >
            <textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder={t('Add a note for the team')} aria-label={t('Add a note for the team')} />
            <button className="btn btn-small" disabled={!note.trim()}>{t('Save note')}</button>
          </form>
        )}
      </aside>
    </>
  );
}

/** Text, chatbot buttons and lists, and filled-in WhatsApp Flows forms. */
function MessageBody({ m }: { m: { type: string; payload: any; preview?: string } }) {
  const i = m.type === 'interactive' ? m.payload.interactive : null;
  if (m.type === 'text' || !i) return <div className="bubble-text">{m.type === 'text' ? m.payload.text?.body : m.preview}</div>;
  if (i.type === 'nfm_reply') {
    let data: Record<string, unknown> = {};
    try {
      data = JSON.parse(i.nfm_reply?.response_json ?? '{}');
    } catch {}
    delete data.flow_token;
    return (
      <div className="bubble-text">
        <strong>{t('Form sent')}</strong>
        <dl className="wa-form">{Object.entries(data).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{typeof v === 'object' ? JSON.stringify(v) : String(v)}</dd></div>)}</dl>
      </div>
    );
  }
  if (i.type === 'button_reply' || i.type === 'list_reply') return <div className="bubble-text">{(i.button_reply ?? i.list_reply)?.title}</div>;
  const choices: string[] =
    i.type === 'button' ? (i.action?.buttons ?? []).map((b: any) => b.reply?.title) :
    i.type === 'list' ? (i.action?.sections ?? []).flatMap((s: any) => (s.rows ?? []).map((r: any) => r.title)) :
    i.type === 'flow' ? [`📝 ${i.action?.parameters?.flow_cta ?? t('Form')}`] : [];
  return (
    <div className="bubble-text">
      {i.body?.text}
      {choices.length > 0 && <div className="wa-choices">{choices.map((c) => <span key={c}>{c}</span>)}</div>}
    </div>
  );
}

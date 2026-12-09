import { useState } from 'react';
import { api, dateTime } from '../api';
import { useApi } from '../hooks';
import { Card, Empty, ErrorNote, Field, Loading, PageHeader, StatusBadge, useSubmit } from '../ui';
import { t } from '../i18n';

interface Message {
  id: string;
  direction: 'inbound' | 'outbound';
  contact_wa_id: string;
  type: string;
  payload: any;
  status: string;
  error: any;
  failure?: { code: number | null; reason: string; sms: boolean } | null;
  pricing_category: string | null;
  client_reference: string | null;
  created_at: string;
}

/** Short readable text for a message, whatever its type. */
function preview(m: Message): string {
  const p = m.payload ?? {};
  if (p.text?.body) return p.text.body;
  if (m.type === 'template') return `Template: ${p.template?.name ?? ''}`;
  if (p.interactive) return p.interactive.body?.text ?? p.interactive.button_reply?.title ?? p.interactive.list_reply?.title ?? 'Interactive message';
  if (p.button?.text) return p.button.text;
  if (p[m.type]?.caption) return `${m.type}: ${p[m.type].caption}`;
  return m.type;
}

export function Messages() {
  const [filters, setFilters] = useState({ contact: '', direction: '', status: '' });
  const qs = new URLSearchParams(Object.entries(filters).filter(([, v]) => v)).toString();
  const { data, error, loading, reload } = useApi<{ data: Message[] }>(`/v1/messages?limit=100${qs ? `&${qs}` : ''}`);
  const [open, setOpen] = useState<Message | null>(null);
  const [composing, setComposing] = useState(false);

  return (
    <>
      <PageHeader
        title={t('Messages')}
        sub="Everything sent and received on your WhatsApp numbers"
        action={<button className="btn btn-primary" onClick={() => setComposing(true)}>New message</button>}
      />
      {composing && <Compose onClose={() => setComposing(false)} onSent={() => { setComposing(false); void reload(); }} />}
      <div className="filters">
        <input placeholder="Phone number" value={filters.contact} onChange={(e) => setFilters({ ...filters, contact: e.target.value })} aria-label="Filter by phone number" />
        <select value={filters.direction} onChange={(e) => setFilters({ ...filters, direction: e.target.value })} aria-label="Direction">
          <option value="">Sent and received</option>
          <option value="outbound">Sent</option>
          <option value="inbound">Received</option>
        </select>
        <select value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value })} aria-label="Status">
          <option value="">Any status</option>
          {['queued', 'accepted', 'sent', 'delivered', 'read', 'failed', 'received'].map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
        <button className="btn btn-ghost" onClick={() => void reload()}>Refresh</button>
      </div>
      <Card>
        <ErrorNote error={error} />
        {loading && !data ? <Loading /> : !data?.data.length ? <Empty>No messages yet.</Empty> : (
          <table className="table clickable">
            <thead><tr><th>Time</th><th></th><th>Contact</th><th>Message</th><th>Status</th></tr></thead>
            <tbody>
              {data.data.map((m) => (
                <tr key={m.id} onClick={() => setOpen(m)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && setOpen(m)}>
                  <td className="nowrap">{dateTime(m.created_at)}</td>
                  <td><span className={`dir dir-${m.direction}`} title={m.direction === 'inbound' ? 'Received' : 'Sent'}>{m.direction === 'inbound' ? '↙' : '↗'}</span></td>
                  <td className="nowrap">+{m.contact_wa_id}</td>
                  <td className="truncate">{preview(m)}</td>
                  <td><StatusBadge status={m.status} />{m.failure && <div className="small muted">{t(m.failure.reason)}</div>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      {open && (
        <div className="drawer" role="dialog" aria-label="Message details">
          <div className="drawer-head">
            <h2>{open.direction === 'inbound' ? 'Received' : 'Sent'} message</h2>
            <button className="btn btn-ghost btn-small" onClick={() => setOpen(null)}>Close</button>
          </div>
          <dl className="kv">
            <dt>Contact</dt><dd>+{open.contact_wa_id}</dd>
            <dt>Time</dt><dd>{dateTime(open.created_at)}</dd>
            <dt>Status</dt><dd><StatusBadge status={open.status} /></dd>
            {open.pricing_category && <><dt>Meta category</dt><dd>{open.pricing_category}</dd></>}
            {open.client_reference && <><dt>Your reference</dt><dd>{open.client_reference}</dd></>}
          </dl>
          <p className="bubble">{preview(open)}</p>
          {open.failure ? (
            <div className="note note-warn">
              <b>{t('Why it failed')}:</b> {t(open.failure.reason)}{open.failure.code ? ` (${t('code')} ${open.failure.code})` : ''}
              <div className="small">{open.failure.sms ? t('You can send this message by SMS instead: Reports, "Failed numbers (for SMS)".') : t('Do not send this by SMS: the customer asked not to get these messages.')}</div>
            </div>
          ) : open.error && <ErrorNote error={open.error.message ?? JSON.stringify(open.error)} />}
          <details><summary>Raw payload</summary><pre>{JSON.stringify(open.payload, null, 2)}</pre></details>
          <button className="btn" onClick={() => { setOpen(null); setFilters({ contact: open.contact_wa_id, direction: '', status: '' }); }}>
            Show conversation with this contact
          </button>
        </div>
      )}
    </>
  );
}

function Compose({ onClose, onSent }: { onClose: () => void; onSent: () => void }) {
  const [to, setTo] = useState('');
  const [mode, setMode] = useState<'text' | 'template'>('template');
  const [text, setText] = useState('');
  const [tpl, setTpl] = useState({ name: '', language: 'en', params: '' });
  const { busy, error, submit } = useSubmit(async () => {
    const params = tpl.params.split('\n').map((s) => s.trim()).filter(Boolean);
    const body =
      mode === 'text'
        ? { to, type: 'text', text: { body: text } }
        : {
            to,
            type: 'template',
            template: {
              name: tpl.name,
              language: { code: tpl.language },
              ...(params.length ? { components: [{ type: 'body', parameters: params.map((p) => ({ type: 'text', text: p })) }] } : {}),
            },
          };
    await api('/v1/messages', { method: 'POST', body });
    onSent();
  });
  return (
    <Card title="New message" action={<button className="btn btn-ghost btn-small" onClick={onClose}>Cancel</button>}>
      <form onSubmit={submit} className="form">
        <Field label="To" hint="International format without spaces, e.g. 5978123456">
          <input value={to} onChange={(e) => setTo(e.target.value)} required pattern="\+?\d{6,15}" />
        </Field>
        <div className="segmented" role="radiogroup" aria-label="Message kind">
          <button type="button" role="radio" aria-checked={mode === 'template'} className={mode === 'template' ? 'on' : ''} onClick={() => setMode('template')}>Template</button>
          <button type="button" role="radio" aria-checked={mode === 'text'} className={mode === 'text' ? 'on' : ''} onClick={() => setMode('text')}>Free text</button>
        </div>
        {mode === 'text' ? (
          <Field label="Message" hint="Free text only reaches people who messaged you in the last 24 hours. Use a template otherwise.">
            <textarea rows={4} value={text} onChange={(e) => setText(e.target.value)} required maxLength={4096} />
          </Field>
        ) : (
          <>
            <div className="row">
              <Field label="Template name"><input value={tpl.name} onChange={(e) => setTpl({ ...tpl, name: e.target.value })} required /></Field>
              <Field label="Language"><input value={tpl.language} onChange={(e) => setTpl({ ...tpl, language: e.target.value })} required size={6} /></Field>
            </div>
            <Field label="Values for {{1}}, {{2}}, … (one per line)">
              <textarea rows={3} value={tpl.params} onChange={(e) => setTpl({ ...tpl, params: e.target.value })} />
            </Field>
          </>
        )}
        <ErrorNote error={error} />
        <button className="btn btn-primary" disabled={busy}>{busy ? 'Sending…' : 'Send'}</button>
      </form>
    </Card>
  );
}

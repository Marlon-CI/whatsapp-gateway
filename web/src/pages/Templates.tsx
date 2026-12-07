import { useState } from 'react';
import { api } from '../api';
import { useApi } from '../hooks';
import { Card, Empty, ErrorNote, Field, Loading, PageHeader, StatusBadge, useSubmit } from '../ui';
import { t } from '../i18n';

interface Template {
  id: string;
  name: string;
  language: string;
  category: string;
  status: string;
  disabled?: boolean;
  components?: { type: string; text?: string }[];
}

export function Templates({ canEdit }: { canEdit: boolean }) {
  const { data, error, loading, reload } = useApi<{ data: Template[] }>('/v1/templates');
  const [creating, setCreating] = useState(false);
  return (
    <>
      <PageHeader
        title={t('Templates')}
        sub="Approved messages you can send to anyone who opted in. Meta reviews each new template."
        action={canEdit && <button className="btn btn-primary" onClick={() => setCreating(true)}>New template</button>}
      />
      {creating && <NewTemplate onClose={() => setCreating(false)} onDone={() => { setCreating(false); void reload(); }} />}
      <Card>
        <ErrorNote error={error === 'no whatsapp account' ? 'Connect a WhatsApp number first.' : error} />
        {loading && !data ? <Loading /> : !data?.data.length ? (!error && <Empty>No templates yet.</Empty>) : (
          <table className="table">
            <thead><tr><th>Name</th><th>Category</th><th>Language</th><th>Text</th><th>Status</th>{canEdit && <th />}</tr></thead>
            <tbody>
              {data.data.map((tp) => (
                <tr key={tp.id} className={tp.disabled ? 'off' : ''}>
                  <td><code>{tp.name}</code></td>
                  <td>{tp.category.toLowerCase()}</td>
                  <td>{tp.language}</td>
                  <td className="truncate">{tp.components?.find((c) => c.type === 'BODY')?.text}</td>
                  <td>{tp.disabled ? <span className="badge badge-warn">{t('Off in ChatShout')}</span> : <StatusBadge status={tp.status} />}</td>
                  {canEdit && (
                    <td>
                      <button
                        className="btn btn-small btn-ghost"
                        onClick={async () => {
                          await api(`/v1/templates/${encodeURIComponent(tp.name)}/${encodeURIComponent(tp.language)}/disabled`, { method: 'PUT', body: { disabled: !tp.disabled } });
                          void reload();
                        }}
                      >
                        {tp.disabled ? t('Switch on') : t('Switch off')}
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </>
  );
}

function NewTemplate({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ name: '', category: 'UTILITY', language: 'en', body: '', footer: '', examples: '' });
  const { busy, error, submit } = useSubmit(async () => {
    const vars = (f.body.match(/\{\{\d+\}\}/g) ?? []).length;
    const examples = f.examples.split('\n').map((s) => s.trim()).filter(Boolean);
    if (vars && examples.length !== vars) throw new Error(`Give one example value per variable (${vars} needed).`);
    const components: Record<string, unknown>[] = [
      { type: 'BODY', text: f.body, ...(vars ? { example: { body_text: [examples] } } : {}) },
    ];
    if (f.footer) components.push({ type: 'FOOTER', text: f.footer });
    await api('/v1/templates', { method: 'POST', body: { name: f.name, category: f.category, language: f.language, components } });
    onDone();
  });
  return (
    <Card title="New template" action={<button className="btn btn-ghost btn-small" onClick={onClose}>Cancel</button>}>
      <form className="form" onSubmit={submit}>
        <div className="row">
          <Field label="Name" hint="Lowercase letters, digits and underscores">
            <input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '_') })} required />
          </Field>
          <Field label="Category">
            <select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>
              <option value="UTILITY">Utility (updates, reminders)</option>
              <option value="MARKETING">Marketing (offers, news)</option>
              <option value="AUTHENTICATION">Authentication (codes)</option>
            </select>
          </Field>
          <Field label="Language"><input value={f.language} onChange={(e) => setF({ ...f, language: e.target.value })} size={6} required /></Field>
        </div>
        <Field label="Message text" hint="Use {{1}}, {{2}} for values filled in when sending">
          <textarea rows={4} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} required maxLength={1024} />
        </Field>
        <Field label="Example values (one per line)" hint="Meta needs an example for each {{n}} to review the template">
          <textarea rows={2} value={f.examples} onChange={(e) => setF({ ...f, examples: e.target.value })} />
        </Field>
        <Field label="Footer (optional)"><input value={f.footer} onChange={(e) => setF({ ...f, footer: e.target.value })} maxLength={60} /></Field>
        <ErrorNote error={error} />
        <button className="btn btn-primary" disabled={busy}>{busy ? 'Submitting…' : 'Submit for review'}</button>
      </form>
    </Card>
  );
}

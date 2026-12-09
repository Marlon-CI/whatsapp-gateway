import { useState } from 'react';
import { api, type Me } from '../api';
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
  office_id?: string | null;
  office_name?: string | null;
  components?: { type: string; text?: string }[];
}

export function Templates({ canEdit, me }: { canEdit: boolean; me: Me }) {
  const { data, error, loading, reload } = useApi<{ data: Template[] }>('/v1/templates');
  const group = !me.user.office_id;
  const offices = useApi<{ data: { id: string; name: string }[] }>(group ? '/v1/offices' : null);
  const [creating, setCreating] = useState(false);
  const [officeFilter, setOfficeFilter] = useState('');
  // An office admin changes only the templates of their own office; a group admin changes all.
  const mayChange = (tp: Template) => canEdit && (group || tp.office_id === me.user.office_id);
  const rows = (data?.data ?? []).filter((tp) => !officeFilter || (officeFilter === 'all' ? !tp.office_id : tp.office_id === officeFilter));
  const setOffice = async (tp: Template, officeId: string) => {
    await api(`/v1/templates/${encodeURIComponent(tp.name)}/${encodeURIComponent(tp.language)}/office`, { method: 'PUT', body: { office_id: officeId || null } });
    void reload();
  };
  return (
    <>
      <PageHeader
        title={t('Templates')}
        sub={t('Approved messages you can send to anyone who opted in. Meta reviews each new template. Templates are never deleted: switch one off and it stays here for reference.')}
        action={canEdit && <button className="btn btn-primary" onClick={() => setCreating(true)}>New template</button>}
      />
      {creating && <NewTemplate offices={group ? offices.data?.data ?? [] : null} onClose={() => setCreating(false)} onDone={() => { setCreating(false); void reload(); }} />}
      {group && (offices.data?.data.length ?? 0) > 1 && (
        <div className="row" style={{ marginBottom: 12 }}>
          <Field label={t('Office')}>
            <select value={officeFilter} onChange={(e) => setOfficeFilter(e.target.value)}>
              <option value="">{t('All templates')}</option>
              <option value="all">{t('For all offices')}</option>
              {offices.data!.data.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
            </select>
          </Field>
        </div>
      )}
      <Card>
        <ErrorNote error={error === 'no whatsapp account' ? 'Connect a WhatsApp number first.' : error} />
        {loading && !data ? <Loading /> : !rows.length ? (!error && <Empty>No templates yet.</Empty>) : (
          <table className="table">
            <thead><tr><th>Name</th><th>{t('Office')}</th><th>Category</th><th>Language</th><th>Text</th><th>Status</th>{canEdit && <th />}</tr></thead>
            <tbody>
              {rows.map((tp) => (
                <tr key={tp.id} className={tp.disabled ? 'off' : ''}>
                  <td><code>{tp.name}</code></td>
                  <td>
                    {group && canEdit ? (
                      <select className="select-small" value={tp.office_id ?? ''} onChange={(e) => void setOffice(tp, e.target.value)} aria-label={t('Office')}>
                        <option value="">{t('All offices')}</option>
                        {(offices.data?.data ?? []).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                      </select>
                    ) : (tp.office_name ?? t('All offices'))}
                  </td>
                  <td>{tp.category.toLowerCase()}</td>
                  <td>{tp.language}</td>
                  <td className="truncate">{tp.components?.find((c) => c.type === 'BODY')?.text}</td>
                  <td>{tp.disabled ? <span className="badge badge-warn">{t('Off in ChatShout')}</span> : <StatusBadge status={tp.status} />}</td>
                  {canEdit && (
                    <td>
                      {mayChange(tp) && <button
                        className="btn btn-small btn-ghost"
                        onClick={async () => {
                          await api(`/v1/templates/${encodeURIComponent(tp.name)}/${encodeURIComponent(tp.language)}/disabled`, { method: 'PUT', body: { disabled: !tp.disabled } });
                          void reload();
                        }}
                      >
                        {tp.disabled ? t('Switch on') : t('Switch off')}
                      </button>}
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

function NewTemplate({ offices, onClose, onDone }: { offices: { id: string; name: string }[] | null; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ name: '', category: 'UTILITY', language: 'en', body: '', footer: '', examples: '', office: '' });
  const { busy, error, submit } = useSubmit(async () => {
    const vars = (f.body.match(/\{\{\d+\}\}/g) ?? []).length;
    const examples = f.examples.split('\n').map((s) => s.trim()).filter(Boolean);
    if (vars && examples.length !== vars) throw new Error(`Give one example value per variable (${vars} needed).`);
    const components: Record<string, unknown>[] = [
      { type: 'BODY', text: f.body, ...(vars ? { example: { body_text: [examples] } } : {}) },
    ];
    if (f.footer) components.push({ type: 'FOOTER', text: f.footer });
    await api('/v1/templates', { method: 'POST', body: { name: f.name, category: f.category, language: f.language, components, ...(offices ? { office_id: f.office || null } : {}) } });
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
          {offices && offices.length > 0 && (
            <Field label={t('Office')} hint={t('Who can use it')}>
              <select value={f.office} onChange={(e) => setF({ ...f, office: e.target.value })}>
                <option value="">{t('All offices')}</option>
                {offices.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
              </select>
            </Field>
          )}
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

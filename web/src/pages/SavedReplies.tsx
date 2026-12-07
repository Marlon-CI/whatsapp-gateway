import { useState } from 'react';
import { api } from '../api';
import { useApi } from '../hooks';
import { t } from '../i18n';
import { Card, Empty, ErrorNote, Field, Loading, PageHeader, useSubmit } from '../ui';

interface Reply { id: string; shortcut: string; body: string; department_name: string | null }

/** Canned answers the team inserts in the inbox by typing / and the shortcut. */
export function SavedReplies() {
  const { data, error, loading, reload } = useApi<{ data: Reply[] }>('/v1/saved-replies');
  const depts = useApi<{ data: { id: string; name: string }[] }>('/v1/departments');
  const [f, setF] = useState({ shortcut: '', body: '', department_id: '' });
  const save = useSubmit(async () => {
    await api('/v1/saved-replies', { method: 'POST', body: { ...f, department_id: f.department_id || null } });
    setF({ shortcut: '', body: '', department_id: '' });
    await reload();
  });
  return (
    <>
      <PageHeader title={t('Saved replies')} sub={t('Answers your team uses often. In the inbox, type / and the shortcut.')} />
      <Card title={t('New saved reply')}>
        <form className="form" onSubmit={save.submit}>
          <div className="form-row">
            <Field label={t('Shortcut')} hint={t('Small letters, numbers, - or _')}>
              <input value={f.shortcut} onChange={(e) => setF({ ...f, shortcut: e.target.value.toLowerCase() })} pattern="[a-z0-9_-]{1,30}" required />
            </Field>
            <Field label={t('Department')}>
              <select value={f.department_id} onChange={(e) => setF({ ...f, department_id: e.target.value })}>
                <option value="">{t('Everyone')}</option>
                {depts.data?.data.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
            </Field>
          </div>
          <Field label={t('Text')}>
            <textarea rows={3} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} required />
          </Field>
          <ErrorNote error={save.error} />
          <button className="btn btn-primary" disabled={save.busy}>{t('Save')}</button>
        </form>
      </Card>
      <Card>
        <ErrorNote error={error} />
        {loading && !data ? <Loading /> : !data?.data.length ? <Empty>{t('No saved replies yet.')}</Empty> : (
          <table className="table">
            <thead><tr><th>{t('Shortcut')}</th><th>{t('Text')}</th><th>{t('Department')}</th><th /></tr></thead>
            <tbody>
              {data.data.map((r) => (
                <tr key={r.id}>
                  <td><code>/{r.shortcut}</code></td>
                  <td>{r.body}</td>
                  <td>{r.department_name ?? t('Everyone')}</td>
                  <td>
                    <button className="btn btn-small btn-ghost btn-danger" onClick={async () => { await api(`/v1/saved-replies/${r.id}`, { method: 'DELETE' }); void reload(); }}>
                      {t('Delete')}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </>
  );
}

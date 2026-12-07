import { useState } from 'react';
import { api, type Me } from '../api';
import { useApi } from '../hooks';
import { t } from '../i18n';
import { Card, ErrorNote, Field, Loading, PageHeader, useSubmit } from '../ui';

interface Office {
  id: string;
  name: string;
  country_code: string;
  languages: string[];
  billing: 'group' | 'own';
  departments: number;
  users: number;
  sent_this_month: number;
  phone_numbers: { phone_number_id: string; display_phone: string | null; verified_name: string | null; coexistence: boolean; default_department_id: string | null }[];
}

const LANG_NAME: Record<string, string> = { nl: 'Nederlands', en: 'English', pap: 'Papiamentu', es: 'Español' };
const COUNTRIES: [string, string][] = [
  ['SR', 'Suriname'], ['GY', 'Guyana'], ['TT', 'Trinidad & Tobago'], ['CW', 'Curaçao'], ['AW', 'Aruba'], ['BQ', 'Bonaire'],
  ['SX', 'Sint Maarten'], ['BB', 'Barbados'], ['JM', 'Jamaica'], ['GF', 'French Guiana'], ['NL', 'Netherlands'], ['US', 'United States'],
];

export function Offices({ me }: { me: Me }) {
  const { data, error, loading, reload } = useApi<{ data: Office[] }>('/v1/offices');
  const [adding, setAdding] = useState(false);
  const depts = useApi<{ data: { id: string; name: string; office_id: string }[] }>('/v1/departments');
  const [numError, setNumError] = useState<string | null>(null);
  const setNumber = async (id: string, body: Record<string, unknown>) => {
    try {
      await api(`/v1/phone-numbers/${encodeURIComponent(id)}`, { method: 'PATCH', body });
      setNumError(null);
      void reload();
    } catch (e) {
      setNumError((e as Error).message);
    }
  };
  const group = !me.user.office_id;
  return (
    <>
      <PageHeader
        title={t('Offices')}
        sub={t('One company, one login, one Meta business portfolio. Each country office has its own WhatsApp number, departments, users and templates in its own language.')}
        action={group && <button className="btn btn-primary" onClick={() => setAdding(true)}>{t('Add office')}</button>}
      />
      <ErrorNote error={error ?? numError} />
      {adding && <OfficeForm onDone={() => { setAdding(false); void reload(); }} onCancel={() => setAdding(false)} />}
      {loading && !data ? <Loading /> : (
        <div className="tiles">
          {data?.data.map((o) => (
            <section className="card" key={o.id}>
              <div className="card-head">
                <span className="office-head"><span className="cc">{o.country_code}</span><h2>{o.name}</h2></span>
                <span className={`badge ${o.phone_numbers.length ? 'badge-good' : 'badge-warn'}`}>{o.phone_numbers.length ? 'Live' : t('No number yet')}</span>
              </div>
              <dl className="kv">
                <dt>{t('WhatsApp numbers')}</dt>
                <dd>{o.phone_numbers.map((p) => p.display_phone ?? p.phone_number_id).join(', ') || '—'}</dd>
                <dt>{t('Template languages')}</dt>
                <dd>{o.languages.map((l) => LANG_NAME[l] ?? l).join(', ')}</dd>
                <dt>{t('Departments')}</dt>
                <dd>{o.departments}</dd>
                <dt>{t('Users')}</dt>
                <dd>{o.users}</dd>
                <dt>{t('Sent this month')}</dt>
                <dd>{o.sent_this_month.toLocaleString()}</dd>
                <dt>{t('ChatShout invoice')}</dt>
                <dd>{o.billing === 'group' ? t('Group invoice') : t('Own invoice')}</dd>
              </dl>
              {o.phone_numbers.map((p) => (
                <div className="number-settings" key={p.phone_number_id}>
                  <strong>{p.display_phone ?? p.phone_number_id}</strong>
                  <label>
                    {t('New chats go to')}
                    <select value={p.default_department_id ?? ''} onChange={(e) => setNumber(p.phone_number_id, { default_department_id: e.target.value || null })}>
                      <option value="">{t('No department')}</option>
                      {depts.data?.data.filter((d) => d.office_id === o.id).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                    </select>
                  </label>
                  <label className="check">
                    <input type="checkbox" checked={p.coexistence} onChange={(e) => setNumber(p.phone_number_id, { coexistence: e.target.checked })} />
                    {t('Also used in the WhatsApp Business app on a phone (coexistence)')}
                  </label>
                </div>
              ))}
              {group && data.data.length > 1 && !o.phone_numbers.length && (
                <div>
                  <button
                    className="btn btn-small btn-ghost btn-danger"
                    onClick={async () => {
                      if (!confirm(`${t('Delete')}: ${o.name}?`)) return;
                      await api(`/v1/offices/${o.id}`, { method: 'DELETE' });
                      void reload();
                    }}
                  >
                    {t('Delete')}
                  </button>
                </div>
              )}
            </section>
          ))}
        </div>
      )}
    </>
  );
}

function OfficeForm({ onDone, onCancel }: { onDone: () => void; onCancel: () => void }) {
  const [f, setF] = useState({ name: '', country_code: 'GY', languages: ['en'], billing: 'group' });
  const save = useSubmit(async () => {
    await api('/v1/offices', { method: 'POST', body: f });
    onDone();
  });
  return (
    <Card title={t('Add office')}>
      <form className="form" onSubmit={save.submit}>
        <div className="row">
          <Field label={t('Country')}>
            <select
              value={f.country_code}
              onChange={(e) => setF({ ...f, country_code: e.target.value, name: f.name || (COUNTRIES.find((c) => c[0] === e.target.value)?.[1] ?? '') })}
            >
              {COUNTRIES.map(([c, n]) => <option key={c} value={c}>{n}</option>)}
            </select>
          </Field>
          <Field label={t('Name')}><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder={COUNTRIES.find((c) => c[0] === f.country_code)?.[1]} required /></Field>
          <Field label={t('ChatShout invoice')}>
            <select value={f.billing} onChange={(e) => setF({ ...f, billing: e.target.value })}>
              <option value="group">{t('Group invoice')}</option>
              <option value="own">{t('Own invoice')}</option>
            </select>
          </Field>
        </div>
        <Field label={t('Template languages')}>
          <div className="chips">
            {Object.entries(LANG_NAME).map(([code, name]) => {
              const on = f.languages.includes(code);
              return (
                <button type="button" key={code} className={`chip ${on ? 'on' : ''}`} aria-pressed={on}
                  onClick={() => setF({ ...f, languages: on ? f.languages.filter((l) => l !== code) : [...f.languages, code] })}>
                  {name}
                </button>
              );
            })}
          </div>
        </Field>
        <ErrorNote error={save.error} />
        <div className="row"><button className="btn btn-primary" disabled={save.busy}>{t('Save')}</button><button type="button" className="btn btn-ghost" onClick={onCancel}>{t('Cancel')}</button></div>
      </form>
    </Card>
  );
}

import { useMemo, useState } from 'react';
import { api, dateTime, ROLE_LABEL, type Me, type Role } from '../api';
import { useApi } from '../hooks';
import { t } from '../i18n';
import { Card, Empty, ErrorNote, Field, Loading, OneTimeSecret, PageHeader, useSubmit } from '../ui';

interface User {
  id: string;
  email: string;
  name: string;
  role: Exclude<Role, 'operator'>;
  office_id: string | null;
  department_ids: string[];
  overrides: Record<string, boolean>;
  permissions: string[];
  disabled_at: string | null;
  last_login_at: string | null;
}
interface Office { id: string; name: string; country_code: string }
interface Department { id: string; name: string; office_id: string; office_name: string; users: number }
interface Catalogue { permissions: string[]; roles: User['role'][]; defaults: Record<User['role'], string[]> }

export function Team({ me }: { me: Me }) {
  const users = useApi<{ data: User[] }>('/v1/users');
  const offices = useApi<{ data: Office[] }>('/v1/offices');
  const depts = useApi<{ data: Department[] }>('/v1/departments');
  const cat = useApi<Catalogue>('/v1/permissions');
  const [editing, setEditing] = useState<User | null>(null);
  const [created, setCreated] = useState<{ email: string; password: string } | null>(null);
  const officeList = offices.data?.data ?? [];
  const deptList = depts.data?.data ?? [];
  const multiOffice = officeList.length > 1 || !me.user.office_id;

  const deptName = useMemo(() => Object.fromEntries(deptList.map((d) => [d.id, d.name])), [deptList]);
  const officeName = useMemo(() => Object.fromEntries(officeList.map((o) => [o.id, o.name])), [officeList]);

  return (
    <>
      <PageHeader title={t('Team & departments')} sub={t('Every change is kept in the audit trail.')} />
      <Departments offices={officeList} depts={deptList} reload={depts.reload} error={depts.error} />
      <Card title={t('Invite user')}>
        {created && <OneTimeSecret label={t('Temporary password for {email}', { email: created.email })} value={created.password} onDone={() => setCreated(null)} />}
        <Invite
          me={me}
          offices={officeList}
          depts={deptList}
          onCreated={(c) => {
            setCreated(c);
            void users.reload();
            void depts.reload();
          }}
        />
      </Card>
      <Card title={t('Users')}>
        <ErrorNote error={users.error} />
        {users.loading && !users.data ? <Loading /> : !users.data?.data.length ? <Empty>{t('No one yet.')}</Empty> : (
          <table className="table">
            <thead>
              <tr><th>{t('Name')}</th><th>{t('Role')}</th>{multiOffice && <th>{t('Office')}</th>}<th>{t('Departments')}</th><th>{t('Last sign-in')}</th><th></th></tr>
            </thead>
            <tbody>
              {users.data.data.map((u) => (
                <tr key={u.id} className={u.disabled_at ? 'dim' : ''}>
                  <td><strong>{u.name}</strong><div className="muted small">{u.email}</div></td>
                  <td><span className={`badge badge-role-${u.role}`}>{t(ROLE_LABEL[u.role])}</span>{Object.keys(u.overrides ?? {}).length > 0 && <span className="badge" title={t('Permissions')}>+{Object.keys(u.overrides).length}</span>}</td>
                  {multiOffice && <td>{u.office_id ? officeName[u.office_id] : t('All offices')}</td>}
                  <td>{u.department_ids.length ? u.department_ids.map((d) => deptName[d]).filter(Boolean).join(', ') : u.role === 'company_admin' ? t('All departments') : '—'}</td>
                  <td>{dateTime(u.last_login_at)}</td>
                  <td className="right nowrap">
                    {u.id !== me.user.id && (
                      <>
                        <button className="btn btn-small" onClick={() => setEditing(u)}>{t('Edit')}</button>{' '}
                        <button
                          className={`btn btn-small ${u.disabled_at ? '' : 'btn-danger'}`}
                          onClick={async () => {
                            await api(`/v1/users/${u.id}`, { method: 'PATCH', body: { disabled: !u.disabled_at } });
                            void users.reload();
                          }}
                        >
                          {u.disabled_at ? t('Enable') : t('Disable')}
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      {editing && cat.data && (
        <EditUser
          me={me}
          user={editing}
          cat={cat.data}
          offices={officeList}
          depts={deptList}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void users.reload();
            void depts.reload();
          }}
        />
      )}
    </>
  );
}

function Departments({ offices, depts, reload, error }: { offices: Office[]; depts: Department[]; reload: () => void; error: string | null }) {
  const [name, setName] = useState('');
  const [office, setOffice] = useState('');
  const add = useSubmit(async () => {
    await api('/v1/departments', { method: 'POST', body: { name, office_id: office || offices[0]?.id } });
    setName('');
    reload();
  });
  return (
    <Card title={t('Departments')}>
      <p className="muted">{t('Each department has its own users, templates and inbox queue.')}</p>
      <ErrorNote error={error} />
      {depts.length > 0 && (
        <div className="tiles">
          {depts.map((d) => (
            <div className="tile" key={d.id}>
              <strong>{d.name}</strong>
              <span className="muted small">{offices.length > 1 ? `${d.office_name} · ` : ''}{t('Users')}: {d.users}</span>
              <div>
                <button
                  className="btn btn-small btn-ghost"
                  onClick={async () => {
                    const next = prompt(t('New name for {name}', { name: d.name }), d.name)?.trim();
                    if (!next || next === d.name) return;
                    try {
                      await api(`/v1/departments/${d.id}`, { method: 'PATCH', body: { name: next } });
                      reload();
                    } catch (e) {
                      alert((e as Error).message);
                    }
                  }}
                >
                  {t('Rename')}
                </button>
                <button
                  className="btn btn-small btn-ghost btn-danger"
                  onClick={async () => {
                    if (!confirm(`${t('Delete')}: ${d.name}?`)) return;
                    await api(`/v1/departments/${d.id}`, { method: 'DELETE' });
                    reload();
                  }}
                >
                  {t('Delete')}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
      <form className="row" onSubmit={add.submit}>
        <Field label={t('New department')}><input value={name} onChange={(e) => setName(e.target.value)} required maxLength={100} /></Field>
        {offices.length > 1 && (
          <Field label={t('Office')}>
            <select value={office} onChange={(e) => setOffice(e.target.value)}>
              {offices.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
            </select>
          </Field>
        )}
        <div className="field-end"><button className="btn btn-primary" disabled={add.busy}>{t('Add')}</button></div>
      </form>
      <ErrorNote error={add.error} />
    </Card>
  );
}

function DeptChips({ depts, officeId, value, onChange }: { depts: Department[]; officeId: string | null; value: string[]; onChange: (v: string[]) => void }) {
  const list = depts.filter((d) => !officeId || d.office_id === officeId);
  const multi = new Set(depts.map((d) => d.office_id)).size > 1;
  if (!list.length) return <span className="muted small">—</span>;
  return (
    <div className="chips">
      {list.map((d) => {
        const on = value.includes(d.id);
        return (
          <button type="button" key={d.id} className={`chip ${on ? 'on' : ''}`} aria-pressed={on} onClick={() => onChange(on ? value.filter((x) => x !== d.id) : [...value, d.id])}>
            {d.name}{!officeId && multi ? ` · ${d.office_name}` : ''}
          </button>
        );
      })}
    </div>
  );
}

function Invite({ me, offices, depts, onCreated }: { me: Me; offices: Office[]; depts: Department[]; onCreated: (c: { email: string; password: string }) => void }) {
  const empty = { name: '', email: '', role: 'company_user' as User['role'], office_id: me.user.office_id ?? '', department_ids: [] as string[] };
  const [f, setF] = useState(empty);
  const add = useSubmit(async () => {
    const r = await api<{ user: User; password?: string }>('/v1/users', {
      method: 'POST',
      body: { name: f.name, email: f.email, role: f.role, office_id: f.office_id || null, department_ids: f.department_ids },
    });
    if (r.password) onCreated({ email: r.user.email, password: r.password });
    setF(empty);
  });
  return (
    <form className="form" onSubmit={add.submit}>
      <div className="row">
        <Field label={t('Name')}><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required /></Field>
        <Field label={t('Email')}><input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} required /></Field>
        <Field label={t('Role')}>
          <select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as User['role'] })}>
            {(['company_user', 'company_admin', 'developer'] as const).map((r) => <option key={r} value={r}>{t(ROLE_LABEL[r])}</option>)}
          </select>
        </Field>
        {!me.user.office_id && offices.length > 1 && (
          <Field label={t('Office')}>
            <select value={f.office_id} onChange={(e) => setF({ ...f, office_id: e.target.value, department_ids: [] })}>
              <option value="">{t('All offices')}</option>
              {offices.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
            </select>
          </Field>
        )}
      </div>
      <Field label={t('Departments')}>
        <DeptChips depts={depts} officeId={f.office_id || null} value={f.department_ids} onChange={(v) => setF({ ...f, department_ids: v })} />
      </Field>
      <ErrorNote error={add.error} />
      <div><button className="btn btn-primary" disabled={add.busy}>{t('Invite user')}</button></div>
    </form>
  );
}

function EditUser(props: { me: Me; user: User; cat: Catalogue; offices: Office[]; depts: Department[]; onClose: () => void; onSaved: () => void }) {
  const { me, user, cat, offices, depts } = props;
  const [role, setRole] = useState(user.role);
  const [officeId, setOfficeId] = useState(user.office_id ?? '');
  const [deptIds, setDeptIds] = useState(user.department_ids);
  const [overrides, setOverrides] = useState<Record<string, boolean>>(user.overrides ?? {});
  const defaults = cat.defaults[role];
  const has = (p: string) => (p in overrides ? overrides[p] : defaults.includes(p));
  const toggle = (p: string) => {
    const next = { ...overrides };
    const want = !has(p);
    if (want === defaults.includes(p)) delete next[p];
    else next[p] = want;
    setOverrides(next);
  };
  const save = useSubmit(async () => {
    await api(`/v1/users/${user.id}`, {
      method: 'PATCH',
      body: { role, office_id: officeId || null, department_ids: deptIds, permissions: overrides },
    });
    props.onSaved();
  });
  return (
    <div className="drawer" role="dialog" aria-label={user.name}>
      <div className="drawer-head"><h2>{user.name}</h2><button className="btn btn-ghost btn-small" onClick={props.onClose}>{t('Cancel')}</button></div>
      <form className="form" onSubmit={save.submit}>
        <Field label={t('Role')}>
          <select value={role} onChange={(e) => { setRole(e.target.value as User['role']); setOverrides({}); }}>
            {cat.roles.map((r) => <option key={r} value={r}>{t(ROLE_LABEL[r])}</option>)}
          </select>
        </Field>
        {!me.user.office_id && offices.length > 1 && (
          <Field label={t('Office')}>
            <select value={officeId} onChange={(e) => { setOfficeId(e.target.value); setDeptIds([]); }}>
              <option value="">{t('All offices')}</option>
              {offices.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
            </select>
          </Field>
        )}
        <Field label={t('Departments')}><DeptChips depts={depts} officeId={officeId || null} value={deptIds} onChange={setDeptIds} /></Field>
        <fieldset className="form" style={{ border: 0, padding: 0, margin: 0 }}>
          <legend className="field-label">{t('Permissions')}</legend>
          <div className="perm-grid">
            {cat.permissions.map((p) => (
              <label key={p} className={`check ${p in overrides ? 'changed' : ''}`}>
                <input type="checkbox" checked={has(p)} onChange={() => toggle(p)} /> {t(p)}
              </label>
            ))}
          </div>
          <span className="field-hint">{t('From the role')}: {t(ROLE_LABEL[role])}</span>
        </fieldset>
        <ErrorNote error={save.error} />
        <div><button className="btn btn-primary" disabled={save.busy}>{t('Save')}</button></div>
      </form>
    </div>
  );
}

import { useState } from 'react';
import { api, dateTime, type Me } from '../api';
import { useApi } from '../hooks';
import { Card, Empty, ErrorNote, Field, Loading, OneTimeSecret, PageHeader, useSubmit } from '../ui';

interface User {
  id: string;
  email: string;
  name: string;
  role: string;
  disabled_at: string | null;
  last_login_at: string | null;
}

export function Team({ me }: { me: Me }) {
  const { data, error, loading, reload } = useApi<{ data: User[] }>('/v1/users');
  const [f, setF] = useState({ name: '', email: '', role: 'agent' });
  const [created, setCreated] = useState<{ email: string; password: string } | null>(null);
  const add = useSubmit(async () => {
    const r = await api<{ user: User; password?: string }>('/v1/users', { method: 'POST', body: f });
    if (r.password) setCreated({ email: r.user.email, password: r.password });
    setF({ name: '', email: '', role: 'agent' });
    void reload();
  });
  const toggle = async (u: User) => {
    await api(`/v1/users/${u.id}`, { method: 'PATCH', body: { disabled: !u.disabled_at } });
    void reload();
  };
  return (
    <>
      <PageHeader title="Team" sub="Owners manage everything. Agents can send and read messages." />
      <Card title="Add a person">
        {created && <OneTimeSecret label={`Temporary password for ${created.email}`} value={created.password} onDone={() => setCreated(null)} />}
        <form className="row" onSubmit={add.submit}>
          <Field label="Name"><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required /></Field>
          <Field label="Email"><input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} required /></Field>
          <Field label="Role">
            <select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>
              <option value="agent">Agent</option>
              <option value="owner">Owner</option>
            </select>
          </Field>
          <div className="field-end"><button className="btn btn-primary" disabled={add.busy}>Add</button></div>
        </form>
        <ErrorNote error={add.error} />
      </Card>
      <Card title="People">
        <ErrorNote error={error} />
        {loading && !data ? <Loading /> : !data?.data.length ? <Empty>No one yet.</Empty> : (
          <table className="table">
            <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Last sign-in</th><th></th></tr></thead>
            <tbody>
              {data.data.map((u) => (
                <tr key={u.id} className={u.disabled_at ? 'dim' : ''}>
                  <td>{u.name}</td>
                  <td>{u.email}</td>
                  <td>{u.role}</td>
                  <td>{dateTime(u.last_login_at)}</td>
                  <td className="right">
                    {u.id !== me.user.id && (
                      <button className={`btn btn-small ${u.disabled_at ? '' : 'btn-danger'}`} onClick={() => void toggle(u)}>
                        {u.disabled_at ? 'Enable' : 'Disable'}
                      </button>
                    )}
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

import { useState } from 'react';
import { api } from '../api';
import { Card, ErrorNote, Field, PageHeader, useSubmit } from '../ui';

export function Account() {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [done, setDone] = useState(false);
  const { busy, error, submit } = useSubmit(async () => {
    await api('/auth/password', { method: 'POST', body: { current, next } });
    setDone(true);
    setCurrent('');
    setNext('');
  });
  return (
    <>
      <PageHeader title="Account" />
      <Card title="Change password">
        <form className="form narrow" onSubmit={submit}>
          <Field label="Current password"><input type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} required /></Field>
          <Field label="New password" hint="At least 10 characters"><input type="password" autoComplete="new-password" minLength={10} value={next} onChange={(e) => setNext(e.target.value)} required /></Field>
          <ErrorNote error={error} />
          {done && <p className="note note-ok" role="status">Password changed. Other devices were signed out.</p>}
          <button className="btn btn-primary" disabled={busy}>Change password</button>
        </form>
      </Card>
    </>
  );
}

import { useState } from 'react';
import { api } from '../api';
import { Card, ErrorNote, Field, PageHeader, useSubmit } from '../ui';
import { t } from '../i18n';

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
      <PageHeader title={t('Account')} />
      <Card title={t('Change password')}>
        <form className="form narrow" onSubmit={submit}>
          <Field label={t('Current password')}><input type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} required /></Field>
          <Field label={t('New password')} hint={t('At least 10 characters')}><input type="password" autoComplete="new-password" minLength={10} value={next} onChange={(e) => setNext(e.target.value)} required /></Field>
          <ErrorNote error={error} />
          {done && <p className="note note-ok" role="status">{t('Password changed. Other devices were signed out.')}</p>}
          <button className="btn btn-primary" disabled={busy}>{t('Change password')}</button>
        </form>
      </Card>
    </>
  );
}

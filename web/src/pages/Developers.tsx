import { useEffect, useState } from 'react';
import { api, dateTime } from '../api';
import { useApi } from '../hooks';
import { Card, Empty, ErrorNote, Field, Loading, OneTimeSecret, PageHeader, useSubmit } from '../ui';
import { t } from '../i18n';

interface Key {
  id: string;
  name: string;
  prefix: string;
  last_used_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

export function Developers() {
  return (
    <>
      <PageHeader title={t('API & webhooks')} sub="Connect your own systems: send messages with an API key, receive events on your webhook." />
      <ApiKeys />
      <Webhook />
      <Card title="Quick start">
        <pre className="code">{`curl -X POST ${location.origin}/v1/messages \\
  -H "Authorization: Bearer <your API key>" \\
  -H "Content-Type: application/json" \\
  -d '{"to":"5978123456","type":"template",
       "template":{"name":"hello_world","language":{"code":"en_US"}}}'`}</pre>
      </Card>
    </>
  );
}

function ApiKeys() {
  const { data, error, loading, reload } = useApi<{ data: Key[] }>('/v1/api-keys');
  const [name, setName] = useState('');
  const [created, setCreated] = useState<string | null>(null);
  const create = useSubmit(async () => {
    const r = await api<{ key: string }>('/v1/api-keys', { method: 'POST', body: { name } });
    setCreated(r.key);
    setName('');
    void reload();
  });
  const revoke = async (k: Key) => {
    if (!window.confirm(`Revoke "${k.name}"? Systems using it will stop working.`)) return;
    await api(`/v1/api-keys/${k.id}`, { method: 'DELETE' });
    void reload();
  };
  return (
    <Card title="API keys">
      {created && <OneTimeSecret label="New API key" value={created} onDone={() => setCreated(null)} />}
      <form className="inline-form" onSubmit={create.submit}>
        <input placeholder="Key name, e.g. Core banking" value={name} onChange={(e) => setName(e.target.value)} required aria-label="Key name" />
        <button className="btn btn-primary" disabled={create.busy}>Create key</button>
      </form>
      <ErrorNote error={create.error ?? error} />
      {loading && !data ? <Loading /> : !data?.data.length ? <Empty>No API keys yet.</Empty> : (
        <table className="table">
          <thead><tr><th>Name</th><th>Key</th><th>Created</th><th>Last used</th><th></th></tr></thead>
          <tbody>
            {data.data.map((k) => (
              <tr key={k.id} className={k.revoked_at ? 'dim' : ''}>
                <td>{k.name}</td>
                <td><code>{k.prefix}…</code></td>
                <td>{dateTime(k.created_at)}</td>
                <td>{dateTime(k.last_used_at)}</td>
                <td className="right">{k.revoked_at ? 'Revoked' : <button className="btn btn-small btn-danger" onClick={() => void revoke(k)}>Revoke</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}

function Webhook() {
  const { data, error, loading, reload } = useApi<{ url: string | null; enabled?: boolean }>('/v1/webhook-endpoint');
  const [url, setUrl] = useState('');
  const [enabled, setEnabled] = useState(true);
  const [secret, setSecret] = useState<string | null>(null);
  useEffect(() => {
    if (data) {
      setUrl(data.url ?? '');
      setEnabled(data.enabled ?? true);
    }
  }, [data]);
  const save = (rotate: boolean) =>
    api<{ secret?: string }>('/v1/webhook-endpoint', { method: 'PUT', body: { url, enabled, rotate_secret: rotate } }).then((r) => {
      if (r.secret) setSecret(r.secret);
      void reload();
    });
  const saving = useSubmit(() => save(false));
  const rotating = useSubmit(() => save(true));
  if (loading && !data) return <Card title="Webhook"><Loading /></Card>;
  return (
    <Card title="Webhook">
      <p className="muted">
        We POST incoming messages and delivery updates here. Check the <code>X-Gateway-Signature</code> header:
        <code> v1 = HMAC-SHA256(secret, "&lt;t&gt;.&lt;body&gt;")</code>.
      </p>
      {secret && <OneTimeSecret label="Signing secret" value={secret} onDone={() => setSecret(null)} />}
      <form className="form" onSubmit={saving.submit}>
        <Field label="Endpoint URL"><input type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://your-system.example/whatsapp" required /></Field>
        <label className="check"><input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} /> Send events</label>
        <ErrorNote error={saving.error ?? rotating.error ?? error} />
        <div className="row">
          <button className="btn btn-primary" disabled={saving.busy}>Save</button>
          {data?.url && <button type="button" className="btn" disabled={rotating.busy} onClick={() => void rotating.submit()}>New signing secret</button>}
        </div>
      </form>
    </Card>
  );
}

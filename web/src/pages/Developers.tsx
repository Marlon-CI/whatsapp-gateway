import { useEffect, useState } from 'react';
import { api, dateTime, money } from '../api';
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
      <OwnAi />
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

interface AiSettings {
  ai_agent: boolean;
  model: string;
  own_key: { last4: string; status: 'ok' | 'failed'; error: string | null; failed_at: string | null; updated_at: string } | null;
  own_key_prices: { addon_cents: number; per_reply_cents: number };
  usage: { answers: number; own_answers: number; handovers: number };
}

/** The company's own Claude key for the AI agent. Saved encrypted; only the last 4 characters are shown. */
function OwnAi() {
  const { data, error, loading, reload } = useApi<AiSettings>('/v1/ai-settings');
  const [key, setKey] = useState('');
  const save = useSubmit(async () => {
    await api('/v1/ai-settings/key', { method: 'PUT', body: { api_key: key } });
    setKey('');
    void reload();
  });
  const drop = useSubmit(async () => {
    if (!window.confirm(t('Remove your own AI key? The AI agent then runs on Lucelence’s AI again, with the normal add-on prices.'))) return;
    await api('/v1/ai-settings/key', { method: 'DELETE' });
    void reload();
  });
  if (loading && !data) return <Card title={t('Your own AI (Claude)')}><Loading /></Card>;
  if (error || !data) return <Card title={t('Your own AI (Claude)')}><ErrorNote error={error} /></Card>;
  const k = data.own_key;
  return (
    <Card title={t('Your own AI (Claude)')}>
      <p className="muted">
        {t('The AI agent in your chatbots uses Claude. You can use Lucelence’s AI (part of the AI add-on), or connect your own Anthropic account. Anthropic then bills you directly, and on your ChatShout invoice you pay the add-on fee ({fee} a month) plus {price} per AI reply.', {
          fee: money(data.own_key_prices.addon_cents),
          price: `$${(data.own_key_prices.per_reply_cents / 100).toFixed(3).replace(/0$/, '')}`,
        })}
      </p>
      {!data.ai_agent && <p className="note note-info">{t('The AI agent add-on is off. Ask Lucelence to switch it on.')}</p>}
      {k && (
        <p className={`note ${k.status === 'ok' ? 'note-ok' : 'note-error'}`} role="status">
          {k.status === 'ok'
            ? t('Your own key ending in {last4} is in use.', { last4: k.last4 })
            : t('Your own key ending in {last4} does not work: {error} The AI hands chats to your colleagues until you save a working key.', { last4: k.last4, error: k.error ?? '' })}
        </p>
      )}
      <form className="form" onSubmit={save.submit}>
        <Field label={k ? t('Replace the key') : t('Anthropic API key')} hint={t('Starts with sk-ant-. Create it at console.anthropic.com under API keys. We check it before saving and store it encrypted.')}>
          <input type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} placeholder="sk-ant-…" required />
        </Field>
        <ErrorNote error={save.error ?? drop.error} />
        <div className="row">
          <button className="btn btn-primary" disabled={save.busy}>{save.busy ? t('Checking…') : t('Check and save')}</button>
          {k && <button type="button" className="btn btn-danger" disabled={drop.busy} onClick={() => void drop.submit()}>{t('Remove key')}</button>}
        </div>
      </form>
    </Card>
  );
}

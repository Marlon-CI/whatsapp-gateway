import { t } from './i18n';
import { useState, type ReactNode, type FormEvent } from 'react';

export function PageHeader({ title, sub, action }: { title: string; sub?: string; action?: ReactNode }) {
  return (
    <header className="page-header">
      <div>
        <h1>{title}</h1>
        {sub && <p className="muted">{sub}</p>}
      </div>
      {action}
    </header>
  );
}

export function Card({ title, children, action }: { title?: string; children: ReactNode; action?: ReactNode }) {
  return (
    <section className="card">
      {(title || action) && (
        <div className="card-head">
          {title && <h2>{title}</h2>}
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

export function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <div className="stat">
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
      {hint && <div className="stat-hint">{hint}</div>}
    </div>
  );
}

export function ErrorNote({ error }: { error: string | null }) {
  return error ? (
    <p className="note note-error" role="alert">
      {error}
    </p>
  ) : null;
}

export function Loading() {
  return <p className="muted">{t('Loading…')}</p>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="empty">{children}</p>;
}

/** A value shown once (new API key, secret, password) with a copy button. */
export function OneTimeSecret({ label, value, onDone }: { label: string; value: string; onDone?: () => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="note note-secret" role="status">
      <strong>{label}</strong>
      <p className="muted">{t('Copy it now. It will not be shown again.')}</p>
      <div className="secret-row">
        <code>{value}</code>
        <button
          type="button"
          className="btn btn-small"
          onClick={async () => {
            await navigator.clipboard.writeText(value);
            setCopied(true);
          }}
        >
          {copied ? t('Copied') : t('Copy')}
        </button>
        {onDone && (
          <button type="button" className="btn btn-small btn-ghost" onClick={onDone}>
            {t('Done')}
          </button>
        )}
      </div>
    </div>
  );
}

export function StatusBadge({ status }: { status: string }) {
  const tone =
    status === 'failed' || status === 'suspended'
      ? 'bad'
      : status === 'read' || status === 'delivered' || status === 'active' || status === 'APPROVED'
        ? 'good'
        : status === 'received'
          ? 'info'
          : status === 'REJECTED'
            ? 'bad'
            : 'neutral';
  return <span className={`badge badge-${tone}`}>{status.toLowerCase()}</span>;
}

/** Form wrapper that tracks submitting state and errors. */
export function useSubmit<T>(fn: () => Promise<T>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    setBusy(true);
    setError(null);
    try {
      return await fn();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, submit };
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  );
}

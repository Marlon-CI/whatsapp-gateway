import { useState } from 'react';
import { api, type Me } from '../api';
import { useApi } from '../hooks';
import { t } from '../i18n';
import { ErrorNote, PageHeader, useSubmit } from '../ui';

interface Office { id: string; name: string; phone_numbers: { display_phone: string | null; verified_name: string | null }[] }

const META_BILLING = 'https://business.facebook.com/billing_hub/payment_settings';

function Step({ n, title, state, children }: { n: number; title: string; state: 'done' | 'now' | 'next'; children: React.ReactNode }) {
  return (
    <section className={`step ${state}`}>
      <span className="step-num" aria-hidden="true">{state === 'done' ? '✓' : n}</span>
      <div className="step-body">
        <div className="card-head">
          <h2>{title}</h2>
          {state === 'done' && <span className="badge badge-good">{t('Done')}</span>}
          {state === 'now' && <span className="badge badge-warn">{t('Your next step')}</span>}
        </div>
        {children}
      </div>
    </section>
  );
}

export function Setup({ me }: { me: Me }) {
  const offices = useApi<{ data: Office[] }>('/v1/offices');
  const users = useApi<{ data: unknown[] }>('/v1/users');
  const [billingDone, setBillingDone] = useState(() => localStorage.getItem(`chatshout.billing.${me.tenant?.id}`) === '1');
  const numbers = offices.data?.data.flatMap((o) => o.phone_numbers.map((p) => ({ ...p, office: o.name }))) ?? [];
  const connected = numbers.length > 0;
  const link = useSubmit(async () => {
    const r = await api<{ url: string }>('/v1/onboarding-link', { method: 'POST' });
    window.open(r.url, '_blank', 'noopener');
  });
  const teamDone = (users.data?.data.length ?? 0) > 1;
  // On the YCloud backend Lucelence pays Meta and puts the charges on the ChatShout invoice: no card at Meta.
  const viaYCloud = me.tenant?.messaging_provider === 'ycloud';
  const paymentDone = viaYCloud || billingDone;
  return (
    <>
      <PageHeader title={t('Set up WhatsApp')} sub={me.tenant?.name} />
      <div className="steps">
        <Step n={1} title={t('Company details')} state="done">
          <p className="muted">{me.tenant?.name} · {offices.data?.data.map((o) => o.name).join(', ')}</p>
        </Step>
        <Step n={2} title={t('Connect your WhatsApp Business number')} state={connected ? 'done' : 'now'}>
          {connected ? (
            <ul className="list">
              {numbers.map((p, i) => <li key={i}><strong>{p.display_phone}</strong> · {p.verified_name} · {p.office}</li>)}
            </ul>
          ) : (
            <p className="muted">
              {viaYCloud
                ? 'A ChatShout signup page opens. Click Continue with Meta, choose your business portfolio and verify the number with the SMS code. You need admin rights on your company’s Meta business portfolio. Your number appears here within a minute.'
                : 'Sign in with Facebook in Meta\'s window, choose your business portfolio and verify the number with the SMS code. You need admin rights on your company\'s Meta business portfolio.'}
            </p>
          )}
          <div><button className={`btn ${connected ? '' : 'btn-primary'}`} onClick={() => void link.submit()} disabled={link.busy}>{t('Connect a number')} ↗</button></div>
          <ErrorNote error={link.error} />
        </Step>
        {viaYCloud ? (
          <Step n={3} title={t('WhatsApp charges')} state={connected ? 'done' : 'next'}>
            <p className="muted">Meta’s charges for your messages are paid by ChatShout and appear on your monthly ChatShout invoice. You don’t need to add a card at Meta.</p>
          </Step>
        ) : (
        <Step n={3} title={t('Add a payment method at Meta')} state={!connected ? 'next' : billingDone ? 'done' : 'now'}>
          <p className="muted">
            Meta bills you directly for WhatsApp messages. You add your credit card in Meta's own Billing page, not in ChatShout. We never see or store your card.
            Until a card is added you can only reply to customers who message you first.
          </p>
          <div className="row">
            <a className="btn btn-primary" href={META_BILLING} target="_blank" rel="noopener noreferrer">{t('Open Meta Billing')} ↗</a>
            <label className="check">
              <input
                type="checkbox"
                checked={billingDone}
                onChange={(e) => {
                  setBillingDone(e.target.checked);
                  localStorage.setItem(`chatshout.billing.${me.tenant?.id}`, e.target.checked ? '1' : '0');
                }}
              />
              I've added a card
            </label>
          </div>
        </Step>
        )}
        <Step n={4} title={t('Add your team and first template')} state={teamDone ? 'done' : connected && paymentDone ? 'now' : 'next'}>
          <p className="muted">Create departments, invite colleagues and send your first template to Meta for approval.</p>
          <div className="row"><a className="btn" href="#/team">{t('Team & departments')}</a><a className="btn" href="#/templates">{t('Templates')}</a></div>
        </Step>
      </div>
    </>
  );
}

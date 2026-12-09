import { useEffect, useState } from 'react';
import { api, can, getActAs, setActAs, ROLE_LABEL, type Me } from './api';
import { useRoute } from './hooks';
import { getLocale, PERMISSION_LABELS, setLocale, t, type Locale } from './i18n';
import { Loading, useSubmit, ErrorNote, Field } from './ui';
import { Overview } from './pages/Overview';
import { Inbox } from './pages/Inbox';
import { SavedReplies } from './pages/SavedReplies';
import { Broadcasts } from './pages/Broadcasts';
import { Chatbots } from './pages/Chatbots';
import { Messages } from './pages/Messages';
import { Templates } from './pages/Templates';
import { Developers } from './pages/Developers';
import { Team } from './pages/Team';
import { Offices } from './pages/Offices';
import { Audit } from './pages/Audit';
import { Setup } from './pages/Setup';
import { Account } from './pages/Account';
import { Clients } from './pages/Clients';
import { ClientDetail } from './pages/ClientDetail';
import { Billing } from './pages/Billing';
import { Reports } from './pages/Reports';
import { Plans } from './pages/Plans';
import { AdminInvoices } from './pages/AdminInvoices';
import { Help } from './pages/Help';
import { sectionForPage, type Audience } from './manual';

export function App() {
  const [me, setMe] = useState<Me | null>(null);
  const [brand, setBrand] = useState('ChatShout');
  const [checked, setChecked] = useState(false);
  const [locale, setLoc] = useState<Locale>(getLocale());

  const changeLocale = (l: Locale) => {
    setLocale(l);
    setLoc(l);
    if (me) void api('/auth/preferences', { method: 'PATCH', body: { locale: l } }).catch(() => {});
  };

  const refresh = async () => {
    try {
      const m = await api<Me>('/auth/me');
      setMe(m);
      setBrand(m.brand);
      setLocale(m.user.locale);
      setLoc(m.user.locale);
    } catch (e: any) {
      setMe(null);
      if (e.body?.brand) setBrand(e.body.brand);
    } finally {
      setChecked(true);
    }
  };
  useEffect(() => {
    void refresh();
  }, []);
  useEffect(() => {
    document.title = brand;
  }, [brand]);

  if (!checked) return <div className="center"><Loading /></div>;
  if (!me) return <Login key={locale} brand={brand} onDone={refresh} locale={locale} onLocale={changeLocale} />;
  return (
    <Shell
      key={locale}
      me={me}
      locale={locale}
      onLocale={changeLocale}
      onLogout={async () => {
        await api('/auth/logout', { method: 'POST' });
        setMe(null);
      }}
    />
  );
}

function LangSwitch({ locale, onLocale }: { locale: Locale; onLocale: (l: Locale) => void }) {
  return (
    <div className="lang-switch" role="group" aria-label={t('Language')}>
      {(['nl', 'en'] as const).map((l) => (
        <button key={l} type="button" className={l === locale ? 'on' : ''} aria-pressed={l === locale} onClick={() => onLocale(l)}>
          {l.toUpperCase()}
        </button>
      ))}
    </div>
  );
}

/** The ChatShout logo (white text, for dark backgrounds). A white-label brand name shows as text instead. */
function BrandLogo({ brand, className }: { brand: string; className: string }) {
  if (brand !== 'ChatShout') return <div className={`product-tag ${className}`}>{brand}</div>;
  return <img className={className} src="/app/brand/chatshout-logo-on-dark.svg" alt="ChatShout" />;
}

function MadeBy() {
  return (
    <div className="made-by">
      <span>{t('A product of')}</span>
      <img src="/app/lucelence-white.png" alt="Lucelence Solutions" />
    </div>
  );
}

function Login({ brand, onDone, locale, onLocale }: { brand: string; onDone: () => void; locale: Locale; onLocale: (l: Locale) => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const { busy, error, submit } = useSubmit(async () => {
    await api('/auth/login', { method: 'POST', body: { email, password } });
    onDone();
  });
  return (
    <div className="login-page">
      <section className="login-brand">
        <BrandLogo brand={brand} className="login-logo" />
        <div>
          <h1>{t('WhatsApp messaging for your business.')}</h1>
          <p>{t('Broadcasts, a shared support inbox, notifications from your own systems and chatbots, on the official WhatsApp Business Platform. From the team behind SMSShout.')}</p>
        </div>
        <div className="facts">
          <span>{t('Official Meta Cloud API')}</span>
          <span>{t('Support from Paramaribo')}</span>
          <LangSwitch locale={locale} onLocale={onLocale} />
        </div>
        <MadeBy />
      </section>
      <div className="login-form-wrap">
        <form className="login" onSubmit={submit}>
          <h1>{t('Sign in')}</h1>
          <p className="muted">{t('Use the email address your account manager set up.')}</p>
          <Field label={t('Email')}>
            <input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
          </Field>
          <Field label={t('Password')}>
            <input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          </Field>
          <ErrorNote error={error === 'invalid credentials' ? t('Email or password is wrong.') : error} />
          <button className="btn btn-primary btn-block" disabled={busy}>{busy ? t('Signing in…') : t('Sign in')}</button>
          <p className="fine">ChatShout is a product of Lucelence N.V. WhatsApp is a trademark of Meta Platforms, Inc.</p>
        </form>
      </div>
    </div>
  );
}

interface NavItem {
  path: string;
  label: string;
  href?: string;
}

/** Which parts of the manual a user reads first. */
function audienceOf(me: Me, actingInCompany: boolean): Audience[] {
  if (me.user.role === 'operator') return actingInCompany ? ['lucelence', 'group'] : ['lucelence'];
  if (me.user.role === 'company_admin') return [me.user.office_id ? 'office' : 'group'];
  return [me.user.role === 'company_it' ? 'it' : 'user'];
}

function Shell({ me: realMe, onLogout, locale, onLocale }: { me: Me; onLogout: () => void; locale: Locale; onLocale: (l: Locale) => void }) {
  const route = useRoute();
  const actAs = realMe.user.role === 'operator' ? getActAs() : null;
  // A Lucelence admin inside a company works as its group admin, with every permission.
  const me: Me = actAs
    ? { ...realMe, tenant: actAs, office: null, user: { ...realMe.user, tenant_id: actAs.id, office_id: null, permissions: Object.keys(PERMISSION_LABELS) } }
    : realMe;
  const operator = me.user.role === 'operator' && !actAs;
  // Company IT connects the company's own systems: it only needs API keys and webhooks.
  const it = me.user.role === 'company_it';
  const audience = audienceOf(realMe, !!actAs);
  // Help opens the manual at the part about the page you are on.
  const here = route[0];
  const helpSection = here && here !== 'help' ? sectionForPage(here, audience)?.id : undefined;
  const help: NavItem = { path: 'help', label: t('Help'), href: helpSection ? `#/help/${helpSection}` : '#/help' };
  const nav: NavItem[] = operator
    ? [{ path: 'clients', label: t('Clients') }, { path: 'invoices', label: t('Invoices') }, { path: 'plans', label: t('Plans') }, help, { path: 'account', label: t('Account') }]
    : it
    ? [
        ...(can(me, 'api.manage') ? [{ path: 'developers', label: t('API & webhooks') }] : []),
        help,
        { path: 'account', label: t('Account') },
      ]
    : [
        { path: 'overview', label: t('Overview') },
        ...(can(me, 'inbox.reply') ? [{ path: 'inbox', label: t('Inbox') }] : []),
        ...(can(me, 'broadcasts.send') || can(me, 'broadcasts.approve') ? [{ path: 'broadcasts', label: t('Broadcasts') }] : []),
        ...(can(me, 'chatbots.manage') ? [{ path: 'chatbots', label: t('Chatbots') }] : []),
        { path: 'messages', label: t('Messages') },
        ...(can(me, 'reports.view') ? [{ path: 'reports', label: t('Reports') }] : []),
        { path: 'templates', label: t('Templates') },
        ...(can(me, 'templates.manage') ? [{ path: 'replies', label: t('Saved replies') }] : []),
        ...(can(me, 'offices.manage') ? [{ path: 'setup', label: t('Set up WhatsApp') }, { path: 'offices', label: t('Offices') }] : []),
        ...(can(me, 'team.manage') ? [{ path: 'team', label: t('Team & departments') }] : []),
        ...(can(me, 'audit.view') ? [{ path: 'audit', label: t('Audit trail') }] : []),
        ...(can(me, 'api.manage') ? [{ path: 'developers', label: t('API & webhooks') }] : []),
        ...(can(me, 'billing.view') ? [{ path: 'billing', label: t('Billing') }] : []),
        help,
        { path: 'account', label: t('Account') },
      ];
  const current = route[0] ?? nav[0]!.path;
  const allowed = nav.some((n) => n.path === current);

  let page;
  if (!allowed) page = <p className="muted">{t('This page does not exist.')}</p>;
  else if (current === 'help') page = <Help key={locale} audience={audience} section={route[1]} />;
  else if (operator)
    page =
      current === 'clients' ? (route[1] ? <ClientDetail id={route[1]} /> : <Clients />)
      : current === 'invoices' ? <AdminInvoices key={route[1] ?? 'list'} sub={route.slice(1)} />
      : current === 'plans' ? <Plans />
      : <Account />;
  else
    page = {
      overview: <Overview />,
      inbox: <Inbox me={me} />,
      replies: <SavedReplies />,
      broadcasts: <Broadcasts key={route[1] ?? 'list'} me={me} id={route[1]} />,
      chatbots: <Chatbots key={route[1] ?? 'list'} me={me} id={route[1]} />,
      messages: <Messages />,
      reports: <Reports me={me} />,
      billing: <Billing key={route.join('/')} sub={route.slice(1)} />,
      templates: <Templates canEdit={can(me, 'templates.manage')} me={me} />,
      setup: <Setup me={me} />,
      offices: <Offices me={me} />,
      team: <Team me={me} />,
      audit: <Audit />,
      developers: <Developers />,
      account: <Account />,
    }[current];

  const initials = me.user.name.split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase()).join('');
  return (
    <div className={actAs ? 'shell acting' : 'shell'}>
      {actAs && (
        <div className="act-banner" role="status">
          {t('You are working in {name} as Lucelence admin.', { name: actAs.name })}
          <button
            className="btn btn-small"
            onClick={() => {
              setActAs(null);
              window.location.hash = `#/clients/${actAs.id}`;
              window.location.reload();
            }}
          >
            {t('Back to all clients')}
          </button>
        </div>
      )}
      <aside className="sidebar">
        <BrandLogo brand={me.brand} className="brand-logo" />
        <div className="tenant">
          {operator ? t('Lucelence admin') : me.tenant?.name}
          {me.office ? ` · ${me.office.name}` : !operator ? ` · ${t('All offices')}` : ''}
        </div>
        <nav aria-label="Main">
          {nav.map((n) => (
            <a key={n.path} href={n.href ?? `#/${n.path}`} className={n.path === current ? 'active' : ''} aria-current={n.path === current ? 'page' : undefined}>
              {n.label}
            </a>
          ))}
        </nav>
        <div className="sidebar-foot">
          <div className="who">
            <span className="avatar" aria-hidden="true">{initials}</span>
            <span><strong>{me.user.name}</strong><span>{t(ROLE_LABEL[me.user.role])}</span></span>
          </div>
          <div className="foot-row">
            <LangSwitch locale={locale} onLocale={onLocale} />
            <button className="btn btn-ghost btn-small" onClick={onLogout}>{t('Sign out')}</button>
          </div>
          <MadeBy />
        </div>
      </aside>
      <main className={current === 'inbox' && allowed ? 'main main-full' : current === 'chatbots' && route[1] && allowed ? 'main main-wide' : 'main'}>{page}</main>
    </div>
  );
}

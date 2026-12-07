import { useEffect, useState } from 'react';
import { api, type Me } from './api';
import { useRoute } from './hooks';
import { Loading, useSubmit, ErrorNote, Field } from './ui';
import { Overview } from './pages/Overview';
import { Messages } from './pages/Messages';
import { Templates } from './pages/Templates';
import { Developers } from './pages/Developers';
import { Team } from './pages/Team';
import { Account } from './pages/Account';
import { Clients } from './pages/Clients';
import { ClientDetail } from './pages/ClientDetail';

export function App() {
  const [me, setMe] = useState<Me | null>(null);
  const [brand, setBrand] = useState('Dashboard');
  const [checked, setChecked] = useState(false);

  const refresh = async () => {
    try {
      const m = await api<Me>('/auth/me');
      setMe(m);
      setBrand(m.brand);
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
  if (!me) return <Login brand={brand} onDone={refresh} />;
  return <Shell me={me} onLogout={async () => { await api('/auth/logout', { method: 'POST' }); setMe(null); }} />;
}

function Login({ brand, onDone }: { brand: string; onDone: () => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const { busy, error, submit } = useSubmit(async () => {
    await api('/auth/login', { method: 'POST', body: { email, password } });
    onDone();
  });
  return (
    <div className="center">
      <form className="card login" onSubmit={submit}>
        <div className="logo">{brand}</div>
        <h1>Sign in</h1>
        <Field label="Email">
          <input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
        </Field>
        <Field label="Password">
          <input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </Field>
        <ErrorNote error={error === 'invalid credentials' ? 'Email or password is wrong.' : error} />
        <button className="btn btn-primary btn-block" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
    </div>
  );
}

interface NavItem {
  path: string;
  label: string;
}

function Shell({ me, onLogout }: { me: Me; onLogout: () => void }) {
  const route = useRoute();
  const operator = me.user.role === 'operator';
  const owner = me.user.role === 'owner';
  const nav: NavItem[] = operator
    ? [{ path: 'clients', label: 'Clients' }, { path: 'account', label: 'Account' }]
    : [
        { path: 'overview', label: 'Overview' },
        { path: 'messages', label: 'Messages' },
        { path: 'templates', label: 'Templates' },
        ...(owner ? [{ path: 'developers', label: 'API & webhooks' }, { path: 'team', label: 'Team' }] : []),
        { path: 'account', label: 'Account' },
      ];
  const current = route[0] ?? nav[0]!.path;
  const allowed = nav.some((n) => n.path === current);

  let page;
  if (!allowed) page = <p className="muted">This page does not exist.</p>;
  else if (operator) page = current === 'clients' ? (route[1] ? <ClientDetail id={route[1]} /> : <Clients />) : <Account />;
  else
    page = {
      overview: <Overview />,
      messages: <Messages />,
      templates: <Templates canEdit={owner} />,
      developers: <Developers />,
      team: <Team me={me} />,
      account: <Account />,
    }[current];

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="logo">{me.brand}</div>
        <div className="tenant">{operator ? 'Operator' : me.tenant?.name}</div>
        <nav>
          {nav.map((n) => (
            <a key={n.path} href={`#/${n.path}`} className={n.path === current ? 'active' : ''} aria-current={n.path === current ? 'page' : undefined}>
              {n.label}
            </a>
          ))}
        </nav>
        <div className="sidebar-foot">
          <div className="muted small">{me.user.name}</div>
          <button className="btn btn-ghost btn-small" onClick={onLogout}>Sign out</button>
        </div>
      </aside>
      <main className="main">{page}</main>
    </div>
  );
}

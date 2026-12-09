import { createRoot } from 'react-dom/client';
import { useEffect, useState } from 'react';
import '@fontsource-variable/inter';
import '@fontsource-variable/archivo/wdth.css';
import '../src/styles.css';
import './demo.css';

// ---- make the page work inside a sandboxed frame ----
function memStorage(): Storage {
  const m = new Map<string, string>();
  return { get length() { return m.size; }, clear: () => m.clear(), getItem: (k) => m.get(k) ?? null, key: (i) => [...m.keys()][i] ?? null, removeItem: (k) => void m.delete(k), setItem: (k, v) => void m.set(k, String(v)) } as Storage;
}
for (const name of ['localStorage', 'sessionStorage'] as const) {
  try { window[name].setItem('__t', '1'); window[name].removeItem('__t'); } catch { Object.defineProperty(window, name, { value: memStorage(), configurable: true }); }
}
const nativeConfirm = window.confirm.bind(window), nativePrompt = window.prompt.bind(window), nativeAlert = window.alert.bind(window);
window.confirm = (msg?: string) => { const t = performance.now(); const r = nativeConfirm(msg); return r || performance.now() - t < 30 ? r || performance.now() - t < 30 : r; };
window.prompt = (msg?: string, def?: string) => { const t = performance.now(); const r = nativePrompt(msg, def); if (r === null && performance.now() - t < 30) return def ?? 'Graag aanpassen (demo)'; return r; };
window.alert = (msg?: any) => { const t = performance.now(); nativeAlert(msg); if (performance.now() - t < 30) showToast(String(msg)); };
try { const w = navigator.clipboard?.writeText?.bind(navigator.clipboard); if (navigator.clipboard) (navigator.clipboard as any).writeText = (s: string) => (w ? w(s).catch(() => undefined) : Promise.resolve()); } catch { /* ignore */ }
const nativeOpen = window.open.bind(window);
window.open = ((url?: string | URL, ...rest: any[]) => {
  if (String(url).includes('token=demo')) { showToast('In the live app this opens Meta\'s signup page, where the company connects its WhatsApp number and Meta account.'); return null; }
  return nativeOpen(url as any, ...rest);
}) as typeof window.open;

import { installMock, LOGINS, currentLogin, setLogin, onToast, store } from './mock';
import { App } from '../src/App';
installMock();

let toastSet: ((m: string | null) => void) | null = null;
function showToast(m: string) { toastSet?.(m); }
onToast(showToast);

declare const __DEMO_STAMP__: string;
const SAMPLE = 'Naam;Nummer;Polisnummer;Bedrag;Toestemming\n' + [
  ['Shirley Doekhie', '8812345', 'AU-2291847', 'SRD 612,50', 'ja'], ['Anand Jagessar', '7123987', 'AU-2290012', 'SRD 488,00', 'ja'], ['Marcia Pengel', '8456123', 'AU-2288734', 'SRD 1.050,00', 'nee'],
  ['Errol Sumter', '8776655', 'AU-2287770', 'SRD 735,25', 'ja'], ['Jennifer Lie', '8990011', 'AU-2281190', 'SRD 399,00', 'ja'], ['Ricardo Amatkarijo', '8654321', 'AU-2280051', 'SRD 845,00', 'ja'],
  ['Priscilla Soekhoe', '7445566', 'AU-2279963', 'SRD 512,75', 'ja'], ['Lucien Abena', '8223344', 'AU-2279010', 'SRD 640,00', 'nee'], ['Dennis Tjin', '7334455', 'AU-2278002', 'SRD 1.210,00', 'ja'],
  ['Gaitrie Mangal', '8667788', 'AU-2277451', 'SRD 455,50', 'ja'], ['Anand Jagessar', '7123987', 'AU-2290012', 'SRD 488,00', 'ja'], ['Onbekend', '12', '', '', ''],
].map((r) => r.join(';')).join('\n');

function DemoPanel({ onSwitch }: { onSwitch: () => void }) {
  const [open, setOpen] = useState(!currentLogin());
  const [toast, setToast] = useState<string | null>(null);
  useEffect(() => { toastSet = (m) => setToast(m); }, []);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 6000); return () => clearTimeout(t); }, [toast]);
  const useSample = () => {
    const input = document.querySelector<HTMLInputElement>('main input[type=file]');
    if (!input) { if (currentLogin() && currentLogin() !== 'operator') { window.location.hash = '#/broadcasts/new'; setTimeout(useSample, 700); } else setToast('Sign in as a company person first, for example Sandra or Priya.'); return; }
    const dt = new DataTransfer();
    dt.items.add(new File(['\uFEFF' + SAMPLE], 'voorbeeld-ontvangers.csv', { type: 'text/csv' }));
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    setOpen(false);
  };
  const who = LOGINS.find((l) => l.key === currentLogin());
  const pick = (k: string) => { setLogin(k); store.set('chatshout.actAs', null); window.location.hash = '#/'; setOpen(false); onSwitch(); };
  return (
    <>
      {toast && <div className="demo-toast" role="status" onClick={() => setToast(null)}>{toast}</div>}
      <div className={open ? 'demo-panel open' : 'demo-panel'}>
        {open ? (
          <div className="demo-card">
            <div className="demo-head">
              <div><strong>ChatShout demo</strong><span className="demo-stamp">Version {__DEMO_STAMP__} (Suriname time)</span></div>
              {currentLogin() && <button className="demo-x" aria-label="Close" onClick={() => setOpen(false)}>×</button>}
            </div>
            <p className="demo-note">This is the real ChatShout dashboard with made-up companies and people. Nothing is sent to WhatsApp. Changes you make stay until you reload the page. Pick who you want to be:</p>
            <ul className="demo-logins">
              {LOGINS.map((l) => (
                <li key={l.key}>
                  <button className={l.key === currentLogin() ? 'on' : ''} onClick={() => pick(l.key)}>
                    <span className="demo-role">{l.role}</span>
                    <span className="demo-name">{l.name} · {l.company}</span>
                    <span className="demo-what">{l.what}</span>
                  </button>
                </li>
              ))}
            </ul>
            <p className="demo-note small">A new broadcast needs a spreadsheet of recipients. Open Broadcasts, then New broadcast, and press <button className="demo-link" onClick={useSample}>use the sample list</button> (or pick your own Excel or CSV file).</p>
          </div>
        ) : (
          <button className="demo-pill" onClick={() => setOpen(true)}>
            <span className="demo-dot" /> Demo{who ? `: ${who.name.split(' ')[0]} · ${who.role}` : ''} · switch
          </button>
        )}
      </div>
    </>
  );
}

function Root() {
  const [n, setN] = useState(0);
  useEffect(() => { (window as any).__demoReload = () => setN((x) => x + 1); }, []);
  return (
    <>
      <App key={n} />
      <DemoPanel onSwitch={() => setN((x) => x + 1)} />
    </>
  );
}
createRoot(document.getElementById('root')!).render(<Root />);

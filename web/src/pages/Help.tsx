import { useEffect, useMemo, useState } from 'react';
import { getLocale, t } from '../i18n';
import { PageHeader } from '../ui';
import { ACCESS_LABEL, AUDIENCE_LABEL, AUDIENCES, MARK_LABEL, MATRIX, sectionsFor, type Audience } from '../manual';

const plain = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&[a-z]+;/g, ' ').toLowerCase();

/** The user manual, showing the parts for the reader's user type first. */
export function Help({ audience, section }: { audience: Audience[]; section?: string }) {
  const lang = getLocale();
  const [everything, setEverything] = useState(false);
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const chapters = useMemo(() => {
    const base = sectionsFor(everything ? 'all' : audience);
    if (!q) return base;
    return base
      .map((c) => ({ ...c, sections: c.sections.filter((s) => s.title[lang].toLowerCase().includes(q) || plain(s.body[lang]).includes(q)) }))
      .filter((c) => c.sections.length);
  }, [everything, audience, q, lang]);

  useEffect(() => {
    if (!section) return;
    if (section === 'who-can-do-what') return void requestAnimationFrame(() => document.getElementById('help-who-can-do-what')?.scrollIntoView({ block: 'start' }));
    // If the section is for another user type, show everything so the link still lands.
    if (!sectionsFor(audience).some((c) => c.sections.some((s) => s.id === section))) setEverything(true);
    requestAnimationFrame(() => document.getElementById(`help-${section}`)?.scrollIntoView({ block: 'start' }));
  }, [section, audience]);

  const who = audience.map((a) => AUDIENCE_LABEL[a][lang]).join(', ');
  return (
    <>
      <PageHeader
        title={t('Help')}
        sub={everything ? t('The full ChatShout manual, for every user type.') : t('The ChatShout manual, showing what matters for you: {who}.', { who })}
        action={<button className="btn" onClick={() => window.print()}>{t('Print or save as PDF')}</button>}
      />
      <div className="manual-tools">
        <input type="search" placeholder={t('Search the manual')} value={query} onChange={(e) => setQuery(e.target.value)} aria-label={t('Search the manual')} />
        <label className="check">
          <input type="checkbox" checked={everything} onChange={(e) => setEverything(e.target.checked)} /> {t('Also show parts for other user types')}
        </label>
      </div>
      <div className="manual">
        <nav className="manual-toc" aria-label={t('Contents')}>
          {chapters.map((c) => (
            <div key={c.id}>
              <strong>{c.title[lang]}</strong>
              <ul>
                {c.sections.map((s) => (
                  <li key={s.id}><a href={`#/help/${s.id}`} className={s.id === section ? 'on' : ''}>{s.title[lang]}</a></li>
                ))}
              </ul>
            </div>
          ))}
          {!q && <a className="toc-matrix" href="#/help/who-can-do-what">{t('Who can do what')}</a>}
        </nav>
        <div className="manual-body">
          {!chapters.length && <p className="muted">{t('Nothing found for “{q}”.', { q: query })}</p>}
          {chapters.map((c) => (
            <section key={c.id} className="manual-chapter">
              <h2 className="manual-chapter-title">{c.title[lang]}</h2>
              {c.sections.map((s) => (
                <article key={s.id} id={`help-${s.id}`} className={s.id === section ? 'card manual-section on' : 'card manual-section'}>
                  <h3>{s.title[lang]}</h3>
                  <div className="manual-roles">
                    {AUDIENCES.filter((a) => s.roles[a]).map((a) => (
                      <span key={a} className={`chip-role ${s.roles[a] === 'y' ? '' : 'part'}`}>
                        {AUDIENCE_LABEL[a][lang]}{s.roles[a] !== 'y' ? ` · ${ACCESS_LABEL[s.roles[a]!][lang].toLowerCase()}` : ''}
                      </span>
                    ))}
                  </div>
                  <div className="manual-text" dangerouslySetInnerHTML={{ __html: s.body[lang] }} />
                </article>
              ))}
            </section>
          ))}
          {!q && (
            <section className="card" id="help-who-can-do-what">
              <h3>{t('Who can do what')}</h3>
              <div className="manual-matrix">
                <table className="table">
                  <thead>
                    <tr><th>{t('Feature')}</th>{AUDIENCES.map((a) => <th key={a}>{AUDIENCE_LABEL[a][lang]}</th>)}</tr>
                  </thead>
                  <tbody>
                    {MATRIX.map((r, i) =>
                      r.group ? (
                        <tr key={i} className="grp"><td colSpan={6}>{r.group[lang]}</td></tr>
                      ) : (
                        <tr key={i}>
                          <td>{r.feature![lang]}</td>
                          {r.marks!.map((m, j) => <td key={j}><span className={`mark mark-${m}`}>{MARK_LABEL[m]![lang]}</span></td>)}
                        </tr>
                      ),
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </div>
      </div>
    </>
  );
}

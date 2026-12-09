/**
 * Builds the ChatShout user manual as one self-contained HTML file (EN/NL, filter per user type),
 * from the same text the dashboard's Help page shows (web/src/manual.ts).
 *
 *   npx tsx scripts/build-manual.mts <out.html> "<dd-mm-yyyy-hh:mm>"
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { ACCESS_LABEL, AUDIENCE_LABEL, AUDIENCES, MANUAL, MARK_LABEL, MATRIX } from '../web/src/manual.ts';

const [out, stamp] = process.argv.slice(2);
if (!out || !stamp) throw new Error('usage: build-manual.mts <out.html> "<dd-mm-yyyy-hh:mm>"');

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const svg = (f: string) => `data:image/svg+xml;base64,${Buffer.from(readFileSync(new URL(`../web/public/brand/${f}`, import.meta.url))).toString('base64')}`;
const both = (t: { en: string; nl: string }, tag = 'span') => `<${tag} lang="en">${t.en}</${tag}><${tag} lang="nl">${t.nl}</${tag}>`;
const UI = {
  title: { en: 'ChatShout user manual', nl: 'ChatShout gebruikershandleiding' },
  intro: {
    en: 'How to use ChatShout, for every type of user. Choose your user type to see only what matters for you. The same manual is inside ChatShout under <b>Help</b>.',
    nl: 'Hoe u ChatShout gebruikt, voor elke soort gebruiker. Kies uw soort gebruiker om alleen te zien wat voor u van belang is. Dezelfde handleiding staat in ChatShout onder <b>Help</b>.',
  },
  showFor: { en: 'Show for', nl: 'Tonen voor' },
  everyone: { en: 'Everyone', nl: 'Iedereen' },
  contents: { en: 'Contents', nl: 'Inhoud' },
  matrix: { en: 'Who can do what', nl: 'Wie mag wat' },
  feature: { en: 'Feature', nl: 'Functie' },
  print: { en: 'Print or save as PDF', nl: 'Afdrukken of opslaan als pdf' },
  version: { en: 'Version', nl: 'Versie' },
  tz: { en: 'Suriname time', nl: 'Surinaamse tijd' },
};

const toc = MANUAL.map(
  (c) => `<div class="toc-ch" data-ch="${c.id}"><strong>${both(c.title)}</strong><ul>${c.sections
    .map((s) => `<li data-roles="${Object.keys(s.roles).join(' ')}"><a href="#${s.id}">${both(s.title)}</a></li>`)
    .join('')}</ul></div>`,
).join('');

const body = MANUAL.map(
  (c) => `<section class="chapter" data-ch="${c.id}"><h2>${both(c.title)}</h2>${c.sections
    .map(
      (s) => `<article id="${s.id}" data-roles="${Object.keys(s.roles).join(' ')}"><h3>${both(s.title)}</h3><div class="roles">${AUDIENCES.filter((a) => s.roles[a])
        .map((a) => `<span class="chip ${s.roles[a] === 'y' ? '' : 'part'}">${both(AUDIENCE_LABEL[a])}${s.roles[a] !== 'y' ? ` · ${both({ en: ACCESS_LABEL[s.roles[a]!].en.toLowerCase(), nl: ACCESS_LABEL[s.roles[a]!].nl.toLowerCase() })}` : ''}</span>`)
        .join('')}</div>${both(s.body, 'div')}</article>`,
    )
    .join('')}</section>`,
).join('');

const matrix = `<table><thead><tr><th>${both(UI.feature)}</th>${AUDIENCES.map((a) => `<th>${both(AUDIENCE_LABEL[a])}</th>`).join('')}</tr></thead><tbody>${MATRIX.map((r) =>
  r.group ? `<tr class="grp"><td colspan="6">${both(r.group)}</td></tr>` : `<tr><td>${both(r.feature!)}</td>${r.marks!.map((m) => `<td><span class="mark mark-${m}">${both(MARK_LABEL[m]!)}</span></td>`).join('')}</tr>`,
).join('')}</tbody></table>`;

const html = `<!DOCTYPE html>
<html lang="nl" data-lang="nl" data-role="all">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>ChatShout manual ${esc(stamp)}</title>
<meta name="claude:search" content="User manual for the ChatShout WhatsApp dashboard by Lucelence, in Dutch and English. Pick a user type (Lucelence admin, company admin, company user, Company IT) to see only the steps that matter, with a contents list and a who-can-do-what table. A help guide or handbook for inbox, broadcasts, chatbots, templates, reports, API and billing.">
<link rel="icon" href="${svg('chatshout-icon.svg')}">
<style>
:root { --ink:#14181f; --text:#14181f; --text-2:#5b6470; --bg:#f4f6f5; --surface:#fff; --border:#e3e7e5; --accent:#0f7b7a; --accent-soft:#e6f3f3; --warn:#8a5a00; --warn-soft:#fff4d6; --ok:#137333; --ok-soft:#e6f4ea; --info:#1a56b8; --info-soft:#eaf2fb; --grad:linear-gradient(90deg,#ffd21f 0%,#f6a12b 38%,#8dbfa2 62%,#33b8bc 100%); }
* { box-sizing: border-box; }
body { margin: 0; font: 15px/1.6 Inter, system-ui, -apple-system, 'Segoe UI', sans-serif; color: var(--text); background: var(--bg); }
html[data-lang="en"] [lang="nl"], html[data-lang="nl"] [lang="en"] { display: none !important; }
header.top { background: var(--ink); color: #fff; padding: 36px 40px 30px; position: relative; }
header.top::before { content: ''; position: absolute; inset: 0 0 auto 0; height: 6px; background: var(--grad); }
header.top img { height: 44px; display: block; margin-bottom: 22px; }
header.top h1 { font-family: Archivo, 'Arial Black', system-ui, sans-serif; font-weight: 800; font-size: clamp(1.8rem, 4vw, 2.6rem); line-height: 1.1; margin: 0 0 10px; }
header.top p { margin: 0; color: #c9ced6; max-width: 70ch; }
header.top p b { color: #fff; }
.stamp { margin-top: 14px !important; font-size: 0.85rem; color: #9aa3af !important; }
.bar { position: sticky; top: 0; z-index: 5; display: flex; flex-wrap: wrap; gap: 10px 22px; align-items: center; padding: 12px 40px; background: var(--surface); border-bottom: 1px solid var(--border); }
.seg { display: inline-flex; border: 1px solid var(--border); border-radius: 999px; overflow: hidden; }
.seg button { border: 0; background: none; padding: 6px 14px; font: inherit; font-size: 0.88rem; cursor: pointer; color: var(--text-2); }
.seg button.on { background: var(--accent); color: #fff; }
.bar label { font-size: 0.88rem; color: var(--text-2); display: inline-flex; gap: 8px; align-items: center; }
select, .btn { font: inherit; font-size: 0.88rem; padding: 6px 10px; border: 1px solid var(--border); border-radius: 8px; background: #fff; color: var(--text); }
.btn { cursor: pointer; margin-left: auto; }
.wrap { display: grid; grid-template-columns: 260px minmax(0, 1fr); gap: 28px; max-width: 1180px; margin: 0 auto; padding: 28px 40px 80px; align-items: start; }
nav.toc { position: sticky; top: 70px; max-height: calc(100vh - 90px); overflow: auto; font-size: 0.88rem; display: grid; gap: 14px; }
nav.toc > strong { font-size: 0.95rem; }
.toc-ch strong { display: block; font-size: 0.75rem; text-transform: uppercase; letter-spacing: 0.04em; color: var(--text-2); margin-bottom: 3px; }
.toc-ch ul { list-style: none; margin: 0; padding: 0; }
.toc-ch a, .toc-m { display: block; padding: 3px 8px; border-radius: 6px; color: var(--text); text-decoration: none; }
.toc-ch a:hover, .toc-m:hover { background: var(--accent-soft); color: var(--accent); }
.toc-m { font-weight: 600; }
main { display: grid; gap: 14px; min-width: 0; }
.chapter { display: grid; gap: 12px; }
.chapter + .chapter { margin-top: 18px; }
h2 { font-family: Archivo, 'Arial Black', system-ui, sans-serif; font-weight: 800; font-size: 1.35rem; margin: 0; }
article, .card { background: var(--surface); border: 1px solid var(--border); border-radius: 14px; padding: 20px 22px; scroll-margin-top: 70px; }
article h3, .card h3 { margin: 0 0 8px; font-size: 1.08rem; }
.roles { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 10px; }
.chip { font-size: 0.74rem; padding: 2px 8px; border-radius: 999px; background: var(--accent-soft); color: #0a5e5d; }
.chip.part { background: var(--warn-soft); color: var(--warn); }
article div > :first-child { margin-top: 0; } article div > :last-child { margin-bottom: 0; }
ol, ul { padding-left: 1.3em; } li + li { margin-top: 4px; }
code, pre { font-family: ui-monospace, Menlo, Consolas, monospace; font-size: 0.85em; }
pre { background: var(--bg); border: 1px solid var(--border); border-radius: 8px; padding: 12px; overflow: auto; }
table { border-collapse: collapse; width: 100%; font-size: 0.9rem; }
th, td { text-align: left; padding: 6px 8px; border-bottom: 1px solid var(--border); vertical-align: top; }
th { font-size: 0.8rem; color: var(--text-2); }
tr.grp td { background: var(--bg); font-weight: 700; font-size: 0.82rem; }
dt { font-weight: 600; margin-top: 10px; } dd { margin: 2px 0 0; color: var(--text-2); }
.mark { font-size: 0.78rem; padding: 2px 7px; border-radius: 6px; white-space: nowrap; }
.mark-y { background: var(--ok-soft); color: var(--ok); } .mark-o { background: var(--info-soft); color: var(--info); } .mark-s { background: var(--warn-soft); color: var(--warn); } .mark-n { color: var(--text-2); }
.matrix { overflow-x: auto; }
footer { text-align: center; color: var(--text-2); font-size: 0.82rem; padding: 0 20px 40px; }
.hide { display: none !important; }
@media (max-width: 860px) { .wrap { grid-template-columns: 1fr; padding: 20px 16px 60px; } nav.toc { position: static; max-height: none; } .bar, header.top { padding-left: 16px; padding-right: 16px; } }
@media print { .bar, nav.toc { display: none !important; } .wrap { display: block; padding: 0; } article, .card { break-inside: avoid; border: 0; padding: 8px 0; } header.top { -webkit-print-color-adjust: exact; print-color-adjust: exact; } }
</style>
</head>
<body>
<header class="top">
  <img src="${svg('chatshout-logo-on-dark.svg')}" alt="ChatShout">
  <h1>${both(UI.title)}</h1>
  <p>${both(UI.intro)}</p>
  <p class="stamp">${both(UI.version)} ${esc(stamp)} (${both(UI.tz)}) · Lucelence N.V.</p>
</header>
<div class="bar">
  <div class="seg" role="group" aria-label="Language / Taal"><button data-lang="nl" class="on">NL</button><button data-lang="en">EN</button></div>
  <label>${both(UI.showFor)} <select id="role"><option value="all">${UI.everyone.nl} / ${UI.everyone.en}</option>${AUDIENCES.map((a) => `<option value="${a}">${AUDIENCE_LABEL[a].nl} / ${AUDIENCE_LABEL[a].en}</option>`).join('')}</select></label>
  <button class="btn" onclick="try{print()}catch(e){}">${both(UI.print)}</button>
</div>
<div class="wrap">
  <nav class="toc"><strong>${both(UI.contents)}</strong>${toc}<a class="toc-m" href="#who-can-do-what">${both(UI.matrix)}</a></nav>
  <main>${body}
    <section class="card" id="who-can-do-what"><h3>${both(UI.matrix)}</h3><div class="matrix">${matrix}</div></section>
  </main>
</div>
<footer>ChatShout ${both({ en: 'is a product of', nl: 'is een product van' })} Lucelence N.V., Paramaribo. WhatsApp ${both({ en: 'is a trademark of', nl: 'is een handelsmerk van' })} Meta Platforms, Inc. · ${esc(stamp)}</footer>
<script>
(function () {
  var root = document.documentElement;
  function setLang(l) { root.dataset.lang = l; root.lang = l; document.querySelectorAll('.seg button').forEach(function (b) { b.classList.toggle('on', b.dataset.lang === l); }); try { localStorage.setItem('chatshout-manual-lang', l); } catch (e) {} }
  function setRole(r) {
    document.querySelectorAll('[data-roles]').forEach(function (el) { el.classList.toggle('hide', r !== 'all' && el.dataset.roles.split(' ').indexOf(r) < 0); });
    document.querySelectorAll('[data-ch]').forEach(function (el) { el.classList.toggle('hide', !el.querySelector('[data-roles]:not(.hide)')); });
  }
  document.querySelectorAll('.seg button').forEach(function (b) { b.addEventListener('click', function () { setLang(b.dataset.lang); }); });
  document.getElementById('role').addEventListener('change', function (e) { setRole(e.target.value); });
  var saved = null; try { saved = localStorage.getItem('chatshout-manual-lang'); } catch (e) {}
  setLang(saved || ((navigator.language || '').slice(0, 2) === 'en' ? 'en' : 'nl'));
})();
</script>
</body>
</html>
`;
writeFileSync(out, html);
console.log(`wrote ${out} (${(html.length / 1024).toFixed(1)} KB)`);

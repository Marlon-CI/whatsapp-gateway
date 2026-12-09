const { chromium } = require('playwright');
const file = process.argv[2];
const routes = {
  operator: ['clients', 'invoices', 'plans', 'help', 'account'],
  sandra: ['overview', 'inbox', 'broadcasts', 'chatbots', 'messages', 'reports', 'templates', 'replies', 'setup', 'offices', 'team', 'audit', 'developers', 'billing', 'help', 'help/broadcast-send', 'account'],
  ravi: ['overview', 'inbox', 'broadcasts', 'team', 'offices', 'reports'],
  priya: ['overview', 'inbox', 'broadcasts', 'messages', 'reports', 'templates', 'help'],
  roy: ['developers', 'help', 'account'],
  jerry: ['overview', 'billing', 'chatbots', 'offices'],
};
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
  const errs = [];
  p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text().slice(0, 200)); });
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  await p.goto('file://' + file);
  await p.waitForTimeout(800);
  await p.screenshot({ path: '/home/user/demo/shots/00-start.png' });
  for (const [who, rs] of Object.entries(routes)) {
    // open panel and pick
    const pill = p.locator('.demo-pill'); if (await pill.count()) await pill.click();
    await p.locator('.demo-logins button').nth(['operator','sandra','ravi','priya','roy','jerry'].indexOf(who)).click();
    await p.waitForTimeout(600);
    for (const r of rs) {
      await p.evaluate((r) => (window.location.hash = '#/' + r), r);
      await p.waitForTimeout(700);
      const txt = await p.locator('main').innerText().catch(() => '');
      const bad = /does not exist|not found|Request failed|demo could not/i.test(txt);
      await p.screenshot({ path: `/home/user/demo/shots/${who}-${r}.png` });
      console.log(who, r, bad ? 'PROBLEM: ' + txt.slice(0, 160).replace(/\n/g, ' | ') : 'ok', errs.length ? 'ERR ' + errs.splice(0).join(' || ') : '');
    }
  }
  await b.close();
})();

import { loadConfig } from '../whatsapp-gateway/src/config.js';
import { createDb } from '../whatsapp-gateway/src/db.js';
import { createUser } from '../whatsapp-gateway/src/services/users.js';
import { buildMonthlyInvoices } from '../whatsapp-gateway/src/services/billing.js';

const db = createDb(loadConfig().DATABASE_URL);
const q = async (sql: string, p: unknown[] = []) => (await db.query(sql, p)).rows as any[];
const one = async (sql: string, p: unknown[] = []) => (await q(sql, p))[0];
const PW = 'demo-password-123';
const plans = Object.fromEntries((await q('SELECT id, code FROM plans')).map((r) => [r.code, r.id]));

await createUser(db, { email: 'marlon@lucelence.net', name: 'Marlon', password: PW, role: 'operator', tenantId: null });
await createUser(db, { email: 'support@lucelence.net', name: 'Lucelence Support', password: PW, role: 'operator', tenantId: null });

async function tenant(name: string, plan: string, mode: string, extra: Record<string, unknown> = {}) {
  const t = await one(
    `INSERT INTO tenants (name, plan_id, billing_mode, messaging_provider, created_at, billing_email, billing_address, ai_agent, chatbot_addon, prepaid_balance)
     VALUES ($1,$2,$3,'ycloud', '2026-09-15', $4, $5, $6, $7, $8) RETURNING *`,
    [name, plans[plan], mode, extra.email ?? null, extra.address ?? null, !!extra.ai, !!extra.addon, extra.balance ?? 0],
  );
  return t;
}
async function office(t: string, name: string, cc: string, langs: string[], tz: string, billing = 'group') {
  return one(`INSERT INTO offices (tenant_id, name, country_code, languages, timezone, billing, created_at) VALUES ($1,$2,$3,$4,$5,$6,'2026-09-15') RETURNING *`, [t, name, cc, langs, tz, billing]);
}
async function dept(t: string, o: string, name: string) {
  return one('INSERT INTO departments (tenant_id, office_id, name) VALUES ($1,$2,$3) RETURNING *', [t, o, name]);
}
let wabaN = 100;
async function number(t: string, o: string, display: string, e164: string, verified: string, def: boolean, deptId: string | null, coex = false) {
  const w = await one(`INSERT INTO waba_accounts (tenant_id, waba_id, provider) VALUES ($1,$2,'ycloud') ON CONFLICT DO NOTHING RETURNING *`, [t, `1${wabaN++}4402${wabaN}77`]);
  const wid = w?.id ?? (await one('SELECT id FROM waba_accounts WHERE tenant_id=$1 LIMIT 1', [t])).id;
  return one(
    `INSERT INTO phone_numbers (tenant_id, waba_account_id, phone_number_id, display_phone, verified_name, is_default, office_id, e164, default_department_id, coexistence, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'2026-09-20') RETURNING *`,
    [t, wid, String(5000000000 + Math.floor(Math.random() * 99999999)), display, verified, def, o, e164, deptId, coex],
  );
}
async function user(t: string, email: string, name: string, role: any, officeId: string | null, depts: string[] = [], perms: Record<string, boolean> = {}, locale = 'en') {
  const u = (await createUser(db, { email, name, password: PW, role, tenantId: t, officeId })).user;
  await q('UPDATE users SET permissions=$2, locale=$3, last_login_at = now() - (random()*interval \'3 days\') WHERE id=$1', [u.id, perms, locale]);
  for (const d of depts) await q('INSERT INTO user_departments VALUES ($1,$2)', [u.id, d]);
  return u;
}

// ---------- Assuria (Enterprise, 4 countries) ----------
const A = await tenant('Assuria N.V.', 'enterprise', 'postpaid', { email: 'finance@assuria.sr', address: 'Grote Hofstraat 1-3, Paramaribo, Suriname', ai: true });
const aSR = await office(A.id, 'Suriname', 'SR', ['nl', 'en'], 'America/Paramaribo');
const aGY = await office(A.id, 'Guyana', 'GY', ['en'], 'America/Guyana', 'own');
const aTT = await office(A.id, 'Trinidad & Tobago', 'TT', ['en'], 'America/Port_of_Spain');
const aCW = await office(A.id, 'Curaçao', 'CW', ['pap', 'nl', 'en'], 'America/Curacao');
const dSR = { ks: await dept(A.id, aSR.id, 'Klantenservice'), sch: await dept(A.id, aSR.id, 'Schade'), lev: await dept(A.id, aSR.id, 'Leven & Pensioen'), inc: await dept(A.id, aSR.id, 'Incasso') };
const dGY = { cs: await dept(A.id, aGY.id, 'Customer Service'), cl: await dept(A.id, aGY.id, 'Claims') };
const dTT = { cs: await dept(A.id, aTT.id, 'Customer Service') };
const dCW = { ks: await dept(A.id, aCW.id, 'Kliente Servisio'), sch: await dept(A.id, aCW.id, 'Schade') };
const nSR = await number(A.id, aSR.id, '+597 852-4000', '+5978524000', 'Assuria Suriname', true, dSR.ks.id);
const nSR2 = await number(A.id, aSR.id, '+597 852-4011', '+5978524011', 'Assuria Schade', false, dSR.sch.id);
const nGY = await number(A.id, aGY.id, '+592 600-4410', '+5926004410', 'Assuria Guyana', false, dGY.cs.id);
const nTT = await number(A.id, aTT.id, '+1 868 620-4100', '+18686204100', 'Assuria Trinidad', false, dTT.cs.id);
const nCW = await number(A.id, aCW.id, '+599 9 510-4000', '+59995104000', 'Assuria Curaçao', false, dCW.ks.id, true);

const sandra = await user(A.id, 'sandra@assuria.sr', 'Sandra Kromodimedjo', 'company_admin', null, [], {}, 'en');
const ravi = await user(A.id, 'ravi@assuria.gy', 'Ravi Persaud', 'company_admin', aGY.id);
const priya = await user(A.id, 'priya@assuria.sr', 'Priya Bhagwandin', 'company_user', aSR.id, [dSR.ks.id, dSR.inc.id], {}, 'nl');
const kevin = await user(A.id, 'kevin@assuria.sr', 'Kevin Pinas', 'company_user', aSR.id, [dSR.sch.id], { 'broadcasts.send': false });
const nadia = await user(A.id, 'nadia@assuria.sr', 'Nadia Wongsodikromo', 'company_user', aSR.id, [dSR.lev.id, dSR.ks.id], { 'broadcasts.approve': true, 'templates.manage': true }, 'nl');
const roy = await user(A.id, 'roy@assuria.sr', 'Roy Brunings', 'company_it', aSR.id, [], {});
const aaliyah = await user(A.id, 'aaliyah@assuria.tt', 'Aaliyah Mohammed', 'company_user', aTT.id, [dTT.cs.id]);
const shan = await user(A.id, 'shanaira@assuria.cw', 'Shanaïra Martina', 'company_user', aCW.id, [dCW.ks.id, dCW.sch.id], {}, 'nl');
const devon = await user(A.id, 'devon@assuria.gy', 'Devon Singh', 'company_user', aGY.id, [dGY.cs.id, dGY.cl.id]);
const old = await user(A.id, 'r.vanes@assuria.sr', 'Rachel van Es', 'company_user', aSR.id, [dSR.ks.id]);
await q("UPDATE users SET disabled_at = now() - interval '20 days', last_login_at = now() - interval '40 days' WHERE id=$1", [old.id]);

// ---------- other clients ----------
const H = await tenant('Hakrinbank N.V.', 'business', 'postpaid', { email: 'crediteuren@hakrinbank.com', address: 'Dr. Sophie Redmondstraat 11-13, Paramaribo' });
const hSR = (await q('SELECT 1')).length && (await office(H.id, 'Suriname', 'SR', ['nl', 'en'], 'America/Paramaribo'));
const hd = await dept(H.id, hSR.id, 'Klantenservice'); const hd2 = await dept(H.id, hSR.id, 'Kredieten');
const nH = await number(H.id, hSR.id, '+597 477-722', '+597477722', 'Hakrinbank', true, hd.id);
await user(H.id, 'it@hakrinbank.com', 'Glenn Sabajo', 'company_admin', null);
await user(H.id, 'service@hakrinbank.com', 'Mireille Tjon', 'company_user', hSR.id, [hd.id]);
const F = await tenant('Finabank N.V.', 'business', 'prepaid', { email: 'admin@finabank.sr', address: 'Dr. Sophie Redmondstraat 59-61, Paramaribo', balance: 1840 });
const fSR = await office(F.id, 'Suriname', 'SR', ['nl', 'en'], 'America/Paramaribo');
const fd = await dept(F.id, fSR.id, 'Klantenservice');
const nF = await number(F.id, fSR.id, '+597 433-600', '+597433600', 'Finabank', true, fd.id);
const fAdmin = await user(F.id, 'ict@finabank.sr', 'Sharon Linger', 'company_admin', null);
const P = await tenant('Parasco N.V.', 'starter', 'prepaid', { email: 'info@parasco.sr', address: 'Industrieweg Noord, Paramaribo', addon: true, balance: 320 });
const pSR = await office(P.id, 'Suriname', 'SR', ['nl'], 'America/Paramaribo');
const pd = await dept(P.id, pSR.id, 'Verkoop');
const nP = await number(P.id, pSR.id, '+597 852-1180', '+5978521180', 'Parasco', true, pd.id, true);
const pAdmin = await user(P.id, 'jerry@parasco.sr', 'Jerry Ramautar', 'company_admin', null);
const N = await tenant('Optiek Ninon', 'starter', 'postpaid', { email: 'optiekninon@gmail.com', address: 'Wagenwegstraat 44, Paramaribo' });
const nnSR = await office(N.id, 'Suriname', 'SR', ['nl'], 'America/Paramaribo');
const nd = await dept(N.id, nnSR.id, 'Winkel');
await number(N.id, nnSR.id, '+597 852-9090', '+5978529090', 'Optiek Ninon', true, nd.id, true);
await user(N.id, 'ninon@optiekninon.sr', 'Celine Fung', 'company_admin', null, [], {}, 'nl');
// A new client that has not connected WhatsApp yet
const G = await tenant('Godo Spaarbank', 'business', 'postpaid', { email: 'directie@godo.sr' });
await q("UPDATE tenants SET created_at = now() - interval '2 days' WHERE id=$1", [G.id]);
await office(G.id, 'Suriname', 'SR', ['nl', 'en'], 'America/Paramaribo');
await q("UPDATE tenants SET status='suspended' WHERE id=$1", [N.id]); // shows a suspended client
await q("UPDATE tenants SET status='active' WHERE id=$1", [N.id]);

// ---------- bulk notification traffic (API) for reports and invoices ----------
async function bulk(t: string, pn: string, from: string, to: string, n: number, tpl: string, cat: string, cc: string) {
  await q(
    `INSERT INTO messages (tenant_id, phone_number_id, direction, contact_wa_id, type, payload, status, pricing_category, billable, source, client_reference, created_at, updated_at, meta_cost)
     SELECT $1, $2, 'outbound', $8::text || (1000000 + (random()*8999999)::int)::text, 'template',
            jsonb_build_object('type','template','template', jsonb_build_object('name',$6::text,'language',jsonb_build_object('code','nl'))),
            (SELECT CASE WHEN r < 0.025 THEN 'failed' WHEN r < 0.07 THEN 'sent' WHEN r < 0.36 THEN 'delivered' ELSE 'read' END FROM (SELECT random() + g*0 AS r) rr),
            $7::text, true, 'api', 'POL-' || (100000 + g)::text, ts, ts,
            CASE $7::text WHEN 'utility' THEN 0.0072 WHEN 'marketing' THEN 0.0250 ELSE 0.0068 END
       FROM (SELECT g, $3::timestamptz + random() * ($4::timestamptz - $3::timestamptz) AS ts FROM generate_series(1, $5::int) g) s`,
    [t, pn, from, to, n, tpl, cat, cc],
  );
}
const now = new Date().toISOString();
for (const [m1, m2, f] of [['2026-10-01', '2026-11-01', 0.9], ['2026-11-01', '2026-12-01', 1], ['2026-12-01', now, 0.3]] as const) {
  await bulk(A.id, nSR.phone_number_id, m1, m2, Math.round(9800 * f), 'premie_herinnering', 'utility', '597');
  await bulk(A.id, nSR.phone_number_id, m1, m2, Math.round(2600 * f), 'polis_verlenging', 'utility', '597');
  await bulk(A.id, nSR2.phone_number_id, m1, m2, Math.round(1400 * f), 'schade_status', 'utility', '597');
  await bulk(A.id, nGY.phone_number_id, m1, m2, Math.round(2100 * f), 'premium_reminder', 'utility', '592');
  await bulk(A.id, nTT.phone_number_id, m1, m2, Math.round(1500 * f), 'premium_reminder', 'utility', '1868');
  await bulk(A.id, nCW.phone_number_id, m1, m2, Math.round(1300 * f), 'rekordatorio_premie', 'utility', '5999');
  await bulk(H.id, nH.phone_number_id, m1, m2, Math.round(3100 * f), 'transactie_melding', 'utility', '597');
  await bulk(H.id, nH.phone_number_id, m1, m2, Math.round(900 * f), 'otp_code', 'authentication', '597');
  await bulk(F.id, nF.phone_number_id, m1, m2, Math.round(1500 * f), 'saldo_melding', 'utility', '597');
  await bulk(P.id, nP.phone_number_id, m1, m2, Math.round(700 * f), 'aanbieding_week', 'marketing', '597');
  await bulk(N.id, (await one('SELECT phone_number_id FROM phone_numbers WHERE tenant_id=$1', [N.id]))?.phone_number_id ?? 'x', m1, m2, Math.round(450 * f), 'afspraak_herinnering', 'utility', '597');
}
// Make recent API messages look realistic in the message log
await q(`UPDATE messages SET payload = jsonb_build_object('type','template','template', jsonb_build_object('name', payload->'template'->>'name','language',jsonb_build_object('code', CASE WHEN phone_number_id IN ($2,$3) THEN 'en' WHEN phone_number_id=$4 THEN 'pap' ELSE 'nl' END)))
          WHERE tenant_id=$1`, [A.id, nGY.phone_number_id, nTT.phone_number_id, nCW.phone_number_id]);
await q(`UPDATE messages SET error = (CASE WHEN r < 0.6 THEN '[{"code":131026,"title":"Message undeliverable"}]' WHEN r < 0.75 THEN '[{"code":131049,"title":"This message was not delivered to maintain healthy ecosystem engagement."}]' WHEN r < 0.85 THEN '[{"code":131047,"title":"Re-engagement message"}]' WHEN r < 0.93 THEN '[{"code":131050,"title":"User has stopped marketing messages"}]' ELSE '[{"code":131056,"title":"Pair rate limit hit"}]' END)::jsonb FROM (SELECT id AS mid, random() AS r FROM messages WHERE status='failed') x WHERE messages.id = x.mid`);
// Inbound counters
await q(`INSERT INTO usage_counters (tenant_id, month, metric, count) VALUES ($1,'2026-11-01','ai_answers',412),($1,'2026-12-01','ai_answers',138)`, [A.id]);

// ---------- inbox: Assuria conversations ----------
const ago = (min: number) => new Date(Date.now() - min * 60000).toISOString();
async function convo(o: any, pn: any, d: any, waId: string, name: string, tags: string[], status: string, assignee: string | null, unread: number,
  msgs: [number, 'in' | 'out' | 'bot' | 'app', string, string?][], notes: [number, string, string][] = []) {
  const c = await one('INSERT INTO contacts (tenant_id, wa_id, name, tags, opted_in_at) VALUES ($1,$2,$3,$4, now() - interval \'60 days\') RETURNING *', [A.id, waId, name, tags]);
  const last = msgs[msgs.length - 1]!;
  const lastIn = [...msgs].reverse().find((m) => m[1] === 'in');
  const cv = await one(
    `INSERT INTO conversations (tenant_id, contact_id, phone_number_id, office_id, department_id, assignee_id, status, unread, last_inbound_at, last_message_at, last_preview, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
    [A.id, c.id, pn.phone_number_id, o.id, d?.id ?? null, assignee, status, unread, lastIn ? ago(lastIn[0]) : null, ago(last[0]), last[2].slice(0, 140), ago(msgs[0]![0])],
  );
  for (const [min, dir, body, by] of msgs) {
    const inbound = dir === 'in';
    await q(
      `INSERT INTO messages (tenant_id, phone_number_id, direction, wa_message_id, contact_wa_id, type, payload, status, conversation_id, sent_by, source, pricing_category, billable, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,'text',$6,$7,$8,$9,$10,$11,$12,$13,$13)`,
      [A.id, pn.phone_number_id, inbound ? 'inbound' : 'outbound', 'wamid.' + Math.random().toString(36).slice(2), waId,
        { type: 'text', text: { body } }, inbound ? 'received' : min < 3 ? 'delivered' : 'read', cv.id, by ?? null,
        inbound ? 'customer' : dir === 'bot' ? 'bot' : dir === 'app' ? 'app' : 'inbox', inbound ? null : 'service', inbound ? null : false, ago(min)],
    );
  }
  for (const [min, uid, body] of notes) await q('INSERT INTO conversation_notes (conversation_id, user_id, body, created_at) VALUES ($1,$2,$3,$4)', [cv.id, uid, body, ago(min)]);
  return cv;
}
await convo(aSR, nSR, dSR.ks, '5978812345', 'Shirley Doekhie', ['particulier', 'auto'], 'open', priya.id, 2, [
  [48, 'in', 'Goedemiddag, ik wil graag weten of mijn autopolis al verlengd is.'],
  [47, 'bot', 'Welkom bij Assuria! Waarmee kunnen we u helpen?'],
  [46, 'in', 'Medewerker'],
  [46, 'bot', 'Een ogenblik alstublieft, een collega helpt u zo.'],
  [40, 'out', 'Goedemiddag mevrouw Doekhie, ik kijk het even voor u na. Mag ik uw polisnummer?', priya.id],
  [12, 'in', 'Het is AU-2291847'],
  [11, 'in', 'Ik heb de premie vorige week via Hakrinbank overgemaakt.'],
], [[39, priya.id, 'Klant belde ook gisteren, zie CRM. Betaling nog niet verwerkt door Incasso.']]);
await convo(aSR, nSR2, dSR.sch, '5978654321', 'Ricardo Amatkarijo', ['schade'], 'open', kevin.id, 1, [
  [180, 'in', 'Ik heb gisteren een aanrijding gehad op de Indira Gandhiweg. Hoe meld ik de schade?'],
  [175, 'out', 'Wat vervelend om te horen. U kunt foto\'s van de schade en het politierapport hier sturen. Ik maak direct een dossier aan.', kevin.id],
  [90, 'in', 'Ik heb de foto\'s gestuurd. Wanneer kan de expert komen kijken?'],
]);
await convo(aSR, nSR, dSR.ks, '5977123987', 'Arvind Kalloe', ['particulier'], 'open', null, 3, [
  [9, 'in', 'Hallo, ik wil een reisverzekering afsluiten voor Nederland in januari.'],
  [9, 'bot', 'Welkom bij Assuria! Waarmee kunnen we u helpen?'],
  [8, 'in', 'Reisverzekering'],
  [8, 'bot', 'Voor welke periode wilt u reizen? (bijvoorbeeld 05-01-2027 tot 26-01-2027)'],
  [6, 'in', '3 januari tot 31 januari, 2 personen'],
]);
await convo(aSR, nSR, dSR.inc, '5978456123', 'Marcia Vlijter', ['incasso'], 'pending', priya.id, 0, [
  [1500, 'in', 'Ik heb een herinnering gekregen maar ik heb al betaald.'],
  [1490, 'out', 'Dank u voor uw bericht. Kunt u het betalingsbewijs sturen? Dan laat ik het nakijken door Incasso.', priya.id],
  [1400, 'in', 'Bijgevoegd. Betaald op 28 november.'],
  [1395, 'out', 'Ontvangen, ik kom er voor het einde van de dag op terug.', priya.id],
], [[1390, priya.id, 'Doorgezet naar Incasso, wacht op bevestiging.']]);
await convo(aSR, nSR, dSR.lev, '5978234567', 'Fam. Kartodikromo', ['leven'], 'open', nadia.id, 0, [
  [300, 'in', 'Goedemorgen, wat zijn de voorwaarden voor de uitvaartverzekering?'],
  [290, 'out', 'Goedemorgen! Ik stuur u de brochure. Wilt u ook dat een adviseur u belt?', nadia.id],
  [285, 'in', 'Ja graag, na 16:00 uur.'],
  [280, 'out', 'Genoteerd. Een adviseur belt u morgen na 16:00 uur.', nadia.id],
]);
await convo(aSR, nSR, dSR.ks, '5978990011', 'Jennifer Lie', [], 'closed', priya.id, 0, [
  [2900, 'in', 'Waar kan ik mijn groene kaart ophalen?'],
  [2880, 'out', 'U kunt hem ophalen aan de Grote Hofstraat, of wij mailen hem. Wat heeft uw voorkeur?', priya.id],
  [2870, 'in', 'Mailen graag, jlie@gmail.com'],
  [2860, 'out', 'Verstuurd! Fijne dag nog.', priya.id],
]);
await convo(aSR, nSR, dSR.ks, '5978776655', 'Errol Sumter', ['zakelijk'], 'open', null, 1, [
  [25, 'in', 'Wij willen ons wagenpark (12 auto\'s) bij Assuria verzekeren. Met wie kan ik spreken?'],
  [24, 'bot', 'Dank u! Ik verbind u met een collega van Klantenservice.'],
]);
await convo(aGY, nGY, dGY.cl, '5926123456', 'Kumar Ramnarine', ['claims'], 'open', devon.id, 1, [
  [70, 'in', 'Good morning, my house was flooded last night in Georgetown. What do I need to file a claim?'],
  [65, 'out', 'Good morning Mr. Ramnarine, sorry to hear that. Please send photos and your policy number. A surveyor will contact you within 48 hours.', devon.id],
  [30, 'in', 'Policy HO-55120. Photos sent.'],
]);
await convo(aGY, nGY, dGY.cs, '5926987654', 'Alicia Thomas', [], 'open', null, 2, [
  [15, 'in', 'Hi, can I pay my premium at Republic Bank?'],
  [14, 'in', 'Or only at your office on Main Street?'],
]);
await convo(aTT, nTT, dTT.cs, '18687654321', 'Marcus Charles', ['motor'], 'open', aaliyah.id, 0, [
  [200, 'in', 'Hello, I need a copy of my motor insurance certificate.'],
  [190, 'out', 'Hi Marcus, I have sent it to your email address on file. Anything else?', aaliyah.id],
  [185, 'in', 'That\'s all, thanks!'],
]);
await convo(aCW, nCW, dCW.ks, '59996612345', 'Giselle Rosaria', [], 'open', shan.id, 1, [
  [55, 'in', 'Bon dia, mi ke sa kon mi por kambia mi adres riba mi polisa?'],
  [50, 'app', 'Bon dia! Bo por manda bo adres nobo aki, nos ta kambi\'é pa bo.'],
  [20, 'in', 'Kaya Grandi 22, Willemstad. Danki!'],
]);
await convo(aCW, nCW, dCW.sch, '59995554321', 'Ruben Martis', ['schade'], 'pending', shan.id, 0, [
  [800, 'in', 'Mi outo a haña daño den estashon di parkeo. Kiko mi mester hasi?'],
  [790, 'out', 'Laster tin kos. Manda potrèt i bo number di polisa por fabor.', shan.id],
]);

// saved replies
for (const [o, d, s, b] of [
  [aSR.id, null, 'openingstijden', 'Wij zijn open van maandag t/m vrijdag van 08:00 tot 16:30, en zaterdag van 08:00 tot 12:00.'],
  [aSR.id, dSR.ks.id, 'polisnummer', 'Mag ik uw polisnummer? Dit staat rechtsboven op uw polisblad.'],
  [aSR.id, dSR.sch.id, 'schademelden', 'Stuur ons foto\'s van de schade, uw polisnummer en (indien van toepassing) het politierapport. Wij nemen binnen 2 werkdagen contact op.'],
  [aSR.id, dSR.inc.id, 'betaling', 'U kunt de premie betalen via bankoverschrijving naar Assuria N.V., of aan de kas aan de Grote Hofstraat.'],
  [aGY.id, null, 'hours', 'Our Georgetown office is open Monday to Friday, 08:00 to 16:30.'],
  [null, null, 'bedankt', 'Bedankt voor uw bericht. Nog een fijne dag!'],
] as const) await q('INSERT INTO saved_replies (tenant_id, office_id, department_id, shortcut, body) VALUES ($1,$2,$3,$4,$5)', [A.id, o, d, s, b]);

// ---------- broadcasts ----------
async function broadcast(name: string, o: any, d: any, pn: any, tpl: string, lang: string, cat: string, status: string, by: string, appr: string | null, created: number, total: number, extra: Record<string, unknown> = {}) {
  const b = await one(
    `INSERT INTO broadcasts (tenant_id, office_id, department_id, name, phone_number_id, template_name, template_language, template_category, variables, status, require_opt_in, scheduled_at, sms_fallback, sms_text, followup, rejected_reason, created_by, approved_by, approved_at, started_at, finished_at, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22) RETURNING *`,
    [A.id, o.id, d?.id ?? null, name, pn.phone_number_id, tpl, lang, cat, extra.vars ?? { 1: 'Naam', 2: 'Polisnummer', 3: 'Bedrag' }, status, cat === 'MARKETING',
      extra.scheduled ?? null, !!extra.sms, extra.sms ?? null, extra.followup ?? null, extra.rejected ?? null, by, appr, appr ? ago(created - 30) : null,
      ['sending', 'done', 'paused'].includes(status) ? ago(created - 60) : null, status === 'done' ? ago(created - 240) : null, ago(created)],
  );
  const names = ['S. Doekhie', 'R. Amatkarijo', 'A. Kalloe', 'M. Vlijter', 'J. Lie', 'E. Sumter', 'K. Ramnarine', 'P. Soekhoe', 'L. Abena', 'D. Tjin', 'F. Mijnals', 'G. Mangal'];
  const dist = status === 'done' ? ['read', 'read', 'read', 'delivered', 'delivered', 'sent', 'failed', 'skipped'] : status === 'sending' ? ['read', 'delivered', 'pending', 'pending', 'queued', 'sent'] : ['pending'];
  await q(
    `INSERT INTO broadcast_recipients (broadcast_id, wa_id, name, params, status, skip_reason, sms_status, replied_at)
     SELECT $1, '597' || (7000000 + g*37)::text, ($3::text[])[1 + g % 12], ARRAY[($3::text[])[1 + g % 12], 'AU-' || (2200000 + g)::text, 'SRD ' || (450 + (g % 40) * 25)::text || ',00'],
            s, CASE WHEN s='skipped' THEN (ARRAY['opted_out','duplicate'])[1 + g % 2] END,
            CASE WHEN s='failed' AND $5::boolean THEN 'sent' END,
            CASE WHEN s='read' AND g % 9 = 0 THEN now() - interval '1 hour' END
       FROM (SELECT g, ($4::text[])[1 + (g % array_length($4::text[],1))] AS s FROM generate_series(1, $2::int) g) x`,
    [b.id, total, names, dist, !!extra.sms],
  );
  return b;
}
await broadcast('Premieherinnering december', aSR, dSR.inc, nSR, 'premie_herinnering', 'nl', 'UTILITY', 'done', priya.id, nadia.id, 4300, 1850,
  { sms: 'Beste {{1}}, uw premie voor polis {{2}} van {{3}} staat open. Assuria', followup: { after_hours: 48, when: 'not_read', template_name: 'premie_herinnering_2', template_language: 'nl' } });
await broadcast('Orkaanseizoen: controleer uw opstalverzekering', aGY, dGY.cs, nGY, 'hurricane_notice', 'en', 'UTILITY', 'done', ravi.id, ravi.id, 9000, 640, { vars: { 1: 'Name' } });
await broadcast('Polisverlenging januari 2027', aSR, dSR.ks, nSR, 'polis_verlenging', 'nl', 'UTILITY', 'sending', nadia.id, sandra.id, 90, 2400);
await broadcast('Kerstgroet en nieuwe reisverzekering', aSR, dSR.ks, nSR, 'kerst_reisverzekering', 'nl', 'MARKETING', 'pending_approval', priya.id, null, 35, 3120, { vars: { 1: 'Naam' }, scheduled: '2026-12-20T13:00:00Z' });
await broadcast('Bon Pasku i Aña Nobo', aCW, dCW.ks, nCW, 'pasku_greeting', 'pap', 'MARKETING', 'draft', shan.id, null, 20, 980, { vars: { 1: 'Nomber' } });
await broadcast('Premium reminder December', aTT, dTT.cs, nTT, 'premium_reminder', 'en', 'UTILITY', 'approved', aaliyah.id, sandra.id, 60, 720, { scheduled: '2026-12-15T12:00:00Z' });
await broadcast('Actie: 10% korting autoverzekering', aSR, dSR.ks, nSR, 'actie_auto', 'nl', 'MARKETING', 'rejected', kevin.id, sandra.id, 3000, 5000, { vars: { 1: 'Naam' }, rejected: 'Te veel ontvangers zonder opt-in. Gebruik alleen de lijst van klanten die toestemming gaven.' });

// ---------- chatbots ----------
const flow = {
  start: 'welcome',
  nodes: [
    { id: 'welcome', type: 'condition', x: 40, y: 140, data: { variable: '', op: 'office_hours', value: '08:00-16:30 mon-fri' }, next: 'menu', else_next: 'closed' },
    { id: 'closed', type: 'message', x: 340, y: 380, data: { text: 'Wij zijn nu gesloten (ma-vr 08:00-16:30). Laat uw vraag achter, wij antwoorden de volgende werkdag.' }, next: 'end' },
    { id: 'menu', type: 'list', x: 340, y: 60, data: { text: 'Welkom bij Assuria, {{contact.name}}! Waarmee kunnen we u helpen?', button: 'Kies een onderwerp', options: [
      { id: 'polis', title: 'Mijn polis', description: 'Verlenging, groene kaart, wijzigingen', next: 'polisnr' },
      { id: 'schade', title: 'Schade melden', description: 'Auto, woning, reis', next: 'schade' },
      { id: 'reis', title: 'Reisverzekering', description: 'Direct een offerte', next: 'periode' },
      { id: 'vraag', title: 'Andere vraag', description: 'Onze AI-assistent helpt u', next: 'ai' },
      { id: 'agent', title: 'Medewerker', description: 'Spreek een collega', next: 'handover' },
    ] } },
    { id: 'polisnr', type: 'question', x: 680, y: -40, data: { text: 'Wat is uw polisnummer?', variable: 'polisnummer', validate: 'text' }, next: 'lookup' },
    { id: 'lookup', type: 'api', x: 1000, y: -40, data: { url: 'https://api.assuria.sr/chatshout/polis', method: 'POST', save_as: 'polis', timeout_ms: 5000 }, next: 'polisinfo', else_next: 'handover' },
    { id: 'polisinfo', type: 'message', x: 1320, y: -40, data: { text: 'Uw polis {{polisnummer}} is geldig tot {{polis.einddatum}}. Openstaande premie: {{polis.saldo}}.' }, next: 'end' },
    { id: 'schade', type: 'buttons', x: 680, y: 120, data: { text: 'Wat voor schade wilt u melden?', options: [
      { id: 'auto', title: 'Auto', next: 'schade_ho' }, { id: 'woning', title: 'Woning', next: 'schade_ho' }, { id: 'reis_s', title: 'Reis', next: 'schade_ho' } ] } },
    { id: 'schade_ho', type: 'handover', x: 1000, y: 140, data: { text: 'Dank u. Een collega van Schade neemt het van hier over.', department_id: dSR.sch.id } },
    { id: 'periode', type: 'question', x: 680, y: 300, data: { text: 'Voor welke periode wilt u reizen? (bijvoorbeeld 05-01-2027 tot 26-01-2027)', variable: 'periode', validate: 'text' }, next: 'personen' },
    { id: 'personen', type: 'question', x: 1000, y: 300, data: { text: 'Met hoeveel personen reist u?', variable: 'personen', validate: 'number' }, next: 'reis_ho' },
    { id: 'reis_ho', type: 'handover', x: 1320, y: 300, data: { text: 'Dank u! Een adviseur stuurt u binnen een uur een offerte.', department_id: dSR.ks.id } },
    { id: 'ai', type: 'ai', x: 680, y: 460, data: { instructions: 'Je bent de vriendelijke assistent van Assuria Suriname. Antwoord kort, in de taal van de klant. Geef nooit bedragen of beloftes over uitkeringen.', knowledge: 'Openingstijden: ma-vr 08:00-16:30, za 08:00-12:00. Adres: Grote Hofstraat 1-3, Paramaribo. Groene kaart: op te halen aan de balie of per e-mail. Premie betalen: bankoverschrijving of aan de kas.', max_turns: 8, department_id: dSR.ks.id } },
    { id: 'handover', type: 'handover', x: 680, y: 620, data: { text: 'Een ogenblik alstublieft, een collega helpt u zo.', department_id: dSR.ks.id } },
    { id: 'end', type: 'end', x: 1640, y: 120, data: { text: 'Bedankt voor uw bericht! Nog een fijne dag.' } },
  ],
};
await q(`INSERT INTO chatbots (tenant_id, office_id, name, phone_number_id, enabled, trigger, language, flow, created_by, created_at, updated_at) VALUES ($1,$2,'Klantenservice Suriname',$3,true,'new_conversation','nl',$4,$5, now()-interval '20 days', now()-interval '2 days')`, [A.id, aSR.id, nSR.phone_number_id, flow, sandra.id]);
await q(`INSERT INTO chatbots (tenant_id, office_id, name, phone_number_id, enabled, trigger, keywords, language, flow, created_by, created_at, updated_at) VALUES ($1,$2,'Claims Guyana',$3,true,'keyword',ARRAY['claim','flood','accident'],'en',$4,$5, now()-interval '10 days', now()-interval '10 days')`, [A.id, aGY.id, nGY.phone_number_id, {
  start: 'q', nodes: [
    { id: 'q', type: 'question', x: 40, y: 60, data: { text: 'Sorry to hear that. What is your policy number?', variable: 'policy', validate: 'text' }, next: 'h' },
    { id: 'h', type: 'handover', x: 380, y: 60, data: { text: 'Thank you. A claims officer will reply shortly.', department_id: dGY.cl.id } },
  ] }, ravi.id]);
await q(`INSERT INTO chatbots (tenant_id, office_id, name, phone_number_id, enabled, trigger, language, flow, created_by) VALUES ($1,$2,'Kliente Servisio Kòrsou',$3,false,'new_conversation','pap',$4,$5)`, [A.id, aCW.id, nCW.phone_number_id, {
  start: 'w', nodes: [
    { id: 'w', type: 'buttons', x: 40, y: 60, data: { text: 'Bon bini na Assuria Kòrsou! Kon nos por yuda bo?', options: [{ id: 'i', title: 'Informashon', next: 'i' }, { id: 'a', title: 'Empleado', next: 'h' }] } },
    { id: 'i', type: 'message', x: 380, y: 20, data: { text: 'Nos ta habri djaluna te djabierne, 08:00 - 16:30.' }, next: 'e' },
    { id: 'h', type: 'handover', x: 380, y: 200, data: { text: 'Un momentu por fabor, un koléga ta yuda bo.' } },
    { id: 'e', type: 'end', x: 700, y: 20, data: { text: 'Danki pa bo mensahe!' } },
  ] }, shan.id]);

// usage counters derived from the messages
await q(`INSERT INTO usage_counters (tenant_id, month, metric, count)
  SELECT tenant_id, date_trunc('month', created_at)::date, m, count(*) FROM (
    SELECT tenant_id, created_at, unnest(CASE WHEN direction='inbound' THEN ARRAY['inbound']
      ELSE ARRAY_REMOVE(ARRAY['sent', CASE WHEN status IN ('delivered','read') THEN 'delivered' END, CASE WHEN status='failed' THEN 'failed' END,
        CASE WHEN billable AND pricing_category IS NOT NULL THEN 'meta_billable:' || pricing_category END], NULL) END) AS m FROM messages) x
  GROUP BY 1,2,3 ON CONFLICT (tenant_id, month, metric) DO UPDATE SET count = usage_counters.count + EXCLUDED.count`);
await q(`UPDATE users SET created_at = '2026-09-16'::timestamptz + random() * interval '60 days'`);
const botIds = await q('SELECT id, office_id FROM chatbots WHERE enabled');
const convIds = (await q('SELECT id FROM conversations WHERE tenant_id=$1', [A.id])).map((r) => r.id);
for (const b of botIds) await q(`INSERT INTO bot_sessions (tenant_id, chatbot_id, conversation_id, node_id, status, started_at, updated_at)
  SELECT $1, $2, ($3::uuid[])[1 + (g % array_length($3::uuid[],1))], 'end', CASE WHEN g % 3 = 0 THEN 'handover' ELSE 'done' END, now() - random() * interval '29 days', now()
    FROM generate_series(1, $4::int) g`, [A.id, b.id, convIds, b.office_id === aSR.id ? 412 : 57]);
// ---------- billing ----------
await q(`INSERT INTO webhook_endpoints (tenant_id, url, secret) VALUES ($1, 'https://api.assuria.sr/chatshout/events', 'whsec_demo')`, [A.id]);
await q(`INSERT INTO api_keys (tenant_id, name, prefix, key_hash, last_used_at, created_at) VALUES
  ($1, 'Polisadministratie (premieherinneringen)', 'gw_live_8Kq2', 'h1', now() - interval '4 minutes', '2026-09-22'),
  ($1, 'Schade-systeem', 'gw_live_Zt71', 'h2', now() - interval '2 hours', '2026-10-03'),
  ($1, 'Test (Roy)', 'gw_live_m0Pa', 'h3', '2026-10-20', '2026-10-01')`, [A.id]);
await q(`UPDATE api_keys SET revoked_at = '2026-11-02' WHERE key_hash='h3'`);
await q(`INSERT INTO api_keys (tenant_id, name, prefix, key_hash, last_used_at) VALUES ($1, 'Core banking', 'gw_live_Hk90', 'h4', now() - interval '1 minute')`, [H.id]);

let seq = 1000;
for (const t of [A, H, F, P, N]) {
  for (const month of ['2026-10', '2026-11']) {
    const drafts = await buildMonthlyInvoices(db, t.id, month);
    for (const d of drafts) {
      seq++;
      const paid = month === '2026-10' || t.id !== A.id && t.id !== P.id;
      await q(`INSERT INTO invoices (tenant_id, office_id, number, kind, period_start, period_end, status, lines, total_cents, issued_at, due_at, paid_at)
        VALUES ($1,$2,$3,'monthly',$4,$5,$6,$7,$8,$9,$10,$11)`,
        [t.id, d.office_id, `CS-2026-${seq}`, `${month}-01`, month === '2026-10' ? '2026-10-31' : '2026-11-30', paid ? 'paid' : 'sent', JSON.stringify(d.lines), d.total_cents,
          month === '2026-10' ? '2026-11-01' : '2026-12-01', month === '2026-10' ? '2026-11-15' : '2026-12-15', paid ? (month === '2026-10' ? '2026-11-10' : '2026-12-05') : null]);
    }
  }
}
await q(`INSERT INTO credit_requests (tenant_id, messages, price_cents, status, note, requested_by, created_at) VALUES ($1, 5000, 42500, 'requested', 'Betaald via bankoverschrijving op 08-12, ref FB-88213', $2, now() - interval '20 hours')`, [F.id, fAdmin.id]);
await q(`INSERT INTO credit_requests (tenant_id, messages, price_cents, status, note, requested_by, created_at) VALUES ($1, 1000, 12000, 'requested', 'Graag voor de feestdagen-actie', $2, now() - interval '3 hours')`, [P.id, pAdmin.id]);
await q(`INSERT INTO credit_requests (tenant_id, messages, price_cents, status, requested_by, decided_at, created_at) VALUES ($1, 2500, 21250, 'approved', $2, '2026-11-12', '2026-11-11')`, [F.id, fAdmin.id]);

// ---------- audit ----------
const audits: [string, string, string, Record<string, unknown>, number][] = [
  [`user:${sandra.id}`, 'user.created', A.id, { name: 'Shanaïra Martina', role: 'company_user' }, 9000],
  [`user:${sandra.id}`, 'office.created', A.id, { name: 'Curaçao', country_code: 'CW' }, 12000],
  [`user:${sandra.id}`, 'template.disabled', A.id, { name: 'actie_zomer_2026', language: 'nl' }, 7000],
  [`user:${nadia.id}`, 'broadcast.approved', A.id, { name: 'Premieherinnering december' }, 4270],
  [`user:${sandra.id}`, 'broadcast.rejected', A.id, { name: 'Actie: 10% korting autoverzekering' }, 2950],
  [`user:${sandra.id}`, 'chatbot.updated', A.id, { name: 'Klantenservice Suriname' }, 2880],
  [`user:${roy.id}`, 'api_key.created', A.id, { name: 'Schade-systeem' }, 95000],
  [`user:${roy.id}`, 'webhook.updated', A.id, { url: 'https://api.assuria.sr/chatshout/events' }, 94000],
  [`user:${sandra.id}`, 'user.updated', A.id, { name: 'Rachel van Es', disabled: true }, 28800],
  [`user:${sandra.id}`, 'user.updated', A.id, { name: 'Nadia Wongsodikromo', permissions: { 'broadcasts.approve': true } }, 15000],
];
for (const [actor, action, t, d, min] of audits) await q('INSERT INTO audit_log (tenant_id, actor, action, details, created_at) VALUES ($1,$2,$3,$4,$5)', [t, actor, action, d, ago(min)]);
await q("UPDATE audit_log SET created_at = '2026-09-15' WHERE created_at > now() - interval '1 hour' AND action IN ('tenant.created')");
console.log(JSON.stringify({ A: A.id, H: H.id, F: F.id, P: P.id, N: N.id, G: G.id }));
await db.end();

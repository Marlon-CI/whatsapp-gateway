/**
 * The ChatShout user manual, in English and Dutch.
 *
 * Shown in the dashboard on the Help page (role-aware) and built into a standalone HTML file by
 * scripts/build-manual.mts, so both always say the same. Body text is trusted HTML written here.
 *
 * Who a section is for uses the same marks as the approved "who can do what" sheet:
 *   y = yes, o = own office only, s = only when the company admin switched it on for that person.
 */
export type Audience = 'lucelence' | 'group' | 'office' | 'user' | 'it';
export type Access = 'y' | 'o' | 's';
export interface Text { en: string; nl: string }
export interface Section {
  id: string;
  title: Text;
  /** Dashboard pages (route names) this section explains; the "Help for this page" link uses it. */
  pages?: string[];
  roles: Partial<Record<Audience, Access>>;
  body: Text;
}
export interface Chapter { id: string; title: Text; sections: Section[] }

export const AUDIENCES: Audience[] = ['lucelence', 'group', 'office', 'user', 'it'];

export const AUDIENCE_LABEL: Record<Audience, Text> = {
  lucelence: { en: 'Lucelence admin', nl: 'Lucelence-beheerder' },
  group: { en: 'Company admin (group)', nl: 'Bedrijfsbeheerder (groep)' },
  office: { en: 'Company admin (office)', nl: 'Bedrijfsbeheerder (vestiging)' },
  user: { en: 'Company user', nl: 'Gebruiker' },
  it: { en: 'Company IT', nl: 'IT-medewerker' },
};

export const ACCESS_LABEL: Record<Access, Text> = {
  y: { en: 'Yes', nl: 'Ja' },
  o: { en: 'Own office', nl: 'Eigen vestiging' },
  s: { en: 'If switched on', nl: 'Als aangezet' },
};

const ALL = { lucelence: 'y', group: 'y', office: 'y', user: 'y', it: 'y' } as const;
const ADMINS = { lucelence: 'y', group: 'y', office: 'o' } as const;
const WORKERS = { lucelence: 'y', group: 'y', office: 'o', user: 'o' } as const;
const L = { lucelence: 'y' } as const;

export const MANUAL: Chapter[] = [
  {
    id: 'start',
    title: { en: 'Getting started', nl: 'Aan de slag' },
    sections: [
      {
        id: 'what-is-chatshout',
        title: { en: 'What ChatShout does', nl: 'Wat ChatShout doet' },
        roles: ALL,
        body: {
          en: `<p>ChatShout lets your organisation talk with customers on WhatsApp from one web dashboard. It is built by Lucelence Solutions, the team behind SMSShout, on Meta's official WhatsApp Business Platform.</p>
<ul>
<li><b>Inbox</b>: your whole team answers customers who message your WhatsApp number, sorted by department.</li>
<li><b>Broadcasts</b>: send an approved message to a list from Excel, for example a premium reminder.</li>
<li><b>Notifications from your own systems</b>: your IT connects your core system through the API, for example for payment confirmations or one-time codes.</li>
<li><b>Chatbots</b>: answer common questions day and night and hand the customer to the right department.</li>
<li><b>Reports and billing</b>: what was sent, read and answered, and what it costs.</li>
</ul>
<p>Open ChatShout in a browser (Chrome, Edge, Safari or Firefox) on a computer. It also works on a tablet. Nothing needs to be installed.</p>`,
          nl: `<p>Met ChatShout praat uw organisatie via WhatsApp met klanten, vanuit één webdashboard. Het is gemaakt door Lucelence Solutions, het team achter SMSShout, op het officiële WhatsApp Business Platform van Meta.</p>
<ul>
<li><b>Inbox</b>: uw hele team beantwoordt klanten die uw WhatsApp-nummer berichten, verdeeld per afdeling.</li>
<li><b>Bulkberichten</b>: stuur een goedgekeurd bericht naar een lijst uit Excel, bijvoorbeeld een premieherinnering.</li>
<li><b>Meldingen uit uw eigen systemen</b>: uw IT koppelt uw kernsysteem via de API, bijvoorbeeld voor betaalbevestigingen of eenmalige codes.</li>
<li><b>Chatbots</b>: beantwoord veelgestelde vragen dag en nacht en geef de klant door aan de juiste afdeling.</li>
<li><b>Rapporten en facturatie</b>: wat er verstuurd, gelezen en beantwoord is, en wat het kost.</li>
</ul>
<p>Open ChatShout in een browser (Chrome, Edge, Safari of Firefox) op een computer. Een tablet werkt ook. U hoeft niets te installeren.</p>`,
        },
      },
      {
        id: 'sign-in',
        title: { en: 'Signing in, language and password', nl: 'Inloggen, taal en wachtwoord' },
        pages: ['account'],
        roles: ALL,
        body: {
          en: `<ol>
<li>Open the ChatShout address you received and sign in with your email address and the temporary password your admin gave you.</li>
<li>Go to <b>Account</b> and choose <b>Change password</b>. Use at least 10 characters. Changing it signs you out on your other devices.</li>
<li>Switch between Dutch and English with <b>NL / EN</b> at the bottom left. ChatShout remembers your choice.</li>
</ol>
<p>Forgot your password? Ask your company admin or your Lucelence account manager for a new login. Never share your password: everything you do is recorded under your name.</p>`,
          nl: `<ol>
<li>Open het ChatShout-adres dat u kreeg en log in met uw e-mailadres en het tijdelijke wachtwoord van uw beheerder.</li>
<li>Ga naar <b>Account</b> en kies <b>Wachtwoord wijzigen</b>. Gebruik minstens 10 tekens. Na het wijzigen wordt u op uw andere apparaten uitgelogd.</li>
<li>Wissel tussen Nederlands en Engels met <b>NL / EN</b> linksonder. ChatShout onthoudt uw keuze.</li>
</ol>
<p>Wachtwoord vergeten? Vraag uw bedrijfsbeheerder of uw accountmanager bij Lucelence om een nieuwe login. Deel uw wachtwoord nooit: alles wat u doet wordt onder uw naam vastgelegd.</p>`,
        },
      },
      {
        id: 'user-types',
        title: { en: 'The five user types', nl: 'De vijf soorten gebruikers' },
        pages: ['team'],
        roles: ALL,
        body: {
          en: `<p>What you see in the menu depends on your user type. Your type is shown at the bottom left, under your name.</p>
<table><thead><tr><th>User type</th><th>What they do</th></tr></thead><tbody>
<tr><td><b>Lucelence admin</b></td><td>Lucelence staff. Manages all clients, plans and invoices, and can open a client's dashboard to help.</td></tr>
<tr><td><b>Company admin (group)</b></td><td>Manages the whole company: all country offices, numbers, users, templates and billing.</td></tr>
<tr><td><b>Company admin (office)</b></td><td>The same, but only for one country office, for example Guyana.</td></tr>
<tr><td><b>Company user</b></td><td>Answers customers, sends broadcasts and reads reports for their office and departments.</td></tr>
<tr><td><b>Company IT</b></td><td>Connects the company's own systems. Only sees API keys and webhooks.</td></tr>
</tbody></table>
<p>A company admin can switch extra rights on for a single user, for example "Approve broadcasts" for a team lead. The full overview is the "Who can do what" sheet at the end of this manual.</p>`,
          nl: `<p>Wat u in het menu ziet, hangt af van uw soort gebruiker. Die staat linksonder, onder uw naam.</p>
<table><thead><tr><th>Soort gebruiker</th><th>Wat die doet</th></tr></thead><tbody>
<tr><td><b>Lucelence-beheerder</b></td><td>Medewerker van Lucelence. Beheert alle klanten, abonnementen en facturen, en kan het dashboard van een klant openen om te helpen.</td></tr>
<tr><td><b>Bedrijfsbeheerder (groep)</b></td><td>Beheert het hele bedrijf: alle vestigingen, nummers, gebruikers, sjablonen en facturatie.</td></tr>
<tr><td><b>Bedrijfsbeheerder (vestiging)</b></td><td>Hetzelfde, maar alleen voor één vestiging in één land, bijvoorbeeld Guyana.</td></tr>
<tr><td><b>Gebruiker</b></td><td>Beantwoordt klanten, verstuurt bulkberichten en bekijkt rapporten voor de eigen vestiging en afdelingen.</td></tr>
<tr><td><b>IT-medewerker</b></td><td>Koppelt de eigen systemen van het bedrijf. Ziet alleen API-sleutels en webhooks.</td></tr>
</tbody></table>
<p>Een bedrijfsbeheerder kan losse rechten aanzetten voor één gebruiker, bijvoorbeeld "Bulkberichten goedkeuren" voor een teamleider. Het volledige overzicht staat in de tabel "Wie mag wat" achteraan deze handleiding.</p>`,
        },
      },
      {
        id: 'the-screen',
        title: { en: 'Finding your way', nl: 'Uw weg vinden' },
        roles: ALL,
        body: {
          en: `<ul>
<li>The <b>menu</b> on the left only shows the pages you may use.</li>
<li>Under the logo you see your company and office. "All offices" means you work for the whole group.</li>
<li><b>Help</b> in the menu opens this manual at the part about the page you were on.</li>
<li><b>Sign out</b> is at the bottom left. Sign out on shared computers.</li>
</ul>`,
          nl: `<ul>
<li>Het <b>menu</b> links toont alleen de pagina's die u mag gebruiken.</li>
<li>Onder het logo staan uw bedrijf en vestiging. "Alle vestigingen" betekent dat u voor de hele groep werkt.</li>
<li><b>Help</b> in het menu opent deze handleiding bij het deel over de pagina waar u was.</li>
<li><b>Uitloggen</b> staat linksonder. Log altijd uit op een gedeelde computer.</li>
</ul>`,
        },
      },
      {
        id: 'first-steps-company',
        title: { en: 'First steps for a new company', nl: 'Eerste stappen voor een nieuw bedrijf' },
        pages: ['setup'],
        roles: { lucelence: 'y', group: 'y', office: 'o' },
        body: {
          en: `<p>The page <b>Set up WhatsApp</b> shows a checklist and your next step. In short:</p>
<ol>
<li><b>Connect your WhatsApp Business number</b> through Meta (see "Connect a WhatsApp number").</li>
<li><b>Add a payment method at Meta</b>, unless Lucelence pays Meta for you (group admin only).</li>
<li><b>Add your departments and users</b> on <b>Team &amp; departments</b>.</li>
<li><b>Create your first template</b> on <b>Templates</b> and wait for Meta's approval, usually within a day.</li>
<li>Optional: build a chatbot, let your IT connect your systems, and send a first broadcast.</li>
</ol>`,
          nl: `<p>De pagina <b>WhatsApp instellen</b> toont een checklist en uw volgende stap. In het kort:</p>
<ol>
<li><b>Koppel uw WhatsApp Business-nummer</b> via Meta (zie "Een WhatsApp-nummer koppelen").</li>
<li><b>Voeg een betaalmethode toe bij Meta</b>, tenzij Lucelence Meta voor u betaalt (alleen groepsbeheerder).</li>
<li><b>Voeg uw afdelingen en gebruikers toe</b> op <b>Team &amp; afdelingen</b>.</li>
<li><b>Maak uw eerste sjabloon</b> op <b>Sjablonen</b> en wacht op goedkeuring door Meta, meestal binnen een dag.</li>
<li>Daarna eventueel: bouw een chatbot, laat uw IT uw systemen koppelen en verstuur een eerste bulkbericht.</li>
</ol>`,
        },
      },
      {
        id: 'first-steps-it',
        title: { en: 'First steps for Company IT', nl: 'Eerste stappen voor de IT-medewerker' },
        pages: ['developers'],
        roles: { it: 'y', group: 'y', lucelence: 'y' },
        body: {
          en: `<p>As Company IT you only see <b>API &amp; webhooks</b> and your <b>Account</b>. You can send messages from your own systems and receive customer replies and delivery updates. Read the chapter "API and webhooks". Message templates are made by your company admin: ask them for the exact template name and language.</p>`,
          nl: `<p>Als IT-medewerker ziet u alleen <b>API &amp; webhooks</b> en uw <b>Account</b>. U kunt berichten versturen vanuit uw eigen systemen en antwoorden van klanten en afleverstatussen ontvangen. Lees het hoofdstuk "API en webhooks". Berichtsjablonen worden gemaakt door uw bedrijfsbeheerder: vraag die om de precieze sjabloonnaam en taal.</p>`,
        },
      },
    ],
  },
  {
    id: 'lucelence',
    title: { en: 'Lucelence: clients and money', nl: 'Lucelence: klanten en geld' },
    sections: [
      {
        id: 'clients',
        title: { en: 'Clients overview', nl: 'Klantenoverzicht' },
        pages: ['clients'],
        roles: L,
        body: {
          en: `<p><b>Clients</b> lists every company with its status, plan, numbers, messages sent and received this month and the fees so far. The tiles at the top show active clients, connected numbers, messages sent and the expected fees for this month.</p>
<p>When clients send through YCloud, the <b>YCloud balance</b> tile shows the prepaid balance that pays Meta's charges. A warning appears when it drops below the amount set on <b>Plans</b>. Top it up in the YCloud console in time: when it runs out, those clients cannot send WhatsApp messages.</p>
<p>Click a client to open its details.</p>`,
          nl: `<p><b>Klanten</b> toont elk bedrijf met status, abonnement, nummers, berichten verstuurd en ontvangen deze maand en de kosten tot nu toe. De tegels bovenaan tonen actieve klanten, gekoppelde nummers, verstuurde berichten en de verwachte inkomsten deze maand.</p>
<p>Als klanten via YCloud versturen, toont de tegel <b>YCloud balance</b> het vooruitbetaalde saldo waarmee Meta's kosten betaald worden. Er verschijnt een waarschuwing als het onder het bedrag komt dat op <b>Abonnementen</b> is ingesteld. Vul het op tijd aan in de YCloud-console: als het op is, kunnen die klanten geen WhatsApp-berichten versturen.</p>
<p>Klik op een klant om de details te openen.</p>`,
        },
      },
      {
        id: 'new-client',
        title: { en: 'Add a client and its first company admin', nl: 'Een klant en de eerste bedrijfsbeheerder toevoegen' },
        pages: ['clients'],
        roles: L,
        body: {
          en: `<ol>
<li>On <b>Clients</b>, press <b>New client</b>. Fill in the name, choose a plan and how they pay: <b>Monthly afterwards</b> (postpaid) or <b>In advance (bundles)</b> (prepaid). Press <b>Create</b>.</li>
<li>On the client page, choose the <b>WhatsApp backend</b>: <b>YCloud</b> (Lucelence pays Meta and passes the charges on in the invoice) or <b>Meta direct</b> (the client pays Meta with its own card).</li>
<li>Under the owner login, fill in the name and email of the client's first company admin and press <b>Add owner login</b>. Copy the temporary password that appears: it is shown only once. Send it to the client in a safe way.</li>
<li>Optional: switch on the <b>AI agent add-on</b> (see "AI agent: prices, limits and cost per client") or, on Starter, the <b>Chatbot builder add-on</b>.</li>
</ol>
<p>Here you can also change the plan, switch between postpaid and prepaid, correct a prepaid balance, or set the status to suspended. A suspended client cannot sign in or send.</p>`,
          nl: `<ol>
<li>Druk op <b>Klanten</b> op <b>New client</b>. Vul de naam in, kies een abonnement en hoe ze betalen: <b>Monthly afterwards</b> (achteraf) of <b>In advance (bundles)</b> (vooraf). Druk op <b>Create</b>.</li>
<li>Kies op de klantpagina de <b>WhatsApp backend</b>: <b>YCloud</b> (Lucelence betaalt Meta en rekent de kosten door op de factuur) of <b>Meta direct</b> (de klant betaalt Meta met een eigen kaart).</li>
<li>Vul bij de owner login naam en e-mail van de eerste bedrijfsbeheerder in en druk op <b>Add owner login</b>. Kopieer het tijdelijke wachtwoord dat verschijnt: het wordt maar één keer getoond. Stuur het veilig naar de klant.</li>
<li>Eventueel: zet de <b>AI agent add-on</b> aan (zie "AI-assistent: prijzen, limieten en kosten per klant"), of op Starter de <b>Chatbot builder add-on</b>.</li>
</ol>
<p>Hier wijzigt u ook het abonnement, wisselt u tussen achteraf en vooraf betalen, corrigeert u een prepaid saldo of zet u de status op geschorst. Een geschorste klant kan niet inloggen en niet versturen.</p>`,
        },
      },
      {
        id: 'onboarding-link',
        title: { en: 'Send a client a link to connect its number', nl: 'Een klant een link sturen om het nummer te koppelen' },
        pages: ['clients'],
        roles: L,
        body: {
          en: `<p>On the client page, press <b>Create onboarding link</b> and then <b>Copy link</b>. Send it to the client: it opens Meta's signup, where they connect their WhatsApp Business number. Links work for 7 days.</p>
<p>For clients on YCloud, press <b>Sync numbers from YCloud</b> after they connected, so the numbers show up in ChatShout.</p>`,
          nl: `<p>Druk op de klantpagina op <b>Create onboarding link</b> en daarna op <b>Copy link</b>. Stuur de link naar de klant: die opent de aanmelding bij Meta, waar de klant het WhatsApp Business-nummer koppelt. Links werken 7 dagen.</p>
<p>Druk voor klanten op YCloud na het koppelen op <b>Sync numbers from YCloud</b>, zodat de nummers in ChatShout verschijnen.</p>`,
        },
      },
      {
        id: 'act-as',
        title: { en: "Work inside a client's dashboard", nl: 'Werken in het dashboard van een klant' },
        pages: ['clients'],
        roles: L,
        body: {
          en: `<p>To help a client, open its page and press <b>Open company dashboard</b>. You now work as its group admin and can do everything they can. An orange bar at the top reminds you. Every change you make goes into that company's audit trail under your name.</p>
<p>Press <b>Back to all clients</b> in the orange bar when you are done.</p>`,
          nl: `<p>Om een klant te helpen, opent u de klantpagina en drukt u op <b>Open dashboard van dit bedrijf</b>. U werkt dan als groepsbeheerder van dat bedrijf en kunt alles wat zij kunnen. Een oranje balk bovenaan herinnert u daaraan. Elke wijziging komt onder uw naam in de audittrail van dat bedrijf.</p>
<p>Druk op <b>Terug naar alle klanten</b> in de oranje balk als u klaar bent.</p>`,
        },
      },
      {
        id: 'plans',
        title: { en: 'Plans, prices and Meta margin', nl: 'Abonnementen, prijzen en marge op Meta' },
        pages: ['plans'],
        roles: L,
        body: {
          en: `<p><b>Plans</b> holds Starter, Business and Enterprise. Per plan you set the monthly fee, included messages, the price per extra message, chatbots, offices, numbers and the price per AI answer. Press <b>Save plan</b>. A change counts from the next invoice of every company on that plan. Untick <b>Can be chosen for new clients</b> to retire a plan.</p>
<p>Under <b>Meta charges and YCloud balance</b> you set the <b>margin on Meta's charges</b> (in %, 0 means at cost) for clients on YCloud, and the balance below which ChatShout warns you.</p>`,
          nl: `<p><b>Abonnementen</b> bevat Starter, Business en Enterprise. Per abonnement stelt u het maandbedrag in, de inbegrepen berichten, de prijs per extra bericht, chatbots, vestigingen, nummers en de prijs per AI-antwoord. Druk op <b>Abonnement opslaan</b>. Een wijziging telt vanaf de volgende factuur van elk bedrijf met dat abonnement. Zet <b>Te kiezen voor nieuwe klanten</b> uit om een abonnement niet meer aan te bieden.</p>
<p>Onder <b>Meta charges and YCloud balance</b> stelt u de <b>marge op Meta's kosten</b> in (in %, 0 is kostprijs) voor klanten op YCloud, en het saldo waaronder ChatShout u waarschuwt.</p>`,
        },
      },
      {
        id: 'client-ai',
        title: { en: 'AI agent: prices, limits and cost per client', nl: 'AI-assistent: prijzen, limieten en kosten per klant' },
        pages: ['clients', 'plans'],
        roles: L,
        body: {
          en: `<p>On <b>Plans</b>, under <b>AI agent add-on</b>, set per plan the add-on fee per month, the AI replies included, the price per extra AI reply, the add-on fee and price per reply for clients with their own Claude key, and an optional <b>AI limit a month</b>. Hand-overs to a colleague are never billed.</p>
<p>Switch the add-on on for a client with <b>AI agent add-on</b> on its page. The <b>AI agent</b> card there shows this month's AI replies, free hand-overs, what Lucelence's Anthropic account cost for this client, and the limit. Under <b>Special AI prices for this client</b> you can set other prices or another limit; empty fields use the plan. If the client connected its own key, you see its last 4 characters and status, and can remove it.</p>`,
          nl: `<p>Stel op <b>Abonnementen</b>, onder <b>AI agent add-on</b>, per abonnement in: het add-on bedrag per maand, de inbegrepen AI-antwoorden, de prijs per extra AI-antwoord, het add-on bedrag en de prijs per antwoord voor klanten met een eigen Claude-sleutel, en eventueel een <b>AI limit a month</b> (AI-limiet per maand). Doorgeven aan een collega wordt nooit gefactureerd.</p>
<p>Zet de add-on voor een klant aan met <b>AI agent add-on</b> op de klantpagina. De kaart <b>AI agent</b> daar toont de AI-antwoorden van deze maand, gratis doorgiftes, wat het Anthropic-account van Lucelence voor deze klant kostte, en de limiet. Onder <b>Special AI prices for this client</b> stelt u andere prijzen of een andere limiet in; lege velden gebruiken het abonnement. Heeft de klant een eigen sleutel gekoppeld, dan ziet u de laatste 4 tekens en de status, en kunt u hem verwijderen.</p>`,
        },
      },
      {
        id: 'invoices',
        title: { en: 'Invoices and prepaid bundles', nl: 'Facturen en prepaid bundels' },
        pages: ['invoices'],
        roles: L,
        body: {
          en: `<ol>
<li>On the 1st of each month at 06:00 Suriname time, ChatShout makes a <b>draft invoice</b> for every client. You can also press <b>Make drafts</b> for a chosen month.</li>
<li>Open a draft, check it, and use <b>Print or save as PDF</b> to send it. Then press <b>Mark as sent</b>, and <b>Mark as paid</b> once the money is in. A wrong invoice can be made <b>Void</b>; it stays in the list.</li>
<li>Prepaid clients ask for message bundles. They appear under <b>Bundle requests</b>. When payment is in, press <b>Paid, approve</b>: the messages are added and a paid bundle invoice is made. Or press <b>Reject</b>.</li>
</ol>`,
          nl: `<ol>
<li>Op de 1e van elke maand om 06:00 Surinaamse tijd maakt ChatShout voor elke klant een <b>conceptfactuur</b>. U kunt ook op <b>Concepten maken</b> drukken voor een gekozen maand.</li>
<li>Open een concept, controleer het en gebruik <b>Afdrukken of opslaan als pdf</b> om het te versturen. Druk daarna op <b>Markeren als verstuurd</b>, en op <b>Markeren als betaald</b> zodra het geld binnen is. Een foute factuur maakt u <b>Ongeldig</b>; hij blijft in de lijst staan.</li>
<li>Klanten die vooraf betalen vragen berichtenbundels aan. Die verschijnen onder <b>Bundelaanvragen</b>. Is de betaling binnen, druk dan op <b>Betaald, goedkeuren</b>: de berichten worden bijgeschreven en er komt een betaalde bundelfactuur. Of druk op <b>Afkeuren</b>.</li>
</ol>`,
        },
      },
    ],
  },
  {
    id: 'setup',
    title: { en: 'WhatsApp numbers and offices', nl: 'WhatsApp-nummers en vestigingen' },
    sections: [
      {
        id: 'connect-number',
        title: { en: 'Connect a WhatsApp number', nl: 'Een WhatsApp-nummer koppelen' },
        pages: ['setup'],
        roles: ADMINS,
        body: {
          en: `<p>You need a phone number that can receive an SMS or call, and access to your company's Facebook / Meta business account.</p>
<ol>
<li>Go to <b>Set up WhatsApp</b> and press <b>Connect a number</b>. A Meta window opens.</li>
<li>Sign in with Facebook, choose or create your business portfolio, and fill in the display name customers will see (for example "Assuria Suriname").</li>
<li>Enter the phone number and the code Meta sends to it.</li>
<li>When the window closes, the number appears in ChatShout. An office admin connects numbers for their own office only.</li>
</ol>
<p>Meta checks your display name. Until your business is verified by Meta, you can send to a limited number of customers per day.</p>`,
          nl: `<p>U heeft een telefoonnummer nodig dat een sms of oproep kan ontvangen, en toegang tot het Facebook / Meta-bedrijfsaccount van uw bedrijf.</p>
<ol>
<li>Ga naar <b>WhatsApp instellen</b> en druk op <b>Nummer koppelen</b>. Er opent een venster van Meta.</li>
<li>Log in met Facebook, kies of maak uw bedrijfsportfolio en vul de weergavenaam in die klanten zien (bijvoorbeeld "Assuria Suriname").</li>
<li>Vul het telefoonnummer in en de code die Meta ernaar stuurt.</li>
<li>Als het venster sluit, verschijnt het nummer in ChatShout. Een vestigingsbeheerder koppelt alleen nummers voor de eigen vestiging.</li>
</ol>
<p>Meta controleert uw weergavenaam. Zolang uw bedrijf niet door Meta geverifieerd is, kunt u per dag naar een beperkt aantal klanten versturen.</p>`,
        },
      },
      {
        id: 'meta-billing',
        title: { en: 'Pay Meta for WhatsApp messages', nl: 'Meta betalen voor WhatsApp-berichten' },
        pages: ['setup', 'billing'],
        roles: { group: 'y', lucelence: 'y' },
        body: {
          en: `<p>Meta charges per message for templates (marketing, utility, authentication). Replies within 24 hours after a customer wrote are free. How you pay depends on your contract:</p>
<ul>
<li><b>Meta direct</b>: press <b>Open Meta Billing</b> on <b>Set up WhatsApp</b> and add a company card there. ChatShout never asks for card details.</li>
<li><b>Through Lucelence (YCloud)</b>: you do nothing. Meta's charges appear as a separate line on your ChatShout invoice.</li>
</ul>`,
          nl: `<p>Meta rekent per bericht voor sjablonen (marketing, service, authenticatie). Antwoorden binnen 24 uur nadat een klant schreef zijn gratis. Hoe u betaalt hangt af van uw contract:</p>
<ul>
<li><b>Meta direct</b>: druk op <b>Meta Billing openen</b> op <b>WhatsApp instellen</b> en voeg daar een bedrijfskaart toe. ChatShout vraagt nooit om kaartgegevens.</li>
<li><b>Via Lucelence (YCloud)</b>: u hoeft niets te doen. Meta's kosten staan als aparte regel op uw ChatShout-factuur.</li>
</ul>`,
        },
      },
      {
        id: 'offices',
        title: { en: 'Country offices and number settings', nl: 'Vestigingen en nummerinstellingen' },
        pages: ['offices'],
        roles: { lucelence: 'y', group: 'y', office: 'o' },
        body: {
          en: `<p>One company has one login and one Meta business portfolio. Each country office has its own WhatsApp number, departments, users and templates in its own language. Companies on Enterprise can have offices in more countries.</p>
<ul>
<li><b>Add office</b> (group admin, Enterprise only): choose the country and a name.</li>
<li>Per number, choose which department <b>new chats go to</b>.</li>
<li>Tick <b>Also used in the WhatsApp Business app on a phone</b> if the number is also used in the app. Messages sent from the phone then show up in the inbox too.</li>
<li>Per office you see whether it is on the <b>group invoice</b> or has its <b>own invoice</b>.</li>
</ul>
<p>An office admin sees and changes only their own office.</p>`,
          nl: `<p>Eén bedrijf heeft één login en één Meta-bedrijfsportfolio. Elke vestiging heeft een eigen WhatsApp-nummer, afdelingen, gebruikers en sjablonen in de eigen taal. Bedrijven met Enterprise kunnen vestigingen in meer landen hebben.</p>
<ul>
<li><b>Vestiging toevoegen</b> (groepsbeheerder, alleen Enterprise): kies het land en een naam.</li>
<li>Kies per nummer naar welke afdeling <b>nieuwe chats gaan</b>.</li>
<li>Vink aan dat het nummer <b>ook in de WhatsApp Business-app op een telefoon</b> gebruikt wordt als dat zo is. Berichten vanaf de telefoon verschijnen dan ook in de inbox.</li>
<li>Per vestiging ziet u of die op de <b>groepsfactuur</b> staat of een <b>eigen factuur</b> heeft.</li>
</ul>
<p>Een vestigingsbeheerder ziet en wijzigt alleen de eigen vestiging.</p>`,
        },
      },
    ],
  },
  {
    id: 'team',
    title: { en: 'Team and departments', nl: 'Team en afdelingen' },
    sections: [
      {
        id: 'departments',
        title: { en: 'Departments', nl: 'Afdelingen' },
        pages: ['team'],
        roles: ADMINS,
        body: {
          en: `<p>Each department (for example Claims, Customer service, Sales) has its own users, templates and inbox queue. On <b>Team &amp; departments</b>, type a name under <b>New department</b> and press <b>Add</b>. Use <b>Rename</b> or <b>Delete</b> next to a department to change it.</p>`,
          nl: `<p>Elke afdeling (bijvoorbeeld Schade, Klantenservice, Verkoop) heeft eigen gebruikers, sjablonen en een eigen inbox-wachtrij. Typ op <b>Team &amp; afdelingen</b> een naam onder <b>Nieuwe afdeling</b> en druk op <b>Toevoegen</b>. Met <b>Hernoemen</b> of <b>Verwijderen</b> naast een afdeling past u die aan.</p>`,
        },
      },
      {
        id: 'users',
        title: { en: 'Add and manage users', nl: 'Gebruikers toevoegen en beheren' },
        pages: ['team'],
        roles: ADMINS,
        body: {
          en: `<ol>
<li>On <b>Team &amp; departments</b>, press <b>Invite user</b>.</li>
<li>Fill in name and email, choose the user type (company admin, company user or Company IT), the office and the departments.</li>
<li>Copy the <b>temporary password</b> that appears (shown once) and give it to the person. They change it after signing in.</li>
</ol>
<p>Press <b>Edit</b> next to a person to change their type, office, departments or single <b>permissions</b>. "From the role" means the default for their type. Press <b>Disable</b> when someone leaves: they are signed out at once and their history stays. <b>Enable</b> brings them back.</p>
<p>Companies are billed for company admins only, so add as many company users as you need. An office admin manages only people of their own office.</p>`,
          nl: `<ol>
<li>Druk op <b>Team &amp; afdelingen</b> op <b>Gebruiker toevoegen</b>.</li>
<li>Vul naam en e-mail in, kies de soort gebruiker (bedrijfsbeheerder, gebruiker of IT-medewerker), de vestiging en de afdelingen.</li>
<li>Kopieer het <b>tijdelijke wachtwoord</b> dat verschijnt (eenmalig getoond) en geef het aan de persoon. Die wijzigt het na het inloggen.</li>
</ol>
<p>Druk op <b>Wijzigen</b> naast iemand om de soort, vestiging, afdelingen of losse <b>rechten</b> aan te passen. "Volgens de rol" betekent de standaard voor die soort. Druk op <b>Uitschakelen</b> als iemand vertrekt: die wordt direct uitgelogd en de geschiedenis blijft bewaard. Met <b>Inschakelen</b> komt die terug.</p>
<p>Bedrijven betalen alleen voor bedrijfsbeheerders, dus voeg zoveel gebruikers toe als nodig. Een vestigingsbeheerder beheert alleen mensen van de eigen vestiging.</p>`,
        },
      },
      {
        id: 'permissions',
        title: { en: 'Single permissions you can switch on', nl: 'Losse rechten die u kunt aanzetten' },
        pages: ['team'],
        roles: ADMINS,
        body: {
          en: `<p>Useful extras for a company user, for example a team lead:</p>
<ul>
<li><b>See every department in the inbox</b>: the team lead sees all chats of the office.</li>
<li><b>Approve broadcasts</b>: may approve or reject broadcasts of colleagues.</li>
<li><b>Manage templates</b>: may create and remove saved replies.</li>
<li><b>Build chatbots</b>: may build, test and switch chatbots on or off.</li>
</ul>
<p>Every change is kept in the audit trail.</p>`,
          nl: `<p>Handige extra's voor een gebruiker, bijvoorbeeld een teamleider:</p>
<ul>
<li><b>Elke afdeling zien in de inbox</b>: de teamleider ziet alle chats van de vestiging.</li>
<li><b>Bulkberichten goedkeuren</b>: mag bulkberichten van collega's goedkeuren of afkeuren.</li>
<li><b>Sjablonen beheren</b>: mag standaardantwoorden maken en verwijderen.</li>
<li><b>Chatbots bouwen</b>: mag chatbots bouwen, testen en aan- of uitzetten.</li>
</ul>
<p>Elke wijziging wordt in de audittrail bewaard.</p>`,
        },
      },
      {
        id: 'audit',
        title: { en: 'Audit trail', nl: 'Audittrail' },
        pages: ['audit'],
        roles: ADMINS,
        body: {
          en: `<p><b>Audit trail</b> shows who changed what and when: users, departments, templates, numbers, chatbots, settings and actions by Lucelence staff inside your dashboard. Press <b>Load more</b> to go further back. Nothing can be removed from it.</p>`,
          nl: `<p><b>Audittrail</b> toont wie wat wanneer heeft gewijzigd: gebruikers, afdelingen, sjablonen, nummers, chatbots, instellingen en handelingen van Lucelence-medewerkers in uw dashboard. Druk op <b>Meer laden</b> om verder terug te gaan. Er kan niets uit verwijderd worden.</p>`,
        },
      },
    ],
  },
  {
    id: 'daily',
    title: { en: 'Daily work: inbox and messages', nl: 'Dagelijks werk: inbox en berichten' },
    sections: [
      {
        id: 'overview',
        title: { en: 'Overview', nl: 'Overzicht' },
        pages: ['overview'],
        roles: WORKERS,
        body: {
          en: `<p><b>Overview</b> shows this month's messages: sent, delivered, received and failed, for your numbers. Admins also see this month's bill so far. Company users see only their office.</p>`,
          nl: `<p><b>Overzicht</b> toont de berichten van deze maand: verstuurd, afgeleverd, ontvangen en mislukt, voor uw nummers. Beheerders zien ook de rekening tot nu toe. Gebruikers zien alleen hun eigen vestiging.</p>`,
        },
      },
      {
        id: 'inbox',
        title: { en: 'Answer customers in the inbox', nl: 'Klanten beantwoorden in de inbox' },
        pages: ['inbox'],
        roles: WORKERS,
        body: {
          en: `<ol>
<li>Open <b>Inbox</b>. Customers who message your number appear on the left. Use the tabs <b>Mine</b>, <b>Unassigned</b> and <b>All</b>, or search on name or number.</li>
<li>Click a conversation. Type your answer at the bottom and press <b>Send</b>.</li>
<li>Type <b>/</b> to pick a saved reply.</li>
</ol>
<p><b>The 24-hour rule.</b> WhatsApp lets you answer freely for 24 hours after the customer's last message. The inbox shows how many hours are left. After that you can only send an approved template: choose it under <b>Template</b> and press <b>Send template</b>. When the customer answers, the 24 hours start again.</p>
<p>You see chats of your own office's numbers and your departments. A team lead with "See every department" sees all departments.</p>`,
          nl: `<ol>
<li>Open <b>Inbox</b>. Klanten die uw nummer berichten verschijnen links. Gebruik de tabbladen <b>Van mij</b>, <b>Niet toegewezen</b> en <b>Alle</b>, of zoek op naam of nummer.</li>
<li>Klik op een gesprek. Typ onderaan uw antwoord en druk op <b>Versturen</b>.</li>
<li>Typ <b>/</b> om een standaardantwoord te kiezen.</li>
</ol>
<p><b>De 24-uursregel.</b> WhatsApp laat u vrij antwoorden tot 24 uur na het laatste bericht van de klant. De inbox toont hoeveel uur er nog over is. Daarna kunt u alleen een goedgekeurd sjabloon sturen: kies het onder <b>Template</b> en druk op <b>Template versturen</b>. Zodra de klant antwoordt, beginnen de 24 uur opnieuw.</p>
<p>U ziet chats van de nummers van uw vestiging en van uw afdelingen. Een teamleider met "Elke afdeling zien" ziet alle afdelingen.</p>`,
        },
      },
      {
        id: 'inbox-organise',
        title: { en: 'Assign, move, notes and close', nl: 'Toewijzen, verplaatsen, notities en afsluiten' },
        pages: ['inbox'],
        roles: WORKERS,
        body: {
          en: `<ul>
<li><b>Assigned to</b>: take a chat yourself or give it to a colleague, so customers are not answered twice.</li>
<li><b>Department</b>: move the chat to another department; it lands in their queue.</li>
<li><b>Internal notes</b>: write a note for your team and press <b>Save note</b>. The customer never sees notes.</li>
<li><b>Close</b> the chat when it is done. It opens again by itself when the customer writes, or press <b>Reopen</b>.</li>
</ul>
<p>On the right you see the customer's name, number, office and tags (labels set by a chatbot). Chats that a chatbot handed over show the bot's answers as a note.</p>
<p>If a customer sends <b>STOP</b> (or AFMELDEN), they get no more broadcasts. <b>START</b> (or AANMELDEN) turns them back on. You see a note in the chat when this happens.</p>`,
          nl: `<ul>
<li><b>Toegewezen aan</b>: neem een chat zelf of geef hem aan een collega, zodat klanten niet dubbel antwoord krijgen.</li>
<li><b>Afdeling</b>: verplaats de chat naar een andere afdeling; hij komt in hun wachtrij.</li>
<li><b>Interne notities</b>: schrijf een notitie voor uw team en druk op <b>Notitie opslaan</b>. De klant ziet notities nooit.</li>
<li><b>Afsluiten</b> als de chat klaar is. Hij gaat vanzelf weer open als de klant schrijft, of druk op <b>Heropenen</b>.</li>
</ul>
<p>Rechts ziet u naam, nummer, vestiging en labels van de klant (gezet door een chatbot). Chats die een chatbot heeft doorgegeven tonen de antwoorden van de bot als notitie.</p>
<p>Stuurt een klant <b>STOP</b> (of AFMELDEN), dan krijgt die geen bulkberichten meer. <b>START</b> (of AANMELDEN) zet dat weer aan. U ziet dan een notitie in de chat.</p>`,
        },
      },
      {
        id: 'saved-replies',
        title: { en: 'Saved replies', nl: 'Standaardantwoorden' },
        pages: ['replies', 'inbox'],
        roles: { lucelence: 'y', group: 'y', office: 'o', user: 's' },
        body: {
          en: `<p>Saved replies are answers your team uses often. Everyone can use them in the inbox by typing <b>/</b> and the shortcut. To create one, go to <b>Saved replies</b>, press <b>New saved reply</b>, choose a short <b>Shortcut</b> (for example <code>openingstijden</code>), the department or <b>Everyone</b>, type the text and press <b>Save</b>.</p>`,
          nl: `<p>Standaardantwoorden zijn antwoorden die uw team vaak gebruikt. Iedereen kan ze in de inbox gebruiken door <b>/</b> en de sneltoets te typen. Om er een te maken gaat u naar <b>Standaardantwoorden</b>, drukt u op <b>Nieuw standaardantwoord</b>, kiest u een korte <b>Sneltoets</b> (bijvoorbeeld <code>openingstijden</code>), de afdeling of <b>Iedereen</b>, typt u de tekst en drukt u op <b>Opslaan</b>.</p>`,
        },
      },
      {
        id: 'messages',
        title: { en: 'Message log and test messages', nl: 'Berichtenlog en testberichten' },
        pages: ['messages'],
        roles: WORKERS,
        body: {
          en: `<p><b>Messages</b> lists everything sent and received on your numbers, also messages from your own systems through the API. Filter on phone number or direction. Click a failed message to see <b>why it failed</b> in plain words, and whether you may send it by SMS instead.</p>
<p>To send one test message, press <b>New message</b>, enter the number in international format (for example 5978123456), choose <b>Template</b> or <b>Free text</b> and press <b>Send</b>. Free text only reaches people who messaged you in the last 24 hours.</p>`,
          nl: `<p><b>Berichten</b> toont alles wat op uw nummers verstuurd en ontvangen is, ook berichten uit uw eigen systemen via de API. Filter op telefoonnummer of richting. Klik op een mislukt bericht om in gewone woorden te zien <b>waarom het mislukte</b>, en of u het in plaats daarvan per sms mag sturen.</p>
<p>Om één testbericht te sturen drukt u op <b>New message</b>, vult u het nummer internationaal in (bijvoorbeeld 5978123456), kiest u <b>Template</b> of <b>Free text</b> en drukt u op <b>Send</b>. Vrije tekst komt alleen aan bij mensen die u de laatste 24 uur een bericht stuurden.</p>`,
        },
      },
    ],
  },
  {
    id: 'templates',
    title: { en: 'Templates', nl: 'Sjablonen' },
    sections: [
      {
        id: 'templates-what',
        title: { en: 'What templates are', nl: 'Wat sjablonen zijn' },
        pages: ['templates'],
        roles: WORKERS,
        body: {
          en: `<p>A template is a message approved by Meta in advance. You need one to start a conversation or to write to a customer after the 24 hours have passed. Templates can hold values such as <code>{{1}}</code> for a name or amount, filled in when sending.</p>
<ul>
<li><b>Utility</b>: about something the customer already has, such as a policy, payment or appointment.</li>
<li><b>Authentication</b>: one-time codes.</li>
<li><b>Marketing</b>: offers and news. Only to people who gave consent.</li>
</ul>
<p><b>Templates</b> shows every template with its status at Meta and the office (country) it belongs to. Company users see their own office's templates.</p>`,
          nl: `<p>Een sjabloon is een bericht dat Meta vooraf heeft goedgekeurd. U heeft er een nodig om een gesprek te beginnen of om een klant te schrijven na de 24 uur. Sjablonen kunnen waarden bevatten zoals <code>{{1}}</code> voor een naam of bedrag, die bij het versturen worden ingevuld.</p>
<ul>
<li><b>Utility (service)</b>: over iets wat de klant al heeft, zoals een polis, betaling of afspraak.</li>
<li><b>Authentication</b>: eenmalige codes.</li>
<li><b>Marketing</b>: aanbiedingen en nieuws. Alleen naar mensen die toestemming gaven.</li>
</ul>
<p><b>Sjablonen</b> toont elk sjabloon met de status bij Meta en de vestiging (het land) waar het bij hoort. Gebruikers zien de sjablonen van hun eigen vestiging.</p>`,
        },
      },
      {
        id: 'templates-create',
        title: { en: 'Create a template', nl: 'Een sjabloon maken' },
        pages: ['templates'],
        roles: ADMINS,
        body: {
          en: `<ol>
<li>On <b>Templates</b>, press <b>New template</b>.</li>
<li>Fill in a <b>Name</b> (small letters, digits and _ only, for example <code>premie_herinnering</code>), the <b>Category</b>, the <b>Language</b> (for example nl or en) and the <b>Office</b> that may use it.</li>
<li>Write the <b>Message text</b>. Use <code>{{1}}</code>, <code>{{2}}</code> for values. Give an example for each value: Meta needs it for the review.</li>
<li>Press <b>Submit for review</b>. Meta usually decides within minutes to a day. The status changes to approved or rejected.</li>
</ol>
<p>Tip: keep it short, clear and clearly from your company. Meta rejects templates that look like marketing but are filed as utility.</p>`,
          nl: `<ol>
<li>Druk op <b>Sjablonen</b> op <b>New template</b>.</li>
<li>Vul een <b>Name</b> in (alleen kleine letters, cijfers en _, bijvoorbeeld <code>premie_herinnering</code>), de <b>Category</b>, de <b>Language</b> (bijvoorbeeld nl of en) en de <b>Vestiging</b> die het mag gebruiken.</li>
<li>Schrijf de <b>Message text</b>. Gebruik <code>{{1}}</code>, <code>{{2}}</code> voor waarden. Geef voor elke waarde een voorbeeld: Meta heeft dat nodig voor de beoordeling.</li>
<li>Druk op <b>Submit for review</b>. Meta beslist meestal binnen enkele minuten tot een dag. De status wordt goedgekeurd of afgekeurd.</li>
</ol>
<p>Tip: houd het kort, duidelijk en herkenbaar van uw bedrijf. Meta keurt sjablonen af die op marketing lijken maar als utility zijn ingediend.</p>`,
        },
      },
      {
        id: 'templates-off',
        title: { en: 'Switch a template off', nl: 'Een sjabloon uitzetten' },
        pages: ['templates'],
        roles: ADMINS,
        body: {
          en: `<p>Templates are <b>never deleted</b>, by anyone. When you no longer want a template used, press <b>Switch off</b>. It stays in the list as "Off in ChatShout" for future reference and can no longer be chosen. Press <b>Switch on</b> to use it again.</p>`,
          nl: `<p>Sjablonen worden <b>nooit verwijderd</b>, door niemand. Wilt u een sjabloon niet meer laten gebruiken, druk dan op <b>Uitzetten</b>. Het blijft in de lijst staan als "Uit in ChatShout" om later terug te kunnen zien en kan niet meer gekozen worden. Druk op <b>Aanzetten</b> om het weer te gebruiken.</p>`,
        },
      },
    ],
  },
  {
    id: 'broadcasts',
    title: { en: 'Broadcasts', nl: 'Bulkberichten' },
    sections: [
      {
        id: 'broadcast-file',
        title: { en: 'Prepare your list in Excel', nl: 'Uw lijst voorbereiden in Excel' },
        pages: ['broadcasts'],
        roles: WORKERS,
        body: {
          en: `<p>A broadcast sends one approved template to many people. Prepare an Excel (.xlsx) or CSV file:</p>
<ul>
<li>One row per person. The first row holds the column names; you choose the names.</li>
<li>A column with the WhatsApp number. Local numbers get your office's country code (597 for Suriname). Spaces, dashes and + are fine.</li>
<li>Optional: a name column, a column for each value in the template (<code>{{1}}</code>, <code>{{2}}</code>), and a consent column (ja/nee or yes/no) for marketing.</li>
</ul>
<p>On <b>New broadcast</b> you see an example table and can press <b>Download example file</b>. Duplicate numbers are sent once.</p>`,
          nl: `<p>Een bulkbericht stuurt één goedgekeurd sjabloon naar veel mensen. Maak een Excel- (.xlsx) of CSV-bestand:</p>
<ul>
<li>Eén rij per persoon. De eerste rij bevat de kolomnamen; die kiest u zelf.</li>
<li>Een kolom met het WhatsApp-nummer. Lokale nummers krijgen de landcode van uw vestiging (597 voor Suriname). Spaties, streepjes en + mogen.</li>
<li>Eventueel: een kolom met de naam, een kolom voor elke waarde in het sjabloon (<code>{{1}}</code>, <code>{{2}}</code>) en een toestemmingskolom (ja/nee of yes/no) voor marketing.</li>
</ul>
<p>Bij <b>Nieuw bulkbericht</b> ziet u een voorbeeldtabel en kunt u op <b>Voorbeeldbestand downloaden</b> drukken. Dubbele nummers worden één keer verstuurd.</p>`,
        },
      },
      {
        id: 'broadcast-send',
        title: { en: 'Create and send a broadcast', nl: 'Een bulkbericht maken en versturen' },
        pages: ['broadcasts'],
        roles: WORKERS,
        body: {
          en: `<ol>
<li>On <b>Broadcasts</b>, press <b>New broadcast</b> and choose your file.</li>
<li>Give the broadcast a name, choose the template, and link the columns: which column holds the number, the name, the consent and each template value. Check the preview with the first row.</li>
<li>Choose <b>when</b>: as soon as it is approved, or at a set time. Set <b>quiet hours</b> so nobody gets a message at night.</li>
<li>Choose which department gets the replies.</li>
<li>Optional: a <b>follow-up</b> template after a number of hours to people who have not read or not replied, and an <b>SMS through SMSShout</b> when WhatsApp cannot deliver.</li>
<li>Press <b>Check the list</b>. You see how many people will receive it and who is skipped (opted out, no consent, duplicates, wrong numbers). Nothing is sent yet.</li>
<li>Press <b>Send for approval</b>, or <b>Keep as draft</b>.</li>
</ol>`,
          nl: `<ol>
<li>Druk op <b>Bulkberichten</b> op <b>Nieuw bulkbericht</b> en kies uw bestand.</li>
<li>Geef het bulkbericht een naam, kies het sjabloon en koppel de kolommen: welke kolom het nummer, de naam, de toestemming en elke sjabloonwaarde bevat. Controleer het voorbeeld met de eerste rij.</li>
<li>Kies <b>wanneer</b>: zodra het goedgekeurd is, of op een vast moment. Stel <b>stille uren</b> in zodat niemand 's nachts een bericht krijgt.</li>
<li>Kies welke afdeling de antwoorden krijgt.</li>
<li>Eventueel: een <b>herinnering</b> (vervolgbericht) na een aantal uur voor mensen die niet gelezen of niet geantwoord hebben, en een <b>sms via SMSShout</b> als WhatsApp niet kan afleveren.</li>
<li>Druk op <b>Lijst controleren</b>. U ziet hoeveel mensen het krijgen en wie wordt overgeslagen (afgemeld, geen toestemming, dubbel, foute nummers). Er wordt nog niets verstuurd.</li>
<li>Druk op <b>Ter goedkeuring aanbieden</b>, of <b>Als concept bewaren</b>.</li>
</ol>`,
        },
      },
      {
        id: 'broadcast-approve',
        title: { en: 'Approve, follow and stop broadcasts', nl: 'Bulkberichten goedkeuren, volgen en stoppen' },
        pages: ['broadcasts'],
        roles: { lucelence: 'y', group: 'y', office: 'o', user: 's' },
        body: {
          en: `<p>A broadcast is only sent after someone with the right to approve agrees: a company admin, or a user with "Approve broadcasts". Waiting broadcasts are shown at the top of <b>Broadcasts</b>.</p>
<ul>
<li>Open it, check the template and the numbers, and press <b>Approve and send</b>. Or press <b>Reject</b> and say why.</li>
<li>While sending you can <b>Pause</b>, <b>Resume</b> or <b>Cancel</b>.</li>
<li>Per broadcast you see delivered, read, replied and failed per person. Press <b>Download report (Excel)</b> for the full list.</li>
</ul>`,
          nl: `<p>Een bulkbericht wordt pas verstuurd als iemand met goedkeuringsrecht akkoord gaat: een bedrijfsbeheerder, of een gebruiker met "Bulkberichten goedkeuren". Wachtende bulkberichten staan bovenaan <b>Bulkberichten</b>.</p>
<ul>
<li>Open het, controleer sjabloon en nummers en druk op <b>Goedkeuren en versturen</b>. Of druk op <b>Afkeuren</b> en geef de reden.</li>
<li>Tijdens het versturen kunt u <b>Pauzeren</b>, <b>Hervatten</b> of <b>Annuleren</b>.</li>
<li>Per bulkbericht ziet u per persoon afgeleverd, gelezen, beantwoord en mislukt. Druk op <b>Rapport downloaden (Excel)</b> voor de volledige lijst.</li>
</ul>`,
        },
      },
    ],
  },
  {
    id: 'chatbots',
    title: { en: 'Chatbots', nl: 'Chatbots' },
    sections: [
      {
        id: 'chatbots-what',
        title: { en: 'What a chatbot can do', nl: 'Wat een chatbot kan' },
        pages: ['chatbots'],
        roles: { lucelence: 'y', group: 'y', office: 'o', user: 's' },
        body: {
          en: `<p>A chatbot answers common questions day and night, collects details (such as a policy number) and hands the customer to the right department. It starts when a customer opens a chat, or when they send a keyword such as MENU or CLAIM.</p>
<p>How many chatbots you may switch on depends on your plan: Business includes 3, Enterprise unlimited (per office), Starter with the chatbot add-on. On Enterprise each chatbot belongs to one office (country).</p>
<p>The bot stops as soon as a colleague answers in the inbox or takes the chat. Every bot should keep a "talk to a person" route.</p>`,
          nl: `<p>Een chatbot beantwoordt veelgestelde vragen dag en nacht, verzamelt gegevens (zoals een polisnummer) en geeft de klant door aan de juiste afdeling. Hij start als een klant een chat begint, of een trefwoord stuurt zoals MENU of SCHADE.</p>
<p>Hoeveel chatbots u mag aanzetten hangt af van uw abonnement: Business heeft er 3, Enterprise onbeperkt (per vestiging), Starter met de chatbot add-on. Bij Enterprise hoort elke chatbot bij één vestiging (land).</p>
<p>De bot stopt zodra een collega in de inbox antwoordt of de chat overneemt. Elke bot moet een route "praat met een medewerker" houden.</p>`,
        },
      },
      {
        id: 'chatbots-build',
        title: { en: 'Build a chatbot', nl: 'Een chatbot bouwen' },
        pages: ['chatbots'],
        roles: { lucelence: 'y', group: 'y', office: 'o', user: 's' },
        body: {
          en: `<ol>
<li>On <b>Chatbots</b>, type a name and press <b>New chatbot</b>. The builder opens.</li>
<li>Under <b>Chatbot settings</b>, choose the office, the WhatsApp number, the language of the bot and when it starts (a new chat, or keywords separated by commas).</li>
<li>Drag <b>blocks</b> from the left onto the canvas, or click one to add it. Click a block to change its text.</li>
<li>Connect the blocks: drag from the dot on the right of an exit (for example a button) to the next block.</li>
<li>Choose the start block.</li>
</ol>
<p>The blocks:</p>
<ul>
<li><b>Message</b>, <b>Buttons</b> (up to 3) and <b>List</b> (up to 10 options) to talk and offer choices.</li>
<li><b>Question</b> saves an answer, such as <code>policy_no</code>; use it later as <code>{{policy_no}}</code>. <b>Form</b> sends a WhatsApp Flow made in WhatsApp Manager.</li>
<li><b>Condition</b> checks an answer; <b>Office hours</b> routes by time (for example 07:30-16:00 mon-fri).</li>
<li><b>Connect to your system</b> looks up data through your IT's API.</li>
<li><b>AI agent</b> answers from your own knowledge text (paid add-on).</li>
<li><b>Label contact</b> adds a tag; <b>Hand over to a person</b> sends the chat to a department inbox with the answers as a note; <b>End</b> closes the bot.</li>
</ul>`,
          nl: `<ol>
<li>Typ op <b>Chatbots</b> een naam en druk op <b>Nieuwe chatbot</b>. De bouwer opent.</li>
<li>Kies onder <b>Chatbotinstellingen</b> de vestiging, het WhatsApp-nummer, de taal van de bot en wanneer hij start (een nieuwe chat, of trefwoorden gescheiden door komma's).</li>
<li>Sleep <b>blokken</b> van links naar het canvas, of klik erop om ze toe te voegen. Klik op een blok om de tekst aan te passen.</li>
<li>Verbind de blokken: sleep vanaf het bolletje rechts van een uitgang (bijvoorbeeld een knop) naar het volgende blok.</li>
<li>Kies het startblok.</li>
</ol>
<p>De blokken:</p>
<ul>
<li><b>Bericht</b>, <b>Knoppen</b> (tot 3) en <b>Lijst</b> (tot 10 opties) om te praten en keuzes te bieden.</li>
<li><b>Vraag</b> bewaart een antwoord, zoals <code>policy_no</code>; gebruik het later als <code>{{policy_no}}</code>. <b>Formulier</b> stuurt een WhatsApp Flow die in WhatsApp Manager is gemaakt.</li>
<li><b>Voorwaarde</b> controleert een antwoord; <b>Openingstijden</b> stuurt door op tijd (bijvoorbeeld 07:30-16:00 ma-vr).</li>
<li><b>Koppel aan uw systeem</b> zoekt gegevens op via de API van uw IT.</li>
<li><b>AI-assistent</b> antwoordt uit uw eigen kennistekst (betaalde add-on).</li>
<li><b>Contact labelen</b> voegt een label toe; <b>Doorgeven aan een medewerker</b> stuurt de chat naar een afdelingsinbox met de antwoorden als notitie; <b>Einde</b> sluit de bot af.</li>
</ul>`,
        },
      },
      {
        id: 'chatbots-test',
        title: { en: 'Test and switch on', nl: 'Testen en aanzetten' },
        pages: ['chatbots'],
        roles: { lucelence: 'y', group: 'y', office: 'o', user: 's' },
        body: {
          en: `<ol>
<li><b>Check before switching on</b> shows blocks that cannot be reached or exits that go nowhere. Fix them until it says every block is connected.</li>
<li>Open <b>Test chat</b> and talk to your bot as a customer would. Nothing is sent to WhatsApp.</li>
<li>Press <b>Save and switch on</b>. <b>Switch off</b> stops it at once.</li>
</ol>
<p>The list on <b>Chatbots</b> shows per bot how many chats it had in 30 days, how many it solved and how many it handed over.</p>`,
          nl: `<ol>
<li><b>Controleer voor u aanzet</b> toont blokken die niet bereikt worden of uitgangen die nergens heen gaan. Los ze op tot er staat dat elk blok verbonden is.</li>
<li>Open <b>Testchat</b> en praat met uw bot zoals een klant dat zou doen. Er gaat niets naar WhatsApp.</li>
<li>Druk op <b>Opslaan en aanzetten</b>. <b>Uitzetten</b> stopt hem direct.</li>
</ol>
<p>De lijst op <b>Chatbots</b> toont per bot hoeveel chats hij in 30 dagen had, hoeveel hij zelf oploste en hoeveel hij doorgaf.</p>`,
        },
      },
      {
        id: 'chatbots-ai',
        title: { en: 'The AI agent add-on', nl: 'De add-on AI-assistent' },
        pages: ['chatbots'],
        roles: { lucelence: 'y', group: 'y', office: 'o', user: 's' },
        body: {
          en: `<p>With the AI agent add-on, an <b>AI agent</b> block answers customer questions in its own words, based on instructions and knowledge you write (for example your products and opening hours). After a set number of turns, or when it cannot help, it hands over to a department. Lucelence switches the add-on on per company.</p>
<ul>
<li><b>Cost</b>: a monthly add-on fee with a number of AI replies included, then a price per extra AI reply. When the AI hands a chat to a colleague, that is never billed. <b>Billing</b> shows how many AI replies you used this month.</li>
<li><b>Your own Claude account</b> (optional): your company can connect its own Anthropic key under <b>API &amp; webhooks</b>. Anthropic then bills you directly, and ChatShout charges a lower add-on fee plus a small fee per AI reply. See "Use your own Claude key".</li>
<li><b>Monthly limit</b>: if your company has an AI limit and reaches it, AI steps hand the chat to the inbox for the rest of the month.</li>
</ul>
<p>Meta allows chatbots for your own business tasks only, not general AI chat. Keep the AI agent on your own subjects. Without the add-on, or when your own key stops working, AI steps hand the customer straight to a colleague.</p>`,
          nl: `<p>Met de add-on AI-assistent beantwoordt een <b>AI-assistent</b>-blok vragen van klanten in eigen woorden, op basis van instructies en kennis die u schrijft (bijvoorbeeld uw producten en openingstijden). Na een ingesteld aantal beurten, of als het niet kan helpen, geeft het door aan een afdeling. Lucelence zet de add-on per bedrijf aan.</p>
<ul>
<li><b>Kosten</b>: een vast bedrag per maand met een aantal AI-antwoorden inbegrepen, daarna een prijs per extra AI-antwoord. Als de AI een chat aan een collega doorgeeft, wordt dat nooit gefactureerd. <b>Facturatie</b> toont hoeveel AI-antwoorden u deze maand gebruikte.</li>
<li><b>Uw eigen Claude-account</b> (optioneel): uw bedrijf kan onder <b>API &amp; webhooks</b> een eigen Anthropic-sleutel koppelen. Anthropic factureert u dan rechtstreeks, en ChatShout rekent een lager add-on bedrag plus een klein bedrag per AI-antwoord. Zie "Uw eigen Claude-sleutel gebruiken".</li>
<li><b>Maandlimiet</b>: heeft uw bedrijf een AI-limiet en is die bereikt, dan geven AI-stappen de chat de rest van de maand door aan de inbox.</li>
</ul>
<p>Meta staat chatbots alleen toe voor uw eigen bedrijfstaken, niet voor algemene AI-chat. Houd de AI-assistent bij uw eigen onderwerpen. Zonder add-on, of als uw eigen sleutel niet meer werkt, geven AI-stappen de klant direct door aan een collega.</p>`,
        },
      },
    ],
  },
  {
    id: 'reports',
    title: { en: 'Reports', nl: 'Rapporten' },
    sections: [
      {
        id: 'reports',
        title: { en: 'Reports and downloads', nl: 'Rapporten en downloads' },
        pages: ['reports'],
        roles: WORKERS,
        body: {
          en: `<p><b>Reports</b> shows what was sent, delivered, read and failed, messages per day, where sent messages came from (inbox, broadcasts, chatbots, API), how fast each department answers, and how your chatbots perform.</p>
<ul>
<li>Choose the <b>period</b>. A group admin can also filter on <b>office</b>.</li>
<li>Download each table as Excel/CSV.</li>
<li><b>Failed numbers (for SMS)</b> gives one row per number that WhatsApp could not reach, with the reason and the message text, ready to send by SMS through SMSShout. Customers who opted out are left out.</li>
</ul>`,
          nl: `<p><b>Rapporten</b> toont wat er verstuurd, afgeleverd, gelezen en mislukt is, berichten per dag, waar verstuurde berichten vandaan kwamen (inbox, bulkberichten, chatbots, API), hoe snel elke afdeling antwoordt en hoe uw chatbots presteren.</p>
<ul>
<li>Kies de <b>periode</b>. Een groepsbeheerder kan ook filteren op <b>vestiging</b>.</li>
<li>Download elke tabel als Excel/CSV.</li>
<li><b>Mislukte nummers (voor sms)</b> geeft één rij per nummer dat WhatsApp niet kon bereiken, met de reden en de berichttekst, klaar om per sms via SMSShout te versturen. Klanten die zich afmeldden staan er niet in.</li>
</ul>`,
        },
      },
    ],
  },
  {
    id: 'api',
    title: { en: 'API and webhooks', nl: 'API en webhooks' },
    sections: [
      {
        id: 'api-keys',
        title: { en: 'API keys', nl: 'API-sleutels' },
        pages: ['developers'],
        roles: { lucelence: 'y', group: 'y', it: 'y' },
        body: {
          en: `<p>On <b>API &amp; webhooks</b>, type a key name (for example "Core banking") and press <b>Create key</b>. Copy the key at once: it is shown only once and stored only as a fingerprint. Use one key per system. Press <b>Revoke</b> when a key is no longer used or may have leaked; systems using it stop working at once.</p>`,
          nl: `<p>Typ op <b>API &amp; webhooks</b> een naam voor de sleutel (bijvoorbeeld "Core banking") en druk op <b>Create key</b>. Kopieer de sleutel direct: hij wordt maar één keer getoond en alleen als vingerafdruk bewaard. Gebruik één sleutel per systeem. Druk op <b>Revoke</b> als een sleutel niet meer gebruikt wordt of uitgelekt kan zijn; systemen die hem gebruiken stoppen direct.</p>`,
        },
      },
      {
        id: 'api-send',
        title: { en: 'Send messages from your system', nl: 'Berichten versturen vanuit uw systeem' },
        pages: ['developers'],
        roles: { lucelence: 'y', group: 'y', it: 'y' },
        body: {
          en: `<p>Send a <code>POST</code> to <code>/v1/messages</code> on your ChatShout address with the header <code>Authorization: Bearer &lt;your API key&gt;</code>. The body follows Meta's own message format, for example a template:</p>
<pre>{"to":"5978123456","type":"template",
 "template":{"name":"payment_received","language":{"code":"nl"},
   "components":[{"type":"body","parameters":[{"type":"text","text":"SRD 250"}]}]},
 "client_reference":"tx-1"}</pre>
<p>Text messages (<code>"type":"text"</code>) only reach customers who wrote in the last 24 hours. The answer holds a message id; follow its status with <code>GET /v1/messages/&lt;id&gt;</code> or through your webhook. A full example is on the page.</p>`,
          nl: `<p>Stuur een <code>POST</code> naar <code>/v1/messages</code> op uw ChatShout-adres met de header <code>Authorization: Bearer &lt;uw API-sleutel&gt;</code>. De inhoud volgt het berichtformaat van Meta, bijvoorbeeld een sjabloon:</p>
<pre>{"to":"5978123456","type":"template",
 "template":{"name":"payment_received","language":{"code":"nl"},
   "components":[{"type":"body","parameters":[{"type":"text","text":"SRD 250"}]}]},
 "client_reference":"tx-1"}</pre>
<p>Tekstberichten (<code>"type":"text"</code>) komen alleen aan bij klanten die de laatste 24 uur schreven. Het antwoord bevat een bericht-id; volg de status met <code>GET /v1/messages/&lt;id&gt;</code> of via uw webhook. Een volledig voorbeeld staat op de pagina.</p>`,
        },
      },
      {
        id: 'api-webhook',
        title: { en: 'Receive events on your webhook', nl: 'Gebeurtenissen ontvangen op uw webhook' },
        pages: ['developers'],
        roles: { lucelence: 'y', group: 'y', it: 'y' },
        body: {
          en: `<p>Fill in your <b>Endpoint URL</b> (https), tick <b>Send events</b> and press <b>Save</b>. Copy the <b>signing secret</b> that appears. ChatShout then posts <code>message.received</code>, <code>message.status</code> and <code>message.failed</code> events to you, and retries for about two days if your system is down.</p>
<p>Check every call: the header <code>X-Gateway-Signature: t=&lt;unix time&gt;,v1=&lt;hex&gt;</code> where <code>v1 = HMAC-SHA256(secret, "&lt;t&gt;.&lt;raw body&gt;")</code>. Press <b>New signing secret</b> to replace it.</p>`,
          nl: `<p>Vul uw <b>Endpoint URL</b> (https) in, vink <b>Send events</b> aan en druk op <b>Save</b>. Kopieer het <b>signing secret</b> dat verschijnt. ChatShout stuurt u dan <code>message.received</code>-, <code>message.status</code>- en <code>message.failed</code>-gebeurtenissen, en probeert het ongeveer twee dagen opnieuw als uw systeem plat ligt.</p>
<p>Controleer elke oproep: de header <code>X-Gateway-Signature: t=&lt;unix-tijd&gt;,v1=&lt;hex&gt;</code> waarbij <code>v1 = HMAC-SHA256(secret, "&lt;t&gt;.&lt;ruwe body&gt;")</code>. Druk op <b>New signing secret</b> om het te vervangen.</p>`,
        },
      },
      {
        id: 'own-ai-key',
        title: { en: 'Use your own Claude key for the AI agent', nl: 'Uw eigen Claude-sleutel gebruiken voor de AI-assistent' },
        pages: ['developers'],
        roles: { lucelence: 'y', group: 'y', it: 'y' },
        body: {
          en: `<p>The AI agent in your chatbots uses Claude, by Anthropic. Normally it runs on Lucelence's account, as part of the AI add-on. If your company prefers its own Anthropic account:</p>
<ol>
<li>Create an API key at console.anthropic.com under API keys. It starts with <code>sk-ant-</code>.</li>
<li>On <b>API &amp; webhooks</b>, under <b>Your own AI (Claude)</b>, paste it in <b>Anthropic API key</b> and press <b>Check and save</b>. ChatShout checks the key first and stores it encrypted. Afterwards only the last 4 characters are shown.</li>
</ol>
<p>Anthropic then bills you directly for the AI use, and your ChatShout invoice shows the add-on fee for your own AI plus a fee per AI reply. If Anthropic refuses the key later (for example no credit), you see a warning and AI steps hand chats to your colleagues until you save a working key with <b>Replace the key</b>. <b>Remove key</b> switches back to Lucelence's AI at the normal add-on prices.</p>`,
          nl: `<p>De AI-assistent in uw chatbots gebruikt Claude, van Anthropic. Normaal werkt die op het account van Lucelence, als onderdeel van de AI add-on. Wil uw bedrijf liever een eigen Anthropic-account:</p>
<ol>
<li>Maak een API-sleutel aan op console.anthropic.com onder API keys. Die begint met <code>sk-ant-</code>.</li>
<li>Plak hem op <b>API &amp; webhooks</b>, onder <b>Uw eigen AI (Claude)</b>, in <b>Anthropic API-sleutel</b> en druk op <b>Controleren en opslaan</b>. ChatShout controleert de sleutel eerst en bewaart hem versleuteld. Daarna worden alleen de laatste 4 tekens getoond.</li>
</ol>
<p>Anthropic factureert u dan rechtstreeks voor het AI-gebruik, en op uw ChatShout-factuur staan het add-on bedrag voor uw eigen AI plus een bedrag per AI-antwoord. Weigert Anthropic de sleutel later (bijvoorbeeld geen tegoed), dan ziet u een waarschuwing en geven AI-stappen chats door aan uw collega's tot u met <b>Sleutel vervangen</b> een werkende sleutel opslaat. <b>Sleutel verwijderen</b> schakelt terug naar de AI van Lucelence tegen de normale add-on prijzen.</p>`,
        },
      },
    ],
  },
  {
    id: 'billing',
    title: { en: 'Billing', nl: 'Facturatie' },
    sections: [
      {
        id: 'billing',
        title: { en: 'Your plan, usage and invoices', nl: 'Uw abonnement, verbruik en facturen' },
        pages: ['billing'],
        roles: { lucelence: 'y', group: 'y', office: 'o' },
        body: {
          en: `<p><b>Billing</b> shows your plan, the messages included each month, how many you sent so far, and an estimate of this month's invoice. Below are your invoices; open one and press <b>Print or save as PDF</b>.</p>
<p>Your invoice holds the monthly fee, messages above the included amount, extra offices or numbers, add-ons (such as the AI agent, with the AI replies you used) and, if Lucelence pays Meta for you, Meta's charges. Under <b>Invoice details</b> you set who the invoice goes to and the address on it.</p>
<p>An office admin sees billing only when the office has its own invoice; otherwise the group admin sees the bill. To change plan, contact your Lucelence account manager.</p>`,
          nl: `<p><b>Facturatie</b> toont uw abonnement, de berichten die elke maand zijn inbegrepen, hoeveel u er tot nu toe verstuurde, en een schatting van de factuur van deze maand. Daaronder staan uw facturen; open er een en druk op <b>Afdrukken of opslaan als pdf</b>.</p>
<p>Uw factuur bevat het maandbedrag, berichten boven het inbegrepen aantal, extra vestigingen of nummers, add-ons (zoals de AI-assistent, met de AI-antwoorden die u gebruikte) en, als Lucelence Meta voor u betaalt, de kosten van Meta. Onder <b>Factuurgegevens</b> stelt u in naar wie de factuur gaat en welk adres erop staat.</p>
<p>Een vestigingsbeheerder ziet facturatie alleen als de vestiging een eigen factuur heeft; anders ziet de groepsbeheerder de rekening. Voor een ander abonnement neemt u contact op met uw accountmanager bij Lucelence.</p>`,
        },
      },
      {
        id: 'bundles',
        title: { en: 'Prepaid: request a message bundle', nl: 'Vooruitbetalen: een berichtenbundel aanvragen' },
        pages: ['billing'],
        roles: { group: 'y' },
        body: {
          en: `<p>If your company pays in advance, <b>Billing</b> shows the prepaid messages left. Each month your plan's included messages are used first, then your bundle. When it runs low, pick a bundle and press <b>Request bundle</b>. Lucelence sends the invoice and adds the messages once it is paid. When the bundle is used up, sending stops.</p>`,
          nl: `<p>Betaalt uw bedrijf vooraf, dan toont <b>Facturatie</b> de resterende prepaid berichten. Elke maand worden eerst de inbegrepen berichten van uw abonnement gebruikt, daarna uw bundel. Raakt die op, kies dan een bundel en druk op <b>Bundel aanvragen</b>. Lucelence stuurt de factuur en schrijft de berichten bij zodra die betaald is. Is de bundel op, dan stopt het versturen.</p>`,
        },
      },
    ],
  },
  {
    id: 'faq',
    title: { en: 'Questions and support', nl: 'Vragen en ondersteuning' },
    sections: [
      {
        id: 'faq',
        title: { en: 'Common questions', nl: 'Veelgestelde vragen' },
        roles: ALL,
        body: {
          en: `<dl>
<dt>Why can I not type a free reply?</dt><dd>The customer last wrote more than 24 hours ago. Send an approved template; when they answer you can type freely again.</dd>
<dt>A message failed. What now?</dt><dd>Open it on <b>Messages</b> to see the reason. Often the number has no WhatsApp. Use <b>Failed numbers (for SMS)</b> on <b>Reports</b> to reach those people by SMS.</dd>
<dt>Why was someone skipped in a broadcast?</dt><dd>They sent STOP, gave no consent for a marketing template, appear twice, or the number is not valid.</dd>
<dt>Can I delete a template?</dt><dd>No. Templates are only switched off, so you can always see what was sent.</dd>
<dt>Can we keep using WhatsApp on the phone?</dt><dd>Yes, if the number is marked as also used in the WhatsApp Business app on <b>Offices</b>. Messages from the phone appear in the inbox.</dd>
<dt>Why did the chatbot hand a customer over instead of the AI answering?</dt><dd>The AI add-on is off, your monthly AI limit is reached, or your own Claude key no longer works. Your company admin sees which on <b>Chatbots</b> and <b>Billing</b>.</dd>
<dt>I do not see a page a colleague has.</dt><dd>Your user type or permissions differ. Ask your company admin.</dd>
</dl>`,
          nl: `<dl>
<dt>Waarom kan ik geen vrij antwoord typen?</dt><dd>De klant schreef meer dan 24 uur geleden. Stuur een goedgekeurd sjabloon; zodra die antwoordt kunt u weer vrij typen.</dd>
<dt>Een bericht is mislukt. Wat nu?</dt><dd>Open het op <b>Berichten</b> om de reden te zien. Vaak heeft het nummer geen WhatsApp. Gebruik <b>Mislukte nummers (voor sms)</b> op <b>Rapporten</b> om die mensen per sms te bereiken.</dd>
<dt>Waarom is iemand overgeslagen bij een bulkbericht?</dt><dd>Die stuurde STOP, gaf geen toestemming voor een marketingsjabloon, staat er dubbel in, of het nummer is ongeldig.</dd>
<dt>Kan ik een sjabloon verwijderen?</dt><dd>Nee. Sjablonen worden alleen uitgezet, zodat u altijd kunt zien wat er verstuurd is.</dd>
<dt>Kunnen we WhatsApp op de telefoon blijven gebruiken?</dt><dd>Ja, als het nummer op <b>Vestigingen</b> gemarkeerd is als ook gebruikt in de WhatsApp Business-app. Berichten vanaf de telefoon verschijnen in de inbox.</dd>
<dt>Waarom gaf de chatbot een klant door in plaats van dat de AI antwoordde?</dt><dd>De AI add-on staat uit, uw AI-limiet voor de maand is bereikt, of uw eigen Claude-sleutel werkt niet meer. Uw bedrijfsbeheerder ziet welke op <b>Chatbots</b> en <b>Facturatie</b>.</dd>
<dt>Ik zie een pagina niet die een collega wel heeft.</dt><dd>Uw soort gebruiker of rechten verschillen. Vraag het uw bedrijfsbeheerder.</dd>
</dl>`,
        },
      },
      {
        id: 'support',
        title: { en: 'Getting help', nl: 'Hulp krijgen' },
        roles: ALL,
        body: {
          en: `<p>Company users first ask their company admin. Company admins contact their Lucelence account manager in Paramaribo. Lucelence can open your dashboard to look along with you; you will see that in your audit trail.</p>`,
          nl: `<p>Gebruikers vragen het eerst aan hun bedrijfsbeheerder. Bedrijfsbeheerders nemen contact op met hun accountmanager bij Lucelence in Paramaribo. Lucelence kan uw dashboard openen om mee te kijken; dat ziet u terug in uw audittrail.</p>`,
        },
      },
    ],
  },
];

/** The approved "who can do what" sheet (09-12-2026), shown at the end of the manual. Marks: y, o, s, n. */
export const MATRIX: { group?: Text; feature?: Text; marks?: [string, string, string, string, string] }[] = [
  { group: { en: 'Lucelence: clients and money', nl: 'Lucelence: klanten en geld' } },
  { feature: { en: 'Clients, plans, invoices, bundle approvals', nl: 'Klanten, abonnementen, facturen, bundels goedkeuren' }, marks: ['y', 'n', 'n', 'n', 'n'] },
  { feature: { en: "Open a company's dashboard", nl: 'Dashboard van een bedrijf openen' }, marks: ['y', 'n', 'n', 'n', 'n'] },
  { group: { en: 'Numbers, offices and team', nl: 'Nummers, vestigingen en team' } },
  { feature: { en: 'Connect a WhatsApp number', nl: 'WhatsApp-nummer koppelen' }, marks: ['y', 'y', 'o', 'n', 'n'] },
  { feature: { en: 'Payment card in Meta Billing', nl: 'Betaalkaart in Meta Billing' }, marks: ['n', 'y', 'n', 'n', 'n'] },
  { feature: { en: 'Create or remove a country office (Enterprise)', nl: 'Vestiging maken of verwijderen (Enterprise)' }, marks: ['y', 'y', 'n', 'n', 'n'] },
  { feature: { en: 'Departments, users and permissions', nl: 'Afdelingen, gebruikers en rechten' }, marks: ['y', 'y', 'o', 'n', 'n'] },
  { feature: { en: 'Audit trail', nl: 'Audittrail' }, marks: ['y', 'y', 'o', 'n', 'n'] },
  { group: { en: 'Daily work', nl: 'Dagelijks werk' } },
  { feature: { en: 'Overview, inbox, messages, reports', nl: 'Overzicht, inbox, berichten, rapporten' }, marks: ['y', 'y', 'o', 'o', 'n'] },
  { feature: { en: 'See chats of all departments', nl: 'Chats van alle afdelingen zien' }, marks: ['y', 'y', 'o', 's', 'n'] },
  { feature: { en: 'Saved replies: create and remove', nl: 'Standaardantwoorden maken en verwijderen' }, marks: ['y', 'y', 'o', 's', 'n'] },
  { feature: { en: 'Broadcasts: create and send for approval', nl: 'Bulkberichten maken en ter goedkeuring aanbieden' }, marks: ['y', 'y', 'o', 'o', 'n'] },
  { feature: { en: 'Approve or reject broadcasts', nl: 'Bulkberichten goedkeuren of afkeuren' }, marks: ['y', 'y', 'o', 's', 'n'] },
  { feature: { en: 'Build chatbots (and AI agent step)', nl: 'Chatbots bouwen (en AI-agent-stap)' }, marks: ['y', 'y', 'o', 's', 'n'] },
  { group: { en: 'Templates, API and billing', nl: 'Sjablonen, API en facturatie' } },
  { feature: { en: 'See templates', nl: 'Sjablonen bekijken' }, marks: ['y', 'y', 'o', 'o', 'n'] },
  { feature: { en: 'Create and switch off templates', nl: 'Sjablonen maken en uitzetten' }, marks: ['y', 'y', 'o', 'n', 'n'] },
  { feature: { en: 'Delete templates', nl: 'Sjablonen verwijderen' }, marks: ['n', 'n', 'n', 'n', 'n'] },
  { feature: { en: 'API keys and webhooks', nl: 'API-sleutels en webhooks' }, marks: ['y', 'y', 'n', 'n', 'y'] },
  { feature: { en: 'Own Claude key for the AI agent', nl: 'Eigen Claude-sleutel voor de AI-assistent' }, marks: ['y', 'y', 'n', 'n', 'y'] },
  { feature: { en: 'Billing: plan, usage, invoices', nl: 'Facturatie: abonnement, verbruik, facturen' }, marks: ['y', 'y', 'o', 'n', 'n'] },
  { feature: { en: 'Request a prepaid bundle', nl: 'Prepaid bundel aanvragen' }, marks: ['n', 'y', 'n', 'n', 'n'] },
  { feature: { en: 'Own account: password and language', nl: 'Eigen account: wachtwoord en taal' }, marks: ['y', 'y', 'y', 'y', 'y'] },
];

export const MARK_LABEL: Record<string, Text> = { ...ACCESS_LABEL, n: { en: 'No', nl: 'Nee' } };

/** Sections a reader of this type sees. */
export function sectionsFor(aud: Audience[] | 'all'): Chapter[] {
  return MANUAL.map((c) => ({ ...c, sections: c.sections.filter((s) => aud === 'all' || aud.some((a) => s.roles[a])) })).filter((c) => c.sections.length);
}

/** The first section a reader can see that explains a dashboard page. */
export function sectionForPage(page: string, aud: Audience[]): Section | undefined {
  for (const c of sectionsFor(aud)) for (const s of c.sections) if (s.pages?.includes(page)) return s;
  return undefined;
}

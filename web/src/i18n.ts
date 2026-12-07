/**
 * Dashboard language. English text is the key; Dutch comes from the table below.
 * Text without a Dutch entry shows in English.
 */
export type Locale = 'en' | 'nl';
let current: Locale = (localStorage.getItem('chatshout.locale') as Locale) || 'en';

export function setLocale(l: Locale) {
  current = l;
  localStorage.setItem('chatshout.locale', l);
  document.documentElement.lang = l;
}
export const getLocale = () => current;

/** Translates, then fills {name} placeholders. */
export function t(text: string, vars?: Record<string, string | number>): string {
  let out = current === 'nl' ? (NL[text] ?? EN[text] ?? text) : (EN[text] ?? text);
  if (vars) for (const [k, v] of Object.entries(vars)) out = out.split(`{${k}}`).join(String(v));
  return out;
}

/** English labels for keys that are not plain English (permission names). */
const EN: Record<string, string> = {
  'inbox.reply': 'Reply to customers',
  'inbox.all_departments': 'See every department in the inbox',
  'broadcasts.send': 'Send broadcasts',
  'broadcasts.approve': 'Approve broadcasts',
  'templates.manage': 'Manage templates',
  'chatbots.manage': 'Build chatbots',
  'contacts.manage': 'Manage contacts',
  'reports.view': 'View reports',
  'audit.view': 'View the audit trail',
  'team.manage': 'Manage users and departments',
  'offices.manage': 'Manage offices and numbers',
  'billing.view': 'View invoices',
  'api.manage': 'Manage API keys and webhooks',
};

/** Every permission, in display order (keys of the labels above). */
export const PERMISSION_LABELS = Object.fromEntries(Object.entries(EN).filter(([k]) => k.includes('.')));

const NL: Record<string, string> = {
  // Shell and sign-in
  'Sign in': 'Inloggen',
  'Signing in…': 'Bezig met inloggen…',
  Email: 'E-mail',
  Password: 'Wachtwoord',
  'Email or password is wrong.': 'E-mail of wachtwoord is onjuist.',
  'Use the email address your account manager set up.': 'Gebruik het e-mailadres dat uw accountmanager heeft ingesteld.',
  'WhatsApp messaging for your business.': 'WhatsApp-berichten voor uw bedrijf.',
  'Broadcasts, a shared support inbox, notifications from your own systems and chatbots, on the official WhatsApp Business Platform. From the team behind SMSShout.':
    'Broadcasts, een gedeelde inbox, meldingen vanuit uw eigen systemen en chatbots, op het officiële WhatsApp Business Platform. Van het team achter SMSShout.',
  'Official Meta Cloud API': 'Officiële Meta Cloud API',
  'Support from Paramaribo': 'Support vanuit Paramaribo',
  'Sign out': 'Uitloggen',
  Overview: 'Overzicht',
  Messages: 'Berichten',
  Templates: 'Sjablonen',
  'API & webhooks': 'API & webhooks',
  Team: 'Team',
  'Team & departments': 'Team & afdelingen',
  Offices: 'Vestigingen',
  'Audit trail': 'Audittrail',
  'Set up WhatsApp': 'WhatsApp instellen',
  Account: 'Account',
  Clients: 'Klanten',
  'All offices': 'Alle vestigingen',
  'This page does not exist.': 'Deze pagina bestaat niet.',
  Loading: 'Laden',
  'Loading…': 'Laden…',
  Language: 'Taal',
  // Roles and permissions
  Operator: 'Beheerder Lucelence',
  'Company admin': 'Bedrijfsbeheerder',
  'Company user': 'Gebruiker',
  Developer: 'Ontwikkelaar',
  'inbox.reply': 'Klanten beantwoorden',
  'inbox.all_departments': 'Alle afdelingen in de inbox zien',
  'broadcasts.send': 'Broadcasts versturen',
  'broadcasts.approve': 'Broadcasts goedkeuren',
  'templates.manage': 'Sjablonen beheren',
  'chatbots.manage': 'Chatbots bouwen',
  'contacts.manage': 'Contacten beheren',
  'reports.view': 'Rapporten bekijken',
  'audit.view': 'Audittrail bekijken',
  'team.manage': 'Gebruikers en afdelingen beheren',
  'offices.manage': 'Vestigingen en nummers beheren',
  'billing.view': 'Facturen bekijken',
  'api.manage': 'API-sleutels en webhooks beheren',
  // Team
  Departments: 'Afdelingen',
  Department: 'Afdeling',
  'New department': 'Nieuwe afdeling',
  'Each department has its own users, templates and inbox queue.': 'Elke afdeling heeft eigen gebruikers, sjablonen en inbox-wachtrij.',
  Users: 'Gebruikers',
  'Invite user': 'Gebruiker toevoegen',
  Name: 'Naam',
  Role: 'Rol',
  Office: 'Vestiging',
  'Last sign-in': 'Laatst ingelogd',
  Active: 'Actief',
  Add: 'Toevoegen',
  Save: 'Opslaan',
  Cancel: 'Annuleren',
  Edit: 'Wijzigen',
  Delete: 'Verwijderen',
  Enable: 'Inschakelen',
  Disable: 'Uitschakelen',
  'No one yet.': 'Nog niemand.',
  'Permissions': 'Rechten',
  'From the role': 'Volgens de rol',
  'Temporary password for {email}': 'Tijdelijk wachtwoord voor {email}',
  'Copy it now. It will not be shown again.': 'Kopieer het nu. Het wordt niet opnieuw getoond.',
  Copy: 'Kopiëren',
  Copied: 'Gekopieerd',
  Done: 'Klaar',
  'All departments': 'Alle afdelingen',
  'Every change is kept in the audit trail.': 'Elke wijziging wordt bewaard in de audittrail.',
  // Offices
  'Add office': 'Vestiging toevoegen',
  Country: 'Land',
  'Template languages': 'Talen voor sjablonen',
  'WhatsApp numbers': 'WhatsApp-nummers',
  'Sent this month': 'Verstuurd deze maand',
  'ChatShout invoice': 'ChatShout-factuur',
  'Group invoice': 'Groepsfactuur',
  'Own invoice': 'Eigen factuur',
  'No number yet': 'Nog geen nummer',
  'One company, one login, one Meta business portfolio. Each country office has its own WhatsApp number, departments, users and templates in its own language.':
    'Eén bedrijf, één login, één Meta-bedrijfsportfolio. Elke vestiging heeft een eigen WhatsApp-nummer, afdelingen, gebruikers en sjablonen in de eigen taal.',
  // Audit
  When: 'Wanneer',
  Who: 'Wie',
  What: 'Wat',
  Details: 'Details',
  'Load more': 'Meer laden',
  'Nothing recorded yet.': 'Nog niets vastgelegd.',
  // Setup
  'Company details': 'Bedrijfsgegevens',
  'Connect your WhatsApp Business number': 'Koppel uw WhatsApp Business-nummer',
  'Add a payment method at Meta': 'Voeg een betaalmethode toe bij Meta',
  'Add your team and first template': 'Voeg uw team en eerste sjabloon toe',
  'Open Meta Billing': 'Meta Billing openen',
  'Connect a number': 'Nummer koppelen',
  'Your next step': 'Uw volgende stap',
  // Account
  'Change password': 'Wachtwoord wijzigen',
  'Current password': 'Huidig wachtwoord',
  'New password': 'Nieuw wachtwoord',
  'At least 10 characters': 'Minstens 10 tekens',
  'Password changed. Other devices were signed out.': 'Wachtwoord gewijzigd. Andere apparaten zijn uitgelogd.',
  'Rename': 'Hernoemen',
  'New name for {name}': 'Nieuwe naam voor {name}',
  'You are working in {name} as Lucelence admin.': 'U werkt in {name} als Lucelence-beheerder.',
  'Back to all clients': 'Terug naar alle klanten',
  'Open company dashboard': 'Open dashboard van dit bedrijf',
  'Switch off': 'Uitzetten',
  'Switch on': 'Aanzetten',
  'Off in ChatShout': 'Uit in ChatShout',
  'Lucelence admin': 'Lucelence-beheerder',
};

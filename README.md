# ChatShout

ChatShout, by Lucelence N.V., is a multi-tenant WhatsApp gateway built on Meta's **official WhatsApp Cloud API**. Each client (bank, insurer or local business) connects its own WhatsApp number through Meta's Embedded Signup, then uses one REST API and one webhook to send and receive messages. Meta bills each client directly for WhatsApp messages; the gateway tracks usage for its own monthly fee and per-message fee.

## What works now

- **Tenants and API keys.** Operator routes create clients, set their fees, and issue scoped API keys (only a hash is stored).
- **WhatsApp onboarding.** Signed, expiring onboarding links open a hosted Embedded Signup page. The gateway exchanges the code for a business token (encrypted with AES-256-GCM), subscribes to the account's webhooks and registers the number.
- **Sending.** `POST /v1/messages` accepts Meta's own message format (text, template, media, interactive and more), queues it, and a worker sends it with retries for throttling and server errors.
- **Receiving.** One `/webhooks/meta` endpoint checks Meta's signature, routes each event to its tenant by phone number, stores it, ignores Meta's duplicate retries and forwards it to the tenant's own webhook, signed with HMAC and retried for about two days.
- **Templates.** List and create message templates for the tenant's account.
- **Usage.** Monthly counters for sent, delivered, inbound, failed and Meta-billable messages per category, plus the gateway fee for the month.
- **Audit log** of admin and configuration actions.

## Dashboard

The dashboard is served at `/app/`, in the Lucelence look, in English or Dutch (each user picks; the choice is saved). Three kinds of users sign in:

- **Lucelence admin (operator):** sees and does everything. Every client with this month's activity and expected fees; create clients, set fees, suspend, create onboarding links, add the client's first company admin. "Open company dashboard" works inside a company as its group admin (API: send `X-Tenant-Id` with an operator session); changes are audited under the operator's name.
- **Company admin:** sets up WhatsApp (connect a number with Meta's Embedded Signup, add a card in Meta Billing), manages **offices** (one per country, each with its own numbers, languages and invoice choice), **departments** per office, users, and templates (including switching a template off in ChatShout). A company admin without an office is a group admin; with an office, an office admin who only sees that office.
- **Company user:** works in their office and departments: messages, templates and (later) inbox and broadcasts.

Each role has default permissions, and a company admin can switch single permissions on or off per user (for example "approve broadcasts"). API access is such a permission ("Manage API keys and webhooks"): give it to the IT person instead of a separate role. Every change goes into the **audit trail**, which admins can read in the dashboard.

Create your own operator login once:

```bash
npm run create-operator -- you@example.com "Your Name"     # prints a password once
# with Docker: docker compose run --rm api node dist/create-operator.js you@example.com "Your Name"
```

**User manual.** The dashboard has a **Help** page with the user manual in English and Dutch, showing first the parts for the reader's user type; the Help link in the menu opens it at the part about the current page. The text lives in `web/src/manual.ts`. Build the same manual as one standalone HTML file with `npx tsx scripts/build-manual.mts out.html "dd-mm-yyyy-hh:mm"`. Update the manual in the same pull request as any change to what users see.

Set `BRAND_NAME` in `.env` to show your brand on the login page and sidebar. During development, `npm run dev:web` serves the dashboard with hot reload on :5173 and proxies the API on :3000.

Security: passwords are hashed with scrypt; sessions are httpOnly cookies (`Secure` in production), stored hashed and ended on password change, disabling or suspension; changes made with a session need an `X-Requested-With: gateway` header against cross-site requests; login is rate-limited.

## Stack

TypeScript on Node.js 22, Fastify, PostgreSQL, Redis with BullMQ, Docker. Dashboard: React with Vite, no UI framework. Chosen because one language covers the API, workers and the coming dashboard, the libraries are mature, and it runs on one small server at the start.

## Hosting

See [docs/deploy-a2-hosting.md](docs/deploy-a2-hosting.md) for running ChatShout on an A2 Hosting (hosting.com) VPS with Docker, HTTPS and nightly backups. Shared hosting cannot run it.

## Run locally

```bash
cp .env.example .env            # fill ADMIN_TOKEN and ENCRYPTION_KEY at least
docker compose up --build       # postgres, redis, migrations, api on :3000, worker
```

Without Docker: run Postgres and Redis yourself, then `npm install`, `npm run migrate`, `npm run dev` and `npm run dev:worker`.

Tests: `TEST_DATABASE_URL=postgres://gateway:gateway@localhost:5432/gateway_test npm test` (the integration test is skipped without it).

## Operator quick start

```bash
A="Authorization: Bearer $ADMIN_TOKEN"
# 1. Create a client with a $100 monthly fee and $0.01 per sent message
curl -H "$A" -H 'content-type: application/json' -d '{"name":"Demo Bank","monthly_fee_cents":10000,"per_message_fee_cents":1}' localhost:3000/admin/tenants
# 2. Issue an API key (shown once)
curl -H "$A" -H 'content-type: application/json' -d '{"name":"core banking"}' localhost:3000/admin/tenants/<id>/api-keys
# 3. Send the client an onboarding link to connect their WhatsApp number
curl -X POST -H "$A" localhost:3000/admin/tenants/<id>/onboarding-link
```

## Client API

All `/v1` routes take `Authorization: Bearer <api key>`.

| Method | Path | Purpose |
|---|---|---|
| POST | `/v1/messages` | Send a message, e.g. `{"to":"5978123456","type":"text","text":{"body":"Hello"},"client_reference":"tx-1"}` |
| GET | `/v1/messages`, `/v1/messages/:id` | Message log and status |
| GET, POST | `/v1/templates` | List or create message templates |
| GET, PUT | `/v1/webhook-endpoint` | Set where events go; returns the signing secret |
| GET | `/v1/usage?month=YYYY-MM` | Usage counters and gateway fees |

Forwarded events: `message.received`, `message.status`, `message.failed`, `account.<field>` (for example template approvals). Each has headers `X-Gateway-Event`, `X-Gateway-Delivery` and `X-Gateway-Signature: t=<unix>,v1=<hex>` where `v1 = HMAC_SHA256(secret, "<t>.<raw body>")`.

## Meta setup (once, for the platform)

1. Verify the company in Meta Business Manager.
2. Create a Meta app with the WhatsApp product, and an Embedded Signup configuration (its id goes in `META_ES_CONFIG_ID`).
3. Set the webhook URL to `https://<your domain>/webhooks/meta` with `META_WEBHOOK_VERIFY_TOKEN`, and subscribe to the `messages` field (plus template and account fields as wanted).
4. Submit App Review for `whatsapp_business_management` and `whatsapp_business_messaging` to become a Tech Provider.
5. Before going live, re-check the Embedded Signup page (`src/routes/onboarding.ts`) against Meta's current guide; Meta versions this flow.

## YCloud setup (alternative to Meta direct)

With YCloud as backend, ChatShout keeps its own dashboard, inbox, bots and invoices; YCloud only carries the
messages to Meta. Lucelence pays Meta's charges from its prepaid YCloud balance and passes them on in the
monthly invoice (`META_CHARGES_MARKUP_PCT` adds a margin). No Meta App Review is needed.

1. In the YCloud console, apply as **Tech Partner**. After approval, open Partner > Tech Partner > Partner Direct Link:
   display name `ChatShout`, the ChatShout logo, and redirect URL `https://<your domain>/onboarding/done`.
2. Developers > API Key: create a key and put it in `YCLOUD_API_KEY` (server only, never in chat or git).
3. Developers > Webhooks: URL `https://<your domain>/webhooks/ycloud`, subscribe to the `whatsapp.*` events
   (at least `whatsapp.inbound_message.received`, `whatsapp.message.updated`, `whatsapp.business_account.updated`,
   template and phone number events). Put the endpoint's signing secret in `YCLOUD_WEBHOOK_SECRET`.
4. Top up the YCloud balance. The operator Clients page shows it and warns below `YCLOUD_LOW_BALANCE_USD`.
5. Set `MESSAGING_PROVIDER=ycloud`, or choose the backend per company on the client's page.

How it works: the client's onboarding link redirects to a fresh YCloud signup link made for that company
(`partnerCustomerId` = company id). When signup finishes, YCloud sends `PARTNER_ADDED`; ChatShout links the
WhatsApp account and pulls in its numbers ("Sync numbers from YCloud" repeats that). Messages go out through
`sendDirectly` with ChatShout's message id as `externalId`; status updates carry Meta's price, stored per message.
Media must be sent as https links on this backend. Numbers already connected keep the backend they were connected with.

## Roadmap

- Password reset by email; send invoices by email
- Shared support inbox with agents and assignment
- Broadcast campaigns with opt-in records and opt-out handling
- Per-number send rate limits based on each number's Meta throughput, data-retention settings

## Shared inbox

Customer chats arrive at `/webhooks/meta` and become conversations (one per customer per number). New chats go to the number's default department. Users without "See every department" only see their departments' chats, unrouted chats and chats assigned to them. Free text is allowed within 24 hours of the customer's last message; after that only an approved template. Internal notes are never sent. Saved replies are inserted by typing `/` and the shortcut.

Coexistence: when a number is also used in the WhatsApp Business app, subscribe the Meta app to the `smb_message_echoes` webhook field. Messages typed on the phone then appear in the same conversation, marked "WhatsApp Business app".

API: `GET /v1/conversations`, `GET/PATCH /v1/conversations/:id`, `POST /v1/conversations/:id/messages|notes|read`, `GET/POST/DELETE /v1/saved-replies`, `GET/PATCH /v1/contacts`, `GET /v1/members`.

## Broadcasts

Upload an Excel (.xlsx) or CSV list in the dashboard, pick an approved template and link its `{{1}}`, `{{2}}` variables to columns. Numbers are cleaned up (local numbers get the office's country code), duplicates removed, and people who opted out are skipped. Marketing templates only go to people with consent (a yes/no column in the sheet, or START on WhatsApp). Customers who reply STOP / AFMELDEN are opted out of every later broadcast.

A company user's broadcast waits for someone with "Approve broadcasts"; an approver's own broadcast is approved when submitted. The worker sends approved broadcasts in batches every 30 seconds, never during the office's quiet hours (default 21:00-08:00 local time), and can send an automatic follow-up template to people who did not read or did not reply after N hours. Optional SMS fallback sends a text through SMSShout to numbers WhatsApp could not reach: set `SMS_FALLBACK_URL`, `SMS_FALLBACK_TOKEN` and `SMS_FALLBACK_SENDER` (the request is `POST {to, text, sender}` as JSON with a bearer token; adjust `smsShoutSender` in `src/services/broadcasts.ts` to SMSShout's API).

API: `POST /v1/broadcasts` (rows as JSON), `GET /v1/broadcasts[/:id]`, `POST /v1/broadcasts/:id/submit|approve|reject|pause|resume|cancel`, `GET /v1/broadcasts/:id/report.csv`. Event `broadcast.finished` goes to the client's webhook.

## Chatbots

Company admins (or users with "Manage chatbots") build bots in a drag-and-drop builder: message, buttons (3), list (10), question with a check (number, email, date, phone), WhatsApp Flows form, condition, office hours (office time zone), connect to your system, AI agent, label contact, hand over, end. Texts can use `{{name}}` and saved answers such as `{{policy_no}}` or `{{claim.status}}`. The test chat runs unsaved changes without sending anything to WhatsApp.

A bot starts on a customer's message when nobody has the chat and no bot ran on it in the last 24 hours, or only on keywords (MENU). It runs in the worker (`chatbot-runs` queue), so a slow answer never holds up Meta's webhook. Replies go out in order through the normal send queue, marked "Chatbot" in the inbox. A hand-over puts the chat in the chosen department with a note of the customer's answers; a colleague's reply or taking the chat stops the bot.

"Connect to your system" posts `{conversation_id, customer, answers}` as JSON to the client's https address (signed with `X-Gateway-Signature` like webhooks when a webhook secret is set) and saves the JSON reply. Private and internal addresses are refused, redirects are not followed, the call waits 8 seconds and reads 64 KB at most.

The AI agent is an add-on the Lucelence admin switches on per company (client page). It uses Claude (`claude-opus-5-5`, low effort, with Anthropic's server-side refusal fallback) and answers only from the step's instructions and knowledge, in the customer's language. It hands over for account questions, when the customer asks for a person, after the set number of answers, or when it cannot answer. Each answer is counted as `ai_answers` in usage for billing. Meta does not allow general-purpose AI chat on WhatsApp, so keep the knowledge on the company's own business. Set `ANTHROPIC_API_KEY` in `.env`.

API: `GET/POST /v1/chatbots`, `GET/PUT/DELETE /v1/chatbots/:id`, `POST /v1/chatbots/:id/simulate`, `GET /v1/whatsapp-flows`.

## Plans, bundles and invoices

Prices live in three plans (Starter, Business, Enterprise) that the Lucelence admin edits under **Plans**: monthly fee, messages included, price per extra message, chatbots (with a paid add-on on Starter), offices in more countries, extra office, numbers included, extra number and price per AI answer. Each client gets a plan and a way to pay on its client page:

- **Monthly afterwards (postpaid).** On the 1st of each month at 06:00 Suriname time the worker makes draft invoices for the month before: one for the group, plus one for each office set to "own invoice". Included messages are shared by the group offices; an office with its own invoice pays the extra-office fee and each of its messages at the plan's rate. The admin checks the drafts under **Invoices**, marks them sent (due in 14 days) and later paid, or voids one. Drafts for a past month can also be made by hand.
- **In advance (prepaid).** The company asks for a bundle (1,000 to 25,000 messages at the plan's rate) on its Billing page. After payment the admin approves it: the messages are added and a paid bundle invoice is made. Each month the plan's included messages are used first, then the bundle. Sending, broadcasts and replies stop with "no credit" (HTTP 402) when the bundle is used up; a running broadcast pauses. The monthly invoice then only has the plan fee and add-ons; messages above the included amount were paid through bundles.

Plan limits: a plan without "offices in more countries" has one office, and switching on more chatbots than the plan allows is refused (HTTP 409 `plan_limit`). Invoices are in US dollars and print (or save as PDF) from the browser. WhatsApp's own conversation charges stay with Meta.

## Reports

**Reports** (permission "View reports") shows any period with an office filter: sent, delivered, read, failed and received per day; where sent messages came from (API, broadcasts, chatbots, inbox, WhatsApp Business app); delivery and Meta price categories; inbox conversations per department with the share answered and the median time to the first reply; chatbot chats solved by the bot or handed to a colleague. "Download CSV" gives the numbers per day. An office user only sees their own office.

API: `GET /v1/billing`, `PATCH /v1/billing`, `GET /v1/invoices[/:id]`, `POST /v1/credit-requests`, `GET /v1/reports?from&to&office_id`, `GET /v1/reports/messages.csv`. Admin: `GET /admin/plans`, `PUT /admin/plans/:id`, `PATCH /admin/tenants/:id/billing`, `GET /admin/credit-requests`, `POST /admin/credit-requests/:id/approve|reject`, `GET /admin/invoices[/:id]`, `POST /admin/invoices/generate`, `PATCH /admin/invoices/:id`.

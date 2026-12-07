-- ChatShout phase 5: plans, prepaid bundles, invoices.
-- Amounts are in US dollar cents; per-message rates in (fractional) cents.

CREATE TABLE IF NOT EXISTS plans (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code                 text NOT NULL UNIQUE,
  name                 text NOT NULL,
  monthly_fee_cents    integer NOT NULL DEFAULT 0,
  included_messages    integer NOT NULL DEFAULT 0,      -- sent messages included each month
  overage_cents        numeric(10, 4) NOT NULL DEFAULT 0, -- per sent message above the included ones
  max_chatbots         integer,                         -- NULL: unlimited; 0: only with the chatbot add-on
  addon_chatbots       integer NOT NULL DEFAULT 1,      -- bots that the chatbot add-on allows
  chatbot_addon_cents  integer NOT NULL DEFAULT 0,
  multi_country        boolean NOT NULL DEFAULT false,  -- more than one office
  included_offices     integer NOT NULL DEFAULT 1,
  extra_office_cents   integer NOT NULL DEFAULT 0,
  included_numbers     integer NOT NULL DEFAULT 1,
  extra_number_cents   integer NOT NULL DEFAULT 0,
  ai_answer_cents      numeric(10, 4) NOT NULL DEFAULT 0,
  active               boolean NOT NULL DEFAULT true,
  sort                 integer NOT NULL DEFAULT 0,
  created_at           timestamptz NOT NULL DEFAULT now()
);

-- Draft pricing v4 (07-12-2026 17:42). The Lucelence admin can change every value.
INSERT INTO plans (code, name, monthly_fee_cents, included_messages, overage_cents, max_chatbots, chatbot_addon_cents, multi_country, included_offices, extra_office_cents, included_numbers, extra_number_cents, ai_answer_cents, sort)
VALUES
  ('starter', 'Starter', 11500, 750, 12, 0, 3900, false, 1, 0, 1, 2500, 2, 1),
  ('business', 'Business', 22900, 2500, 8.5, 3, 0, false, 1, 0, 1, 2500, 2, 2),
  ('enterprise', 'Enterprise', 74900, 5000, 8, NULL, 0, true, 1, 9900, 2, 2500, 2, 3)
ON CONFLICT (code) DO NOTHING;

ALTER TABLE tenants ADD COLUMN IF NOT EXISTS plan_id uuid REFERENCES plans(id);
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS billing_mode text NOT NULL DEFAULT 'postpaid' CHECK (billing_mode IN ('postpaid', 'prepaid'));
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS chatbot_addon boolean NOT NULL DEFAULT false;
-- Prepaid: messages left. Bundles add to it, every message sent takes one off.
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS prepaid_balance integer NOT NULL DEFAULT 0;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS billing_email text;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS billing_address text;

-- A company asks for a prepaid bundle; the Lucelence admin approves it once paid (as in SMSShout).
CREATE TABLE IF NOT EXISTS credit_requests (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  messages      integer NOT NULL CHECK (messages > 0),
  price_cents   integer NOT NULL CHECK (price_cents >= 0),
  status        text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'approved', 'rejected', 'cancelled')),
  note          text,
  requested_by  uuid REFERENCES users(id) ON DELETE SET NULL,
  decided_by    uuid REFERENCES users(id) ON DELETE SET NULL,
  decided_at    timestamptz,
  invoice_id    uuid,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS credit_requests_tenant_idx ON credit_requests (tenant_id, created_at DESC);

CREATE SEQUENCE IF NOT EXISTS invoice_seq;
CREATE TABLE IF NOT EXISTS invoices (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  office_id      uuid REFERENCES offices(id) ON DELETE SET NULL, -- set for an office with its own invoice
  number         text NOT NULL UNIQUE,
  kind           text NOT NULL DEFAULT 'monthly' CHECK (kind IN ('monthly', 'bundle')),
  period_start   date,
  period_end     date,
  status         text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'sent', 'paid', 'void')),
  currency       text NOT NULL DEFAULT 'USD',
  -- [{description, quantity, unit_cents, amount_cents}]
  lines          jsonb NOT NULL DEFAULT '[]',
  total_cents    integer NOT NULL DEFAULT 0,
  issued_at      timestamptz,
  due_at         timestamptz,
  paid_at        timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now()
);
-- One monthly invoice per company (or office) per month.
CREATE UNIQUE INDEX IF NOT EXISTS invoices_monthly_once ON invoices (tenant_id, COALESCE(office_id, '00000000-0000-0000-0000-000000000000'::uuid), period_start) WHERE kind = 'monthly' AND status <> 'void';
CREATE INDEX IF NOT EXISTS invoices_tenant_idx ON invoices (tenant_id, created_at DESC);

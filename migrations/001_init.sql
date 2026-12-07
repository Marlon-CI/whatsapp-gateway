-- Tenants are the gateway's clients (banks, insurers, local businesses).
CREATE TABLE IF NOT EXISTS tenants (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name            text NOT NULL,
  status          text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  -- Gateway pricing (Meta bills the client directly for WhatsApp messages).
  monthly_fee_cents      integer NOT NULL DEFAULT 0,
  per_message_fee_cents  numeric(10, 4) NOT NULL DEFAULT 0,
  currency        text NOT NULL DEFAULT 'USD',
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS api_keys (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name        text NOT NULL,
  prefix      text NOT NULL,             -- first characters, shown in the dashboard
  key_hash    text NOT NULL UNIQUE,      -- sha256 of the full key; the key itself is never stored
  scopes      text[] NOT NULL DEFAULT ARRAY['messages:write', 'messages:read', 'templates:read', 'templates:write', 'usage:read', 'webhooks:write'],
  last_used_at timestamptz,
  revoked_at  timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- A WhatsApp Business Account connected through Embedded Signup.
CREATE TABLE IF NOT EXISTS waba_accounts (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  waba_id          text NOT NULL UNIQUE,
  business_token_enc text NOT NULL,      -- AES-256-GCM encrypted business token
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS phone_numbers (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  waba_account_id  uuid NOT NULL REFERENCES waba_accounts(id) ON DELETE CASCADE,
  phone_number_id  text NOT NULL UNIQUE, -- Meta's id, used to route webhooks to the tenant
  display_phone    text,
  verified_name    text,
  is_default       boolean NOT NULL DEFAULT false,
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS messages (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  phone_number_id  text NOT NULL,
  direction        text NOT NULL CHECK (direction IN ('outbound', 'inbound')),
  wa_message_id    text UNIQUE,
  contact_wa_id    text NOT NULL,
  type             text NOT NULL,
  payload          jsonb NOT NULL,
  status           text NOT NULL,        -- queued, sent, delivered, read, failed, received
  error            jsonb,
  pricing_category text,                 -- marketing, utility, authentication, service, ...
  billable         boolean,
  client_reference text,                 -- free-form id supplied by the client
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS messages_tenant_created_idx ON messages (tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS webhook_endpoints (
  tenant_id   uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  url         text NOT NULL,
  secret      text NOT NULL,             -- used to sign forwarded events (HMAC-SHA256)
  enabled     boolean NOT NULL DEFAULT true,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS webhook_deliveries (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  event_type   text NOT NULL,
  payload      jsonb NOT NULL,
  status       text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'delivered', 'failed')),
  attempts     integer NOT NULL DEFAULT 0,
  last_error   text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  delivered_at timestamptz
);

-- Monthly counters for the gateway's own per-message fee and for Meta cost estimates.
CREATE TABLE IF NOT EXISTS usage_counters (
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  month       date NOT NULL,             -- first day of the month
  metric      text NOT NULL,             -- e.g. sent, delivered, inbound, meta_billable:marketing
  count       bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, month, metric)
);

CREATE TABLE IF NOT EXISTS audit_log (
  id          bigserial PRIMARY KEY,
  tenant_id   uuid REFERENCES tenants(id) ON DELETE SET NULL,
  actor       text NOT NULL,
  action      text NOT NULL,
  details     jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);

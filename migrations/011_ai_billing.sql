-- AI agent billing (pricing v09-12-2026-14:19, approved by Marlon 09-12-2026).
-- The AI agent is an add-on: a monthly fee with AI replies included, then a fee per extra reply.
-- A company can connect its own Claude key: it still pays the add-on fee, plus a small fee per AI
-- reply, and no extra-reply fee. Hand-overs to a colleague are never billed.

-- Per plan. ai_answer_cents (from 007) is now the price of each AI reply above the included ones.
ALTER TABLE plans ADD COLUMN IF NOT EXISTS ai_addon_cents         integer NOT NULL DEFAULT 0;        -- monthly AI add-on fee
ALTER TABLE plans ADD COLUMN IF NOT EXISTS ai_included_answers    integer NOT NULL DEFAULT 0;        -- AI replies included each month
ALTER TABLE plans ADD COLUMN IF NOT EXISTS ai_own_addon_cents     integer NOT NULL DEFAULT 0;        -- add-on fee with the company's own AI key
ALTER TABLE plans ADD COLUMN IF NOT EXISTS ai_own_answer_cents    numeric(10, 4) NOT NULL DEFAULT 0; -- per AI reply with the company's own AI key
ALTER TABLE plans ADD COLUMN IF NOT EXISTS ai_monthly_limit       integer;                           -- AI calls a month; NULL: no limit

-- The draft prices, only on plans nobody has changed yet (AI reply still at the old $0.02).
UPDATE plans SET ai_addon_cents = 4900, ai_included_answers = 500, ai_answer_cents = 8, ai_own_addon_cents = 4900, ai_own_answer_cents = 2, ai_monthly_limit = 1500
 WHERE code = 'starter' AND ai_answer_cents = 2 AND ai_addon_cents = 0;
UPDATE plans SET ai_addon_cents = 9900, ai_included_answers = 1000, ai_answer_cents = 8, ai_own_addon_cents = 9900, ai_own_answer_cents = 2, ai_monthly_limit = 3000
 WHERE code = 'business' AND ai_answer_cents = 2 AND ai_addon_cents = 0;
UPDATE plans SET ai_addon_cents = 24900, ai_included_answers = 3000, ai_answer_cents = 8, ai_own_addon_cents = 24900, ai_own_answer_cents = 2, ai_monthly_limit = 9000
 WHERE code = 'enterprise' AND ai_answer_cents = 2 AND ai_addon_cents = 0;

-- Special AI prices for one company. NULL: the plan's price.
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS ai_custom_addon_cents       integer;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS ai_custom_included          integer;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS ai_custom_answer_cents      numeric(10, 4);
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS ai_custom_own_addon_cents   integer;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS ai_custom_own_answer_cents  numeric(10, 4);
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS ai_custom_limit             integer;

-- The company's own Claude (Anthropic) API key, encrypted. In its own table so that no
-- "SELECT * FROM tenants" can ever return it.
CREATE TABLE IF NOT EXISTS tenant_ai_keys (
  tenant_id    uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  key_enc      text NOT NULL,
  last4        text NOT NULL,
  status       text NOT NULL DEFAULT 'ok' CHECK (status IN ('ok', 'failed')),
  error        text,
  failed_at    timestamptz,
  added_by     uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

-- usage_counters metrics used from now on:
--   ai_answers       AI replies on Lucelence's key (billed above the included ones)
--   ai_answers_own   AI replies on the company's own key (billed per reply)
--   ai_handovers     AI steps that handed the chat to a colleague (never billed)
--   ai_limit_hit     times the monthly AI limit stopped an AI step
--   ai_input_tokens, ai_output_tokens, ai_cache_read_tokens, ai_cache_write_tokens, ai_cost_microusd
--                    what Lucelence's key used at Anthropic (not counted for own keys)

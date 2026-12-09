-- YCloud as messaging backend (Partner Direct Link). Meta direct stays available per company.
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS messaging_provider text CHECK (messaging_provider IN ('meta', 'ycloud'));

ALTER TABLE waba_accounts ADD COLUMN IF NOT EXISTS provider text NOT NULL DEFAULT 'meta' CHECK (provider IN ('meta', 'ycloud'));
-- YCloud accounts have no Meta business token: YCloud holds the access.
ALTER TABLE waba_accounts ALTER COLUMN business_token_enc DROP NOT NULL;

-- YCloud addresses numbers in E.164 (+5978...), not by Meta's phone number id.
ALTER TABLE phone_numbers ADD COLUMN IF NOT EXISTS e164 text;
CREATE UNIQUE INDEX IF NOT EXISTS phone_numbers_e164 ON phone_numbers (e164) WHERE e164 IS NOT NULL;

-- What Meta charged for the message, in US dollars, as YCloud reports it (final once delivered).
ALTER TABLE messages ADD COLUMN IF NOT EXISTS meta_cost numeric(12, 6);

-- YCloud retries webhooks; each event id is handled once.
CREATE TABLE IF NOT EXISTS ycloud_events (
  id          text PRIMARY KEY,
  type        text NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now()
);

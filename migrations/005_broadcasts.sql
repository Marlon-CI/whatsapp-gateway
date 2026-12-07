-- ChatShout phase 3: broadcasts from Excel/CSV, approval, quiet hours, follow-ups and SMS fallback.

-- Each office sends in its own time zone, so quiet hours follow local time.
ALTER TABLE offices ADD COLUMN IF NOT EXISTS timezone text NOT NULL DEFAULT 'America/Paramaribo';
UPDATE offices SET timezone = CASE country_code
  WHEN 'GY' THEN 'America/Guyana' WHEN 'TT' THEN 'America/Port_of_Spain' WHEN 'CW' THEN 'America/Curacao'
  WHEN 'AW' THEN 'America/Aruba' WHEN 'BQ' THEN 'America/Kralendijk' WHEN 'SX' THEN 'America/Lower_Princes'
  WHEN 'BB' THEN 'America/Barbados' WHEN 'JM' THEN 'America/Jamaica' WHEN 'GF' THEN 'America/Cayenne'
  WHEN 'NL' THEN 'Europe/Amsterdam' WHEN 'US' THEN 'America/New_York' ELSE timezone END;

CREATE TABLE IF NOT EXISTS broadcasts (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  office_id          uuid REFERENCES offices(id) ON DELETE SET NULL,
  department_id      uuid REFERENCES departments(id) ON DELETE SET NULL,
  name               text NOT NULL,
  phone_number_id    text NOT NULL,
  template_name      text NOT NULL,
  template_language  text NOT NULL,
  template_category  text,                         -- MARKETING needs opt-in
  -- Template variable number -> spreadsheet column, e.g. {"1": "Naam", "2": "Bedrag"}.
  variables          jsonb NOT NULL DEFAULT '{}',
  status             text NOT NULL DEFAULT 'draft'
                     CHECK (status IN ('draft', 'pending_approval', 'approved', 'sending', 'paused', 'done', 'cancelled', 'rejected')),
  require_opt_in     boolean NOT NULL DEFAULT false,
  scheduled_at       timestamptz,
  quiet_start        time NOT NULL DEFAULT '21:00',
  quiet_end          time NOT NULL DEFAULT '08:00',
  sms_fallback       boolean NOT NULL DEFAULT false,
  sms_text           text,                         -- may use {{1}}, {{2}} like the template
  -- {"after_hours": 48, "when": "not_read" | "no_reply", "template_name": "...", "template_language": "nl"}
  followup           jsonb,
  rejected_reason    text,
  created_by         uuid REFERENCES users(id) ON DELETE SET NULL,
  approved_by        uuid REFERENCES users(id) ON DELETE SET NULL,
  approved_at        timestamptz,
  started_at         timestamptz,
  finished_at        timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS broadcasts_tenant_idx ON broadcasts (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS broadcasts_due_idx ON broadcasts (status) WHERE status IN ('approved', 'sending');

CREATE TABLE IF NOT EXISTS broadcast_recipients (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  broadcast_id         uuid NOT NULL REFERENCES broadcasts(id) ON DELETE CASCADE,
  contact_id           uuid REFERENCES contacts(id) ON DELETE SET NULL,
  wa_id                text NOT NULL,
  name                 text,
  params               text[] NOT NULL DEFAULT '{}',  -- template body values in order {{1}}, {{2}}, ...
  status               text NOT NULL DEFAULT 'pending'
                       CHECK (status IN ('pending', 'queued', 'accepted', 'sent', 'delivered', 'read', 'failed', 'skipped')),
  skip_reason          text,                          -- opted_out, no_opt_in, duplicate
  message_id           uuid REFERENCES messages(id) ON DELETE SET NULL,
  replied_at           timestamptz,
  followup_message_id  uuid REFERENCES messages(id) ON DELETE SET NULL,
  sms_status           text,                          -- queued, sent, failed
  updated_at           timestamptz NOT NULL DEFAULT now(),
  UNIQUE (broadcast_id, wa_id)
);
CREATE INDEX IF NOT EXISTS broadcast_recipients_pending_idx ON broadcast_recipients (broadcast_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS broadcast_recipients_message_idx ON broadcast_recipients (message_id);

-- ChatShout phase 2: shared inbox (contacts, conversations, assignment, notes, saved replies) and coexistence.

CREATE TABLE IF NOT EXISTS contacts (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  wa_id          text NOT NULL,              -- the customer's WhatsApp number, digits only
  name           text,                       -- WhatsApp profile name, or a name the team typed
  tags           text[] NOT NULL DEFAULT '{}',
  opted_in_at    timestamptz,                -- consent for marketing broadcasts (phase 3)
  opted_out_at   timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, wa_id)
);

-- One thread per customer per business number. It is reopened when the customer writes again.
CREATE TABLE IF NOT EXISTS conversations (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  contact_id       uuid NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  phone_number_id  text NOT NULL,
  office_id        uuid REFERENCES offices(id) ON DELETE SET NULL,
  department_id    uuid REFERENCES departments(id) ON DELETE SET NULL,
  assignee_id      uuid REFERENCES users(id) ON DELETE SET NULL,
  status           text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'pending', 'closed')),
  unread           integer NOT NULL DEFAULT 0,
  last_inbound_at  timestamptz,               -- starts Meta's 24-hour customer service window
  last_message_at  timestamptz NOT NULL DEFAULT now(),
  last_preview     text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, phone_number_id, contact_id)
);
CREATE INDEX IF NOT EXISTS conversations_list_idx ON conversations (tenant_id, status, last_message_at DESC);

ALTER TABLE messages ADD COLUMN IF NOT EXISTS conversation_id uuid REFERENCES conversations(id) ON DELETE SET NULL;
-- Who sent an outbound message: a dashboard user, the API, or the WhatsApp Business app (coexistence).
ALTER TABLE messages ADD COLUMN IF NOT EXISTS sent_by uuid REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE messages ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'api' CHECK (source IN ('api', 'inbox', 'app', 'customer', 'broadcast', 'bot'));
UPDATE messages SET source = 'customer' WHERE direction = 'inbound';
CREATE INDEX IF NOT EXISTS messages_conversation_idx ON messages (conversation_id, created_at);

CREATE TABLE IF NOT EXISTS conversation_notes (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id  uuid NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  user_id          uuid REFERENCES users(id) ON DELETE SET NULL,
  body             text NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now()
);

-- Canned answers. department_id NULL: for the whole company (or the office).
CREATE TABLE IF NOT EXISTS saved_replies (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  office_id      uuid REFERENCES offices(id) ON DELETE CASCADE,
  department_id  uuid REFERENCES departments(id) ON DELETE CASCADE,
  shortcut       text NOT NULL CHECK (shortcut ~ '^[a-z0-9_-]{1,30}$'),
  body           text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, shortcut)
);

-- Coexistence: the number is also used in the WhatsApp Business app on a phone.
ALTER TABLE phone_numbers ADD COLUMN IF NOT EXISTS coexistence boolean NOT NULL DEFAULT false;
-- Department that new conversations on this number go to.
ALTER TABLE phone_numbers ADD COLUMN IF NOT EXISTS default_department_id uuid REFERENCES departments(id) ON DELETE SET NULL;

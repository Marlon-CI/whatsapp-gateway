-- ChatShout phase 4: chatbots built in the visual builder, WhatsApp Flows forms and the AI agent add-on.

CREATE TABLE IF NOT EXISTS chatbots (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  office_id        uuid REFERENCES offices(id) ON DELETE SET NULL,
  name             text NOT NULL,
  -- The business number the bot answers on. NULL: every number of the company.
  phone_number_id  text,
  enabled          boolean NOT NULL DEFAULT false,
  -- new_conversation: starts when a customer writes and no bot ran in the last 24 hours.
  -- keyword: starts only when the message is one of the keywords.
  trigger          text NOT NULL DEFAULT 'new_conversation' CHECK (trigger IN ('new_conversation', 'keyword')),
  keywords         text[] NOT NULL DEFAULT '{}',
  -- Language of the bot's own fixed texts ("please choose one of the options").
  language         text NOT NULL DEFAULT 'nl' CHECK (language IN ('nl', 'en', 'pap', 'es')),
  -- The graph: {"start": "<node id>", "nodes": [{id, type, x, y, data, next}]}.
  flow             jsonb NOT NULL DEFAULT '{"start": null, "nodes": []}',
  created_by       uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS chatbots_tenant_idx ON chatbots (tenant_id, enabled);

-- Where a customer is in a bot: the step it waits on and the answers collected so far.
CREATE TABLE IF NOT EXISTS bot_sessions (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  chatbot_id       uuid NOT NULL REFERENCES chatbots(id) ON DELETE CASCADE,
  conversation_id  uuid NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  node_id          text,
  vars             jsonb NOT NULL DEFAULT '{}',
  status           text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'handover', 'done', 'stopped')),
  retries          integer NOT NULL DEFAULT 0,
  ai_turns         integer NOT NULL DEFAULT 0,
  started_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS bot_sessions_conversation_idx ON bot_sessions (conversation_id, started_at DESC);
-- At most one running bot per conversation.
CREATE UNIQUE INDEX IF NOT EXISTS bot_sessions_one_active ON bot_sessions (conversation_id) WHERE status = 'active';

-- The AI agent is a paid add-on that the Lucelence admin switches on per company.
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS ai_agent boolean NOT NULL DEFAULT false;

-- Marlon's remarks on the demo (2026-12-09): Company IT as its own user type, templates per office, chatbots per office.

-- Company IT: only API keys and webhooks. Replaces "company user with the API permission".
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('operator', 'company_admin', 'company_user', 'company_it'));
UPDATE users SET role = 'company_it', permissions = '{}'
 WHERE role = 'company_user' AND (permissions->>'api.manage') = 'true' AND (permissions->>'inbox.reply') = 'false';

-- The office (country) a template belongs to. NULL: for every office of the company.
ALTER TABLE template_settings ADD COLUMN IF NOT EXISTS office_id uuid REFERENCES offices(id) ON DELETE SET NULL;

-- When true, the plan's chatbot limit counts per office, and each bot belongs to one office.
ALTER TABLE plans ADD COLUMN IF NOT EXISTS chatbots_per_office boolean NOT NULL DEFAULT false;
UPDATE plans SET chatbots_per_office = true WHERE code = 'enterprise';

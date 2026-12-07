-- ChatShout organisation model: country offices, departments, the four roles and per-user permissions.

-- A company can have one office per country (Suriname, Guyana, ...). Each has its own numbers, departments and users.
CREATE TABLE IF NOT EXISTS offices (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name          text NOT NULL,
  country_code  text NOT NULL CHECK (country_code ~ '^[A-Z]{2}$'),
  languages     text[] NOT NULL DEFAULT ARRAY['en'],
  billing       text NOT NULL DEFAULT 'group' CHECK (billing IN ('group', 'own')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, name)
);

CREATE TABLE IF NOT EXISTS departments (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  office_id   uuid NOT NULL REFERENCES offices(id) ON DELETE CASCADE,
  name        text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (office_id, name)
);

-- Roles follow SMSShout: operator (Lucelence), company admin, company user, developer (dropped in 003_roles_three).
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
UPDATE users SET role = 'company_admin' WHERE role = 'owner';
UPDATE users SET role = 'company_user' WHERE role = 'agent';
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('operator', 'company_admin', 'company_user', 'developer'));

-- office_id NULL means the user works for every office of the company (a group admin).
ALTER TABLE users ADD COLUMN IF NOT EXISTS office_id uuid REFERENCES offices(id) ON DELETE SET NULL;
-- Per-user changes to the role's default permissions, e.g. {"broadcasts.approve": true}.
ALTER TABLE users ADD COLUMN IF NOT EXISTS permissions jsonb NOT NULL DEFAULT '{}';
ALTER TABLE users ADD COLUMN IF NOT EXISTS locale text NOT NULL DEFAULT 'en' CHECK (locale IN ('en', 'nl'));

CREATE TABLE IF NOT EXISTS user_departments (
  user_id        uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  department_id  uuid NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, department_id)
);

ALTER TABLE phone_numbers ADD COLUMN IF NOT EXISTS office_id uuid REFERENCES offices(id) ON DELETE SET NULL;

-- Every existing company gets a first office, and its numbers move into it.
INSERT INTO offices (tenant_id, name, country_code, languages)
  SELECT t.id, 'Suriname', 'SR', ARRAY['nl', 'en'] FROM tenants t
   WHERE NOT EXISTS (SELECT 1 FROM offices o WHERE o.tenant_id = t.id);
UPDATE phone_numbers p SET office_id = (SELECT o.id FROM offices o WHERE o.tenant_id = p.tenant_id ORDER BY o.created_at LIMIT 1)
 WHERE office_id IS NULL;

CREATE INDEX IF NOT EXISTS audit_log_tenant_idx ON audit_log (tenant_id, created_at DESC);

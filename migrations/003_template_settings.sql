-- A company admin can switch a Meta template off in ChatShout: hidden from pickers and refused when sending.
CREATE TABLE IF NOT EXISTS template_settings (
  tenant_id    uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name         text NOT NULL,
  language     text NOT NULL,
  disabled_at  timestamptz,
  disabled_by  uuid REFERENCES users(id) ON DELETE SET NULL,
  PRIMARY KEY (tenant_id, name, language)
);

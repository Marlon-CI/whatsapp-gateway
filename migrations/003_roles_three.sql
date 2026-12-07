-- Three user types (Marlon, 2026-12-07): Lucelence admin (operator), company admin, company user.
-- API access is a permission ("api.manage") instead of a separate developer role.
UPDATE users
   SET role = 'company_user',
       permissions = permissions || '{"api.manage": true, "reports.view": true, "inbox.reply": false, "broadcasts.send": false}'::jsonb
 WHERE role = 'developer';
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('operator', 'company_admin', 'company_user'));

/**
 * Creates the first operator login for the dashboard.
 * Usage: npm run create-operator -- you@example.com "Your Name"
 * Set OPERATOR_PASSWORD to choose the password; otherwise one is generated and printed once.
 */
import { loadConfig } from './config.js';
import { createDb } from './db.js';
import { createUser } from './services/users.js';

const [email, name] = process.argv.slice(2);
if (!email || !name) {
  console.error('Usage: create-operator <email> <name>');
  process.exit(1);
}
const db = createDb(loadConfig().DATABASE_URL);
const created = await createUser(db, { email, name, password: process.env.OPERATOR_PASSWORD, role: 'operator', tenantId: null });
console.log(`Operator ${created.user.email} created.`);
if (created.password) console.log(`Password (shown once): ${created.password}`);
await db.end();

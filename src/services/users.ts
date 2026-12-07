import { z } from 'zod';
import type { Db } from '../db.js';
import { generatePassword, hashPassword, MIN_PASSWORD_LENGTH } from '../lib/password.js';
import type { Role } from '../permissions.js';

export const newUserSchema = z.object({
  email: z.string().email(),
  name: z.string().min(1).max(200),
  password: z.string().min(MIN_PASSWORD_LENGTH).optional(),
});

export class DuplicateEmailError extends Error {}

/** Creates a user. When no password is given, one is generated and returned once. */
export async function createUser(
  db: Db,
  input: z.infer<typeof newUserSchema> & { role: Role; tenantId: string | null; officeId?: string | null },
): Promise<{ user: { id: string; email: string; name: string; role: string }; password?: string }> {
  const password = input.password ?? generatePassword();
  try {
    const { rows } = await db.query<{ id: string; email: string; name: string; role: string }>(
      `INSERT INTO users (tenant_id, email, name, password_hash, role, office_id) VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, email, name, role`,
      [input.tenantId, input.email.toLowerCase(), input.name, await hashPassword(password), input.role, input.officeId ?? null],
    );
    return { user: rows[0]!, ...(input.password ? {} : { password }) };
  } catch (err) {
    if ((err as { code?: string }).code === '23505') throw new DuplicateEmailError('A user with this email already exists');
    throw err;
  }
}

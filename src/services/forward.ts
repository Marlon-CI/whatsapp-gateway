import type { Db } from '../db.js';
import type { Queues } from '../queues.js';

/** Records an event for the tenant's webhook and queues its delivery, if the tenant has an endpoint. */
export async function forwardToTenant(db: Db, queues: Queues, tenantId: string, eventType: string, data: unknown): Promise<void> {
  const ep = await db.query('SELECT 1 FROM webhook_endpoints WHERE tenant_id = $1 AND enabled', [tenantId]);
  if (!ep.rowCount) return;
  const payload = { type: eventType, created_at: new Date().toISOString(), data };
  const { rows } = await db.query<{ id: string }>(
    'INSERT INTO webhook_deliveries (tenant_id, event_type, payload) VALUES ($1, $2, $3) RETURNING id',
    [tenantId, eventType, payload],
  );
  await queues.delivery.add('deliver', { deliveryId: rows[0]!.id });
}

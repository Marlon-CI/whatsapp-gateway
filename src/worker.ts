import { Worker } from 'bullmq';
import { loadConfig } from './config.js';
import { createDb } from './db.js';
import { GraphClient } from './lib/graph.js';
import { createQueues, createRedis, DELIVERY_QUEUE, SEND_QUEUE, type DeliveryJob, type SendJob } from './queues.js';
import { processSend } from './workers/send.js';
import { processDelivery } from './workers/deliver.js';

const config = loadConfig();
const db = createDb(config.DATABASE_URL);
const connection = createRedis(config.REDIS_URL);
const ctx = {
  config,
  db,
  graph: new GraphClient({ baseUrl: config.META_GRAPH_BASE_URL, version: config.META_GRAPH_VERSION }),
  queues: createQueues(connection),
};

// Cloud API allows about 80 messages per second per number by default; this global cap stays under it.
const sender = new Worker<SendJob>(SEND_QUEUE, (job) => processSend(ctx, job), {
  connection,
  concurrency: 20,
  limiter: { max: 60, duration: 1000 },
});
const deliverer = new Worker<DeliveryJob>(DELIVERY_QUEUE, (job) => processDelivery(ctx, job), { connection, concurrency: 20 });

for (const w of [sender, deliverer]) {
  w.on('failed', (job, err) => console.warn(`[${w.name}] job ${job?.id} failed: ${err.message}`));
}
console.log('Workers running');

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, async () => {
    await Promise.all([sender.close(), deliverer.close()]);
    await Promise.all([ctx.queues.send.close(), ctx.queues.delivery.close()]);
    connection.disconnect();
    await db.end();
    process.exit(0);
  });
}

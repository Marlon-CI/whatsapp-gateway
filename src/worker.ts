import { Worker } from 'bullmq';
import { loadConfig } from './config.js';
import { createDb } from './db.js';
import { GraphClient } from './lib/graph.js';
import { Queue } from 'bullmq';
import { BOT_QUEUE, BROADCAST_QUEUE, createQueues, createRedis, DELIVERY_QUEUE, SEND_QUEUE, type BotJob, type DeliveryJob, type SendJob } from './queues.js';
import { runChatbotsForMessage } from './services/chatbots.js';
import { broadcastTick, smsShoutSender } from './services/broadcasts.js';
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
const botRunner = new Worker<BotJob>(BOT_QUEUE, (job) => runChatbotsForMessage(ctx, job.data.messageId), { connection, concurrency: 10 });
const deliverer = new Worker<DeliveryJob>(DELIVERY_QUEUE, (job) => processDelivery(ctx, job), { connection, concurrency: 20 });

// Broadcasts go out in batches every 30 seconds; one scheduler job, whichever worker picks it up.
const tickQueue = new Queue(BROADCAST_QUEUE, { connection });
await tickQueue.upsertJobScheduler('broadcast-tick', { every: 30_000 }, { name: 'tick', opts: { removeOnComplete: 100, removeOnFail: 100 } });
const sendSms = smsShoutSender(config);
const ticker = new Worker(BROADCAST_QUEUE, async () => broadcastTick(ctx, { sendSms }), { connection, concurrency: 1 });

for (const w of [sender, deliverer, ticker, botRunner]) {
  w.on('failed', (job, err) => console.warn(`[${w.name}] job ${job?.id} failed: ${err.message}`));
}
console.log('Workers running');

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, async () => {
    await Promise.all([sender.close(), deliverer.close(), ticker.close(), botRunner.close()]);
    await tickQueue.close();
    await Promise.all([ctx.queues.send.close(), ctx.queues.delivery.close(), ctx.queues.bots.close()]);
    connection.disconnect();
    await db.end();
    process.exit(0);
  });
}

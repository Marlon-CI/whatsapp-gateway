import { Worker } from 'bullmq';
import { loadConfig } from './config.js';
import { createDb } from './db.js';
import { GraphClient } from './lib/graph.js';
import { YCloudClient } from './lib/ycloud.js';
import { Queue } from 'bullmq';
import { BOT_QUEUE, BROADCAST_QUEUE, createQueues, createRedis, DELIVERY_QUEUE, SEND_QUEUE, type BotJob, type DeliveryJob, type SendJob } from './queues.js';
import { runChatbotsForMessage } from './services/chatbots.js';
import { generateMonthlyInvoices } from './services/billing.js';
import { broadcastTick, smsShoutSender } from './services/broadcasts.js';
import { processSend } from './workers/send.js';
import { processDelivery } from './workers/deliver.js';
import { checkYCloudBalance } from './services/ycloud-balance.js';
import { metaMarkup } from './services/settings.js';

const config = loadConfig();
const db = createDb(config.DATABASE_URL);
const connection = createRedis(config.REDIS_URL);
const ctx = {
  config,
  db,
  graph: new GraphClient({ baseUrl: config.META_GRAPH_BASE_URL, version: config.META_GRAPH_VERSION }),
  ycloud: config.YCLOUD_API_KEY ? new YCloudClient({ apiKey: config.YCLOUD_API_KEY, baseUrl: config.YCLOUD_BASE_URL }) : undefined,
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
// Draft invoices for last month on the 1st at 06:00 Suriname time; the Lucelence admin checks and sends them.
await tickQueue.upsertJobScheduler('monthly-invoices', { pattern: '0 6 1 * *', tz: 'America/Paramaribo' }, { name: 'invoices', opts: { removeOnComplete: 24, removeOnFail: 24 } });
// Every hour: if the prepaid YCloud balance is low, note it in the audit trail (the operator dashboard shows a warning).
if (ctx.ycloud) await tickQueue.upsertJobScheduler('ycloud-balance', { every: 3_600_000 }, { name: 'ycloud-balance', opts: { removeOnComplete: 24, removeOnFail: 24 } });
const sendSms = smsShoutSender(config);
const ticker = new Worker(
  BROADCAST_QUEUE,
  async (job) => {
    if (job.name === 'invoices') {
      const d = new Date();
      return generateMonthlyInvoices(db, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1)).toISOString().slice(0, 7), undefined, await metaMarkup(db, config));
    }
    if (job.name === 'ycloud-balance') return checkYCloudBalance(ctx);
    return broadcastTick(ctx, { sendSms });
  },
  { connection, concurrency: 1 },
);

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

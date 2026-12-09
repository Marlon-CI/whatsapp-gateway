import { loadConfig } from './config.js';
import { createDb } from './db.js';
import { GraphClient } from './lib/graph.js';
import { YCloudClient } from './lib/ycloud.js';
import { createQueues, createRedis } from './queues.js';
import { buildServer } from './server.js';

const config = loadConfig();
const db = createDb(config.DATABASE_URL);
const redis = createRedis(config.REDIS_URL);
const ctx = {
  config,
  db,
  graph: new GraphClient({ baseUrl: config.META_GRAPH_BASE_URL, version: config.META_GRAPH_VERSION }),
  ycloud: config.YCLOUD_API_KEY ? new YCloudClient({ apiKey: config.YCLOUD_API_KEY, baseUrl: config.YCLOUD_BASE_URL }) : undefined,
  queues: createQueues(redis),
};

const app = await buildServer(ctx);
await app.listen({ port: config.PORT, host: '0.0.0.0' });

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, async () => {
    await app.close();
    await Promise.all([ctx.queues.send.close(), ctx.queues.delivery.close(), ctx.queues.bots.close()]);
    redis.disconnect();
    await db.end();
    process.exit(0);
  });
}

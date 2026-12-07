import { Queue } from 'bullmq';
import { Redis } from 'ioredis';

export const SEND_QUEUE = 'outbound-messages';
export const DELIVERY_QUEUE = 'webhook-deliveries';
export const BROADCAST_QUEUE = 'broadcast-ticks';

export interface SendJob {
  messageId: string;
}
export interface DeliveryJob {
  deliveryId: string;
}

export function createRedis(url: string): Redis {
  return new Redis(url, { maxRetriesPerRequest: null });
}

export function createQueues(connection: Redis) {
  return {
    send: new Queue<SendJob>(SEND_QUEUE, {
      connection,
      defaultJobOptions: { attempts: 5, backoff: { type: 'exponential', delay: 2000 }, removeOnComplete: 1000, removeOnFail: 5000 },
    }),
    delivery: new Queue<DeliveryJob>(DELIVERY_QUEUE, {
      connection,
      // About 2 days of retries for a client webhook that is down.
      defaultJobOptions: { attempts: 12, backoff: { type: 'exponential', delay: 10_000 }, removeOnComplete: 1000, removeOnFail: 5000 },
    }),
  };
}
export type Queues = ReturnType<typeof createQueues>;

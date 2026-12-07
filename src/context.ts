import type { Config } from './config.js';
import type { Db } from './db.js';
import type { GraphClient } from './lib/graph.js';
import type { Queues } from './queues.js';

export interface AppContext {
  config: Config;
  db: Db;
  graph: GraphClient;
  queues: Queues;
}

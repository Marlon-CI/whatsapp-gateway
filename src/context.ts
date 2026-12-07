import type { Config } from './config.js';
import type { Db } from './db.js';
import type { GraphClient } from './lib/graph.js';
import type { Queues } from './queues.js';
import type { EngineDeps } from './services/bot-engine.js';

export interface AppContext {
  config: Config;
  db: Db;
  graph: GraphClient;
  queues: Queues;
  /** Replaces the Claude-backed AI agent, for tests and demos. */
  ai?: EngineDeps['ai'];
  /** Replaces calls to the company's own system, for tests and demos. */
  callApi?: EngineDeps['callApi'];
}

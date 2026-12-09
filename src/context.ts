import type { Config } from './config.js';
import type { Db } from './db.js';
import type { GraphClient } from './lib/graph.js';
import type { YCloudClient } from './lib/ycloud.js';
import type { Queues } from './queues.js';
import type { EngineDeps } from './services/bot-engine.js';

export interface AppContext {
  config: Config;
  db: Db;
  graph: GraphClient;
  /** Set when YCLOUD_API_KEY is configured: YCloud carries the traffic for companies on the YCloud backend. */
  ycloud?: YCloudClient;
  queues: Queues;
  /** Replaces the Claude-backed AI agent, for tests and demos. */
  ai?: EngineDeps['ai'];
  /** Replaces the check of a company's own Claude key (returns an error text, or null when it works), for tests. */
  checkAiKey?: (apiKey: string) => Promise<string | null>;
  /** Replaces calls to the company's own system, for tests and demos. */
  callApi?: EngineDeps['callApi'];
}

import { startServer, type RunningServer } from "../../src/server/app.js";
import { freshDatabaseUrl } from "./db.js";

/**
 * A server on a free port, with its own empty schema in the test database. It reports a fixed load, so the tests
 * running at once on this machine don't make it busy (R64).
 */
export async function start(opts: { testMode?: boolean; aiModel?: string } = {}): Promise<RunningServer> {
  return startServer({
    port: 0,
    testMode: opts.testMode ?? true,
    databaseUrl: await freshDatabaseUrl(),
    aiModel: opts.aiModel,
    fixedLoad: QUIET,
  });
}

export const QUIET = { cpu: 0.05, memory: 0.1 };

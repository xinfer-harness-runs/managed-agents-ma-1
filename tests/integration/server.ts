import { startServer, type RunningServer } from "../../src/server/app.js";

export async function start(opts: { testMode?: boolean } = {}): Promise<RunningServer> {
  return startServer({ port: 0, testMode: opts.testMode ?? true });
}

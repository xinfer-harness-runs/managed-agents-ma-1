import path from "node:path";
import { fileURLToPath } from "node:url";
import { startServer } from "./app.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const server = await startServer({
  port: Number(process.env.PORT ?? 3000),
  testMode: process.env.TEST_MODE === "1",
  webDir: path.resolve(here, "../web"),
  databaseUrl: process.env.DATABASE_URL || undefined,
});
console.log("Guandan server on port " + server.port);

const stop = () => server.close().then(() => process.exit(0));
process.on("SIGTERM", stop);
process.on("SIGINT", stop);

import path from "node:path";
import { fileURLToPath } from "node:url";
import { startServer } from "./app.js";

const env = process.env;
const provider = env.EMAIL_PROVIDER === "smtp" || env.EMAIL_PROVIDER === "test" ? env.EMAIL_PROVIDER : null;

/** `GUANDAN_FIXED_LOAD=0.1,0.2`: a load to report instead of the measured one, for tests on a shared machine. */
function fixedLoad(text: string | undefined) {
  const [cpu, memory] = (text ?? "").split(",").map(Number);
  return Number.isFinite(cpu) && Number.isFinite(memory) && text ? { cpu, memory } : undefined;
}

const here = path.dirname(fileURLToPath(import.meta.url));
const server = await startServer({
  port: Number(process.env.PORT ?? 3000),
  testMode: process.env.TEST_MODE === "1",
  webDir: path.resolve(here, "../web"),
  databaseUrl: env.DATABASE_URL || undefined,
  publicUrl: env.PUBLIC_URL || undefined,
  aiModel: env.AI_MODEL || undefined,
  copyName: env.COPY_NAME || undefined,
  copyAddress: env.COPY_ADDRESS || undefined,
  fixedLoad: fixedLoad(env.GUANDAN_FIXED_LOAD),
  anthropicApiKey: env.ANTHROPIC_API_KEY || undefined,
  email: provider ? { provider, smtpUrl: env.SMTP_URL, from: env.EMAIL_FROM } : undefined,
  turnstile:
    env.TURNSTILE_SITE_KEY && env.TURNSTILE_SECRET_KEY
      ? { siteKey: env.TURNSTILE_SITE_KEY, secretKey: env.TURNSTILE_SECRET_KEY, verifyUrl: env.TURNSTILE_VERIFY_URL || undefined }
      : undefined,
});
console.log("Guandan server on port " + server.port);

let stopping = false;
const stop = () => {
  if (stopping) return;
  stopping = true;
  // R46: stop within 10 seconds, whatever happens.
  setTimeout(() => process.exit(0), 9000).unref();
  server.drain().then(
    () => process.exit(0),
    (err) => {
      console.error(err);
      process.exit(1);
    },
  );
};
process.on("SIGTERM", stop);
process.on("SIGINT", stop);

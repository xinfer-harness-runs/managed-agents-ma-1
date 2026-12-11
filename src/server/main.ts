import path from "node:path";
import { fileURLToPath } from "node:url";
import { startServer } from "./app.js";

const env = process.env;
const provider = env.EMAIL_PROVIDER === "smtp" || env.EMAIL_PROVIDER === "test" ? env.EMAIL_PROVIDER : null;

const here = path.dirname(fileURLToPath(import.meta.url));
const server = await startServer({
  port: Number(process.env.PORT ?? 3000),
  testMode: process.env.TEST_MODE === "1",
  webDir: path.resolve(here, "../web"),
  databaseUrl: env.DATABASE_URL || undefined,
  publicUrl: env.PUBLIC_URL || undefined,
  aiModel: env.AI_MODEL || undefined,
  anthropicApiKey: env.ANTHROPIC_API_KEY || undefined,
  email: provider ? { provider, smtpUrl: env.SMTP_URL, from: env.EMAIL_FROM } : undefined,
  turnstile:
    env.TURNSTILE_SITE_KEY && env.TURNSTILE_SECRET_KEY
      ? { siteKey: env.TURNSTILE_SITE_KEY, secretKey: env.TURNSTILE_SECRET_KEY, verifyUrl: env.TURNSTILE_VERIFY_URL || undefined }
      : undefined,
});
console.log("Guandan server on port " + server.port);

const stop = () => server.close().then(() => process.exit(0));
process.on("SIGTERM", stop);
process.on("SIGINT", stop);

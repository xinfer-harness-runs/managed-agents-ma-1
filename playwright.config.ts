import { defineConfig } from "@playwright/test";

const PORT = Number(process.env.E2E_PORT ?? 3123);

// The server of the browser tests keeps its data in a new schema of the database at DATABASE_URL.
const SCHEMA = "e2e_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
function databaseUrl(): string | undefined {
  if (!process.env.DATABASE_URL) return undefined;
  const url = new URL(process.env.DATABASE_URL);
  url.searchParams.set("options", "-c search_path=" + SCHEMA);
  return url.toString();
}

export default defineConfig({
  testDir: "tests/e2e",
  timeout: 180_000,
  expect: { timeout: 10_000 },
  workers: 2,
  reporter: [["list"]],
  use: {
    baseURL: "http://localhost:" + PORT,
    browserName: "chromium",
    trace: "retain-on-failure",
    actionTimeout: 15_000,
  },
  projects: [
    { name: "desktop", use: { viewport: { width: 1280, height: 720 } } },
    { name: "phone", use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 } },
  ],
  webServer: {
    command: "pnpm build && node scripts/create-schema.mjs && node dist/server/main.js",
    url: "http://localhost:" + PORT + "/health",
    env: {
      PORT: String(PORT),
      TEST_MODE: "1",
      EMAIL_PROVIDER: "test",
      AI_MODEL: "fake",
      E2E_SCHEMA: SCHEMA,
      ...(databaseUrl() ? { DATABASE_URL: databaseUrl()! } : {}),
    },
    reuseExistingServer: false,
    timeout: 180_000,
  },
});

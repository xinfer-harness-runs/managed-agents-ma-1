import { defineConfig } from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const PORT = Number(process.env.E2E_PORT ?? 3123);

// The server of the browser tests keeps its data in a new schema of the database at DATABASE_URL.
const SCHEMA = "e2e_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
function databaseUrl(): string | undefined {
  if (!process.env.DATABASE_URL) return undefined;
  const url = new URL(process.env.DATABASE_URL);
  url.searchParams.set("options", "-c search_path=" + SCHEMA);
  return url.toString();
}

/**
 * The fake microphone of the browser tests (room voice): a voice-like sound for 1.5 seconds, a buzz at 150 Hz with
 * its overtones, rising and falling like syllables, then 1.5 seconds of silence, again and again.
 */
function fakeVoiceFile(): string {
  const rate = 48000;
  const n = rate * 3;
  const data = Buffer.alloc(44 + n * 2);
  data.write("RIFF", 0);
  data.writeUInt32LE(36 + n * 2, 4);
  data.write("WAVEfmt ", 8);
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20);
  data.writeUInt16LE(1, 22);
  data.writeUInt32LE(rate, 24);
  data.writeUInt32LE(rate * 2, 28);
  data.writeUInt16LE(2, 32);
  data.writeUInt16LE(16, 34);
  data.write("data", 36);
  data.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    let v = 0;
    if (t < 1.5) {
      const f0 = 150 + 20 * Math.sin(2 * Math.PI * 0.7 * t);
      for (let h = 1; h <= 8; h++) v += Math.sin(2 * Math.PI * f0 * h * t) / h;
      v *= 0.25 * (0.6 + 0.4 * Math.sin(2 * Math.PI * 4 * t));
    }
    data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 32767), 44 + i * 2);
  }
  const file = path.join(os.tmpdir(), "guandan-fake-voice.wav");
  fs.writeFileSync(file, data);
  return file;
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
    // Room voice: Chromium's full build (its headless shell has no microphone), a fake microphone, and leave to use it.
    channel: "chromium",
    permissions: ["microphone"],
    launchOptions: {
      args: ["--use-fake-device-for-media-stream", "--use-file-for-fake-audio-capture=" + fakeVoiceFile()],
    },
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
      // The browsers share this machine with the server; a fixed load keeps it from counting as busy (R64).
      GUANDAN_FIXED_LOAD: "0.05,0.1",
      E2E_SCHEMA: SCHEMA,
      ...(databaseUrl() ? { DATABASE_URL: databaseUrl()! } : {}),
    },
    reuseExistingServer: false,
    timeout: 180_000,
  },
});

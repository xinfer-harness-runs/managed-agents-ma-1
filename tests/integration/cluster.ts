import { spawn, type ChildProcess } from "node:child_process";
import path from "node:path";
import pg from "pg";
import { freePort } from "./process.js";
import { freshDatabaseUrl } from "./db.js";

const root = path.resolve(import.meta.dirname, "../..");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface CopyProcess {
  name: string;
  pid: number;
  port: number;
  url: string;
}

/** `pnpm start:cluster`: copies of the server and the proxy, without Docker (R52). */
export class Cluster {
  child: ChildProcess | null = null;
  output = "";
  copies: CopyProcess[] = [];
  port = 0;
  databaseUrl = "";

  constructor(readonly env: Record<string, string> = {}) {}

  get url() {
    return "http://127.0.0.1:" + this.port;
  }

  async start(timeoutMs = 40000) {
    this.port = await freePort();
    this.databaseUrl = await freshDatabaseUrl();
    const child = spawn("pnpm", ["start:cluster"], {
      cwd: root,
      env: {
        ...process.env,
        TEST_MODE: "1",
        AI_MODEL: "fake",
        EMAIL_PROVIDER: "test",
        CLUSTER_SOURCE: "1",
        GUANDAN_FIXED_LOAD: "0.05,0.1",
        ...this.env,
        PORT: String(this.port),
        DATABASE_URL: this.databaseUrl,
      },
      stdio: ["ignore", "pipe", "pipe"],
      detached: true,
    });
    this.child = child;
    const read = (d: Buffer) => {
      this.output += d;
      for (const m of this.output.matchAll(/^copy (\S+) pid (\d+) port (\d+)$/gm)) {
        if (this.copies.some((c) => c.name === m[1])) continue;
        this.copies.push({ name: m[1], pid: Number(m[2]), port: Number(m[3]), url: "http://127.0.0.1:" + m[3] });
      }
    };
    child.stdout!.on("data", read);
    child.stderr!.on("data", read);
    const deadline = Date.now() + timeoutMs;
    const want = Number(this.env.CLUSTER_COPIES ?? 2);
    while (Date.now() < deadline) {
      if (child.exitCode !== null) break;
      if (this.copies.length === want && (await this.allHealthy())) return;
      await sleep(200);
    }
    throw new Error("the cluster did not start:\n" + this.output);
  }

  private async allHealthy() {
    try {
      const all = await Promise.all([...this.copies.map((c) => c.url), this.url].map((u) => fetch(u + "/health")));
      return all.every((r) => r.status === 200);
    } catch {
      return false;
    }
  }

  copy(name: string): CopyProcess {
    return this.copies.find((c) => c.name === name)!;
  }

  signal(name: string, signal: NodeJS.Signals) {
    process.kill(this.copy(name).pid, signal);
  }

  /** Waits until a copy's process has ended. */
  async gone(name: string, timeoutMs = 15000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        process.kill(this.copy(name).pid, 0);
      } catch {
        return;
      }
      await sleep(50);
    }
    throw new Error(name + " did not stop");
  }

  async query(sql: string) {
    const url = new URL(this.databaseUrl);
    const client = new pg.Client(url.toString());
    await client.connect();
    try {
      return (await client.query(sql)).rows;
    } finally {
      await client.end();
    }
  }

  async stop() {
    if (!this.child || this.child.exitCode !== null) return;
    for (const c of this.copies) {
      try {
        process.kill(c.pid, "SIGCONT");
      } catch {
        // Gone.
      }
    }
    const exited = new Promise((r) => this.child!.once("exit", r));
    process.kill(-this.child.pid!, "SIGTERM");
    await Promise.race([exited, sleep(12000)]);
    try {
      process.kill(-this.child.pid!, "SIGKILL");
    } catch {
      // Gone.
    }
  }
}

import { spawn, type ChildProcess } from "node:child_process";
import net from "node:net";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "../..");

export async function freePort(): Promise<number> {
  const srv = net.createServer();
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  const port = (srv.address() as net.AddressInfo).port;
  await new Promise<void>((r) => srv.close(() => r()));
  return port;
}

/** The server as `pnpm start` runs it, in its own process, from the TypeScript sources. */
export class ServerProcess {
  child: ChildProcess | null = null;
  output = "";
  exited: Promise<number | null> = Promise.resolve(null);

  constructor(
    readonly port: number,
    readonly env: Record<string, string>,
  ) {}

  get url() {
    return "http://127.0.0.1:" + this.port;
  }

  async start(timeoutMs = 20000) {
    const child = spawn(process.execPath, ["--import", "tsx", "src/server/main.ts"], {
      cwd: root,
      env: { ...process.env, GUANDAN_FIXED_LOAD: "0.05,0.1", ...this.env, PORT: String(this.port) },
      stdio: ["ignore", "pipe", "pipe"],
    });
    this.child = child;
    child.stdout!.on("data", (d) => (this.output += d));
    child.stderr!.on("data", (d) => (this.output += d));
    this.exited = new Promise((resolve) => child.on("exit", (code) => resolve(code)));
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        const res = await fetch(this.url + "/health");
        if (res.status === 200) return;
      } catch {
        // Not listening yet.
      }
      if (child.exitCode !== null) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error("the server did not start:\n" + this.output);
  }

  kill(signal: NodeJS.Signals) {
    this.child?.kill(signal);
  }

  async stop() {
    if (this.child && this.child.exitCode === null) {
      this.child.kill("SIGKILL");
      await this.exited;
    }
  }
}

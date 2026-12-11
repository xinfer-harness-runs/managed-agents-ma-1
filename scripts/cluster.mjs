// `pnpm start:cluster` (R52): copies of the server and the proxy in front of them, without Docker, against
// DATABASE_URL, with the proxy on PORT. CLUSTER_COPIES sets the number of copies (2). The copies run the built
// server in dist/, or the TypeScript sources when CLUSTER_SOURCE=1 (as the tests do).
// Each copy is announced as a line "copy <name> pid <pid> port <port>", so tests can stop or freeze one.
import { spawn } from "node:child_process";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const env = process.env;
const count = Number(env.CLUSTER_COPIES ?? 2);
const port = Number(env.PORT ?? 8080);
const fromSource = env.CLUSTER_SOURCE === "1";
if (!env.DATABASE_URL) console.warn("DATABASE_URL is not set: each copy keeps its own tables in memory.");

const run = (what) =>
  fromSource ? [process.execPath, ["--import", "tsx", "src/" + what + "/main.ts"]] : [process.execPath, ["dist/" + what + "/main.js"]];

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const p = srv.address().port;
      srv.close(() => resolve(p));
    });
  });
}

const children = [];
function start(label, [cmd, args], extra) {
  const child = spawn(cmd, args, { cwd: root, env: { ...env, ...extra }, stdio: ["ignore", "pipe", "pipe"] });
  const prefix = (d) => String(d).replace(/^(?=.)/gm, "[" + label + "] ");
  child.stdout.on("data", (d) => process.stdout.write(prefix(d)));
  child.stderr.on("data", (d) => process.stderr.write(prefix(d)));
  child.on("exit", (code, signal) => console.log("[" + label + "] exited (" + (signal ?? code) + ")"));
  children.push(child);
  return child;
}

const upstreams = [];
for (let i = 1; i <= count; i++) {
  const p = await freePort();
  const name = os.hostname() + "-" + i;
  const child = start(name, run("server"), { PORT: String(p), COPY_NAME: name, COPY_ADDRESS: "http://127.0.0.1:" + p });
  console.log("copy " + name + " pid " + child.pid + " port " + p);
  upstreams.push("127.0.0.1:" + p);
}
start("proxy", run("proxy"), { PORT: String(port), UPSTREAMS: upstreams.join(",") });
console.log("proxy on port " + port);

let stopping = false;
function stop() {
  if (stopping) return;
  stopping = true;
  for (const c of children) if (c.exitCode === null) c.kill("SIGTERM");
  setTimeout(() => {
    for (const c of children) if (c.exitCode === null) c.kill("SIGKILL");
    process.exit(0);
  }, 11000).unref();
  Promise.all(children.map((c) => (c.exitCode !== null ? null : new Promise((r) => c.once("exit", r))))).then(() => process.exit(0));
}
process.on("SIGTERM", stop);
process.on("SIGINT", stop);

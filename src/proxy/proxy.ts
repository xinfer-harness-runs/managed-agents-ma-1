import http from "node:http";
import net from "node:net";
import dns from "node:dns/promises";
import type { Duplex } from "node:stream";
import type { AddressInfo } from "node:net";

/**
 * The proxy in front of the copies (R51, R52): one port for the web app, the HTTP interfaces, the seat protocol and
 * room voice. It finds the copies (a fixed list, or every address of a DNS name, as Docker gives the replicas of a
 * service), asks each for /health every second, and sends each request and connection to a copy that answers 200.
 * A connection with `copy=<name>` goes to the copy of that name (section 4.2).
 */

export interface ProxyOptions {
  port: number;
  /** The copies, as "host:port"; or "dns:<name>:<port>" for every address of a DNS name. */
  upstreams: string[];
  checkMs?: number;
  /** A copy that misses this many checks in a row is lost: its connections close, so pages reconnect (R72). */
  lostAfter?: number;
}

export interface RunningProxy {
  url: string;
  port: number;
  close(): Promise<void>;
}

interface Upstream {
  host: string;
  port: number;
  /** The copy's name, from its /health. */
  name: string | null;
  healthy: boolean;
  misses: number;
  sockets: Set<net.Socket>;
}

const CONNECT_TIMEOUT_MS = 2000;
const CHECK_TIMEOUT_MS = 1000;
const HOP_BY_HOP = new Set(["connection", "keep-alive", "transfer-encoding", "upgrade", "proxy-connection", "te", "trailer"]);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function resolveUpstreams(specs: string[]): Promise<{ host: string; port: number }[]> {
  const out: { host: string; port: number }[] = [];
  for (const spec of specs) {
    const dnsSpec = /^dns:(.+):(\d+)$/.exec(spec);
    if (dnsSpec) {
      try {
        const found = await dns.lookup(dnsSpec[1], { all: true, family: 4 });
        for (const a of found) out.push({ host: a.address, port: Number(dnsSpec[2]) });
      } catch {
        // No copy yet.
      }
      continue;
    }
    const m = /^(.+):(\d+)$/.exec(spec);
    if (m) out.push({ host: m[1], port: Number(m[2]) });
  }
  return out;
}

function check(u: Upstream): Promise<{ status: number; copy: string | null } | null> {
  return new Promise((resolve) => {
    const req = http.get({ host: u.host, port: u.port, path: "/health", timeout: CHECK_TIMEOUT_MS, agent: false }, (res) => {
      let text = "";
      res.setEncoding("utf8");
      res.on("data", (d) => (text += d));
      res.on("end", () => {
        let copy: string | null = null;
        try {
          copy = JSON.parse(text).copy ?? null;
        } catch {
          // Not JSON.
        }
        resolve({ status: res.statusCode ?? 0, copy });
      });
      res.on("error", () => resolve(null));
    });
    req.on("timeout", () => req.destroy());
    req.on("error", () => resolve(null));
  });
}

export async function startProxy(opts: ProxyOptions): Promise<RunningProxy> {
  const upstreams = new Map<string, Upstream>();
  const lostAfter = opts.lostAfter ?? 2;
  let next = 0;
  let checking: Promise<void> | null = null;

  function lose(u: Upstream) {
    for (const s of u.sockets) s.destroy();
    u.sockets.clear();
  }

  async function checkAll() {
    const found = await resolveUpstreams(opts.upstreams);
    const keys = new Set(found.map((f) => f.host + ":" + f.port));
    for (const [key, u] of upstreams) {
      if (keys.has(key)) continue;
      // A copy scaled down or removed.
      lose(u);
      upstreams.delete(key);
    }
    for (const f of found) {
      const key = f.host + ":" + f.port;
      if (!upstreams.has(key)) upstreams.set(key, { ...f, name: null, healthy: false, misses: 0, sockets: new Set() });
    }
    await Promise.all(
      [...upstreams.values()].map(async (u) => {
        const r = await check(u);
        if (r) {
          u.misses = 0;
          u.name = r.copy ?? u.name;
          u.healthy = r.status === 200;
        } else {
          u.healthy = false;
          u.misses += 1;
          if (u.misses >= lostAfter) lose(u);
        }
      }),
    );
  }

  function checkNow(): Promise<void> {
    checking ??= checkAll()
      .catch((err) => console.error("proxy check:", err.message))
      .finally(() => (checking = null));
    return checking;
  }

  /** The copies to try for a request, in order: the named copy first, then the others, taking turns. */
  async function candidates(copy: string | null): Promise<Upstream[]> {
    let healthy = [...upstreams.values()].filter((u) => u.healthy);
    if (healthy.length === 0) {
      await checkNow();
      healthy = [...upstreams.values()].filter((u) => u.healthy);
    }
    const start = next++ % Math.max(1, healthy.length);
    const order = [...healthy.slice(start), ...healthy.slice(0, start)];
    const named = copy ? order.find((u) => u.name === copy) : undefined;
    return named ? [named, ...order.filter((u) => u !== named)] : order;
  }

  function readBody(req: http.IncomingMessage): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => resolve(Buffer.concat(chunks)));
      req.on("error", reject);
    });
  }

  /** Sends one request to one copy. Null when the copy can't be reached or says it is stopping. */
  function send(u: Upstream, req: http.IncomingMessage, body: Buffer): Promise<http.IncomingMessage | null> {
    const headers: http.OutgoingHttpHeaders = {};
    for (const [k, v] of Object.entries(req.headers)) if (!HOP_BY_HOP.has(k)) headers[k] = v;
    headers["content-length"] = String(body.length);
    headers["x-forwarded-for"] = req.socket.remoteAddress ?? "";
    return new Promise((resolve) => {
      const out = http.request({ host: u.host, port: u.port, method: req.method, path: req.url, headers, agent }, (res) => {
        if (res.statusCode === 503 && res.headers["x-guandan-stopping"]) {
          u.healthy = false;
          res.resume();
          return resolve(null);
        }
        resolve(res);
      });
      const timer = setTimeout(() => out.destroy(new Error("connect timeout")), CONNECT_TIMEOUT_MS);
      out.on("socket", (s) => (s.connecting ? s.once("connect", () => clearTimeout(timer)) : clearTimeout(timer)));
      out.on("response", () => clearTimeout(timer));
      out.on("error", () => {
        clearTimeout(timer);
        u.healthy = false;
        resolve(null);
      });
      out.end(body);
    });
  }

  const agent = new http.Agent({ keepAlive: true, maxSockets: 256 });

  const server = http.createServer(async (req, res) => {
    try {
      const body = await readBody(req);
      for (const u of await candidates(null)) {
        const up = await send(u, req, body);
        if (!up) continue;
        const headers: http.OutgoingHttpHeaders = {};
        for (const [k, v] of Object.entries(up.headers)) if (!HOP_BY_HOP.has(k)) headers[k] = v;
        res.writeHead(up.statusCode ?? 502, headers);
        up.pipe(res);
        return;
      }
      res.writeHead(503, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: false, error: "unavailable", message: "No server is ready. Try again shortly." }));
    } catch {
      res.destroy();
    }
  });

  /** Opens a connection to a copy and sends it the upgrade. The copy's answer decides: 503 tries the next copy. */
  function tryUpgrade(u: Upstream, req: http.IncomingMessage, head: Buffer): Promise<{ up: net.Socket; first: Buffer } | null> {
    return new Promise((resolve) => {
      const up = net.connect({ host: u.host, port: u.port });
      let got = Buffer.alloc(0);
      const fail = () => {
        clearTimeout(timer);
        up.destroy();
        resolve(null);
      };
      const timer = setTimeout(fail, CONNECT_TIMEOUT_MS * 3);
      up.on("error", () => {
        u.healthy = false;
        fail();
      });
      up.on("close", fail);
      up.once("connect", () => {
        let text = req.method + " " + req.url + " HTTP/1.1\r\n";
        for (let i = 0; i < req.rawHeaders.length; i += 2) text += req.rawHeaders[i] + ": " + req.rawHeaders[i + 1] + "\r\n";
        up.write(text + "x-forwarded-for: " + (req.socket.remoteAddress ?? "") + "\r\n\r\n");
        if (head.length) up.write(head);
      });
      const onData = (d: Buffer) => {
        got = Buffer.concat([got, d]);
        const end = got.indexOf("\r\n\r\n");
        if (end < 0) return;
        up.off("data", onData);
        up.off("close", fail);
        clearTimeout(timer);
        const status = Number(/^HTTP\/1\.1 (\d+)/.exec(got.subarray(0, end).toString("latin1"))?.[1] ?? 0);
        if (status === 503) {
          up.destroy();
          return resolve(null);
        }
        up.pause();
        resolve({ up, first: got });
      };
      up.on("data", onData);
    });
  }

  server.on("upgrade", async (req: http.IncomingMessage, socket: Duplex, head: Buffer) => {
    socket.on("error", () => socket.destroy());
    const copy = new URL(req.url ?? "/", "http://proxy").searchParams.get("copy");
    for (const u of await candidates(copy)) {
      if (socket.destroyed) return;
      const got = await tryUpgrade(u, req, head);
      if (!got) continue;
      const { up, first } = got;
      up.removeAllListeners("error");
      up.on("error", () => socket.destroy());
      up.on("close", () => socket.destroy());
      socket.on("close", () => up.destroy());
      u.sockets.add(up);
      up.on("close", () => u.sockets.delete(up));
      up.setNoDelay(true);
      socket.write(first);
      up.pipe(socket);
      socket.pipe(up);
      up.resume();
      return;
    }
    socket.end("HTTP/1.1 503 Service Unavailable\r\nconnection: close\r\ncontent-length: 0\r\n\r\n");
  });

  let stopped = false;
  void (async () => {
    while (!stopped) {
      await checkNow();
      await sleep(opts.checkMs ?? 1000);
    }
  })();
  await checkNow();
  await new Promise<void>((resolve) => server.listen(opts.port, resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    url: "http://localhost:" + port,
    port,
    close: async () => {
      stopped = true;
      for (const u of upstreams.values()) lose(u);
      agent.destroy();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

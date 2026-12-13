import { describe, it, expect, afterAll, beforeAll } from "vitest";
import http from "node:http";
import { WebSocketServer } from "ws";
import type { AddressInfo } from "node:net";
import { startProxy, type RunningProxy } from "../../src/proxy/proxy.js";
import { startServer, type RunningServer } from "../../src/server/app.js";
import { freshDatabaseUrl } from "./db.js";
import { QUIET } from "./server.js";
import { SeatClient, createTable, post } from "./client.js";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A stand-in copy whose /health can be made to hang, as a frozen copy's does. */
async function fakeCopy(name: string) {
  const state = { frozen: false, stopping: false, upgrades: 0 };
  const server = http.createServer((req, res) => {
    if (state.frozen) return;
    if (state.stopping) {
      res.writeHead(503, { "x-guandan-stopping": "1" });
      return res.end(JSON.stringify({ ok: false, copy: name }));
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(req.url === "/health" ? { ok: true, copy: name } : { copy: name, url: req.url }));
  });
  const wss = new WebSocketServer({ noServer: true });
  server.on("upgrade", (req, socket, head) => {
    if (state.stopping) return socket.end("HTTP/1.1 503 Service Unavailable\r\ncontent-length: 0\r\n\r\n");
    state.upgrades += 1;
    wss.handleUpgrade(req, socket, head, (ws) => ws.send(JSON.stringify({ type: "hello", copy: name })));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as AddressInfo).port;
  return {
    state,
    address: "127.0.0.1:" + port,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

describe("the proxy in front of the copies (R51, R52)", () => {
  let x: Awaited<ReturnType<typeof fakeCopy>>;
  let y: Awaited<ReturnType<typeof fakeCopy>>;
  let proxy: RunningProxy;
  beforeAll(async () => {
    [x, y] = await Promise.all([fakeCopy("x"), fakeCopy("y")]);
    proxy = await startProxy({ port: 0, upstreams: [x.address, y.address], checkMs: 100, lostAfter: 3 });
  });
  afterAll(async () => {
    await proxy.close();
    x.close();
    y.close();
  });

  const copyOf = async (path: string, init?: RequestInit) => (await (await fetch(proxy.url + path, init)).json()).copy;

  it("sends requests to every copy in turn, with their paths and bodies", async () => {
    const seen = new Set<string>();
    for (let i = 0; i < 4; i++) seen.add(await copyOf("/api/anything?i=" + i, { method: "POST", body: "{}" }));
    expect([...seen].sort()).toEqual(["x", "y"]);
    expect((await (await fetch(proxy.url + "/a/b?c=1")).json()).url).toBe("/a/b?c=1");
  });

  it("sends a WebSocket with copy=<name> to that copy", async () => {
    for (const name of ["x", "y", "y", "x"]) {
      const c = await SeatClient.connect(proxy.url, "tok", "&copy=" + name);
      expect((await c.next()).copy).toBe(name);
      c.close();
    }
  });

  it("skips a stopping copy, for requests and for new connections", async () => {
    y.state.stopping = true;
    for (let i = 0; i < 4; i++) expect(await copyOf("/api/x", { method: "POST", body: "{}" })).toBe("x");
    for (let i = 0; i < 3; i++) {
      const c = await SeatClient.connect(proxy.url, "tok");
      expect((await c.next()).copy).toBe("x");
      c.close();
    }
    y.state.stopping = false;
    await sleep(300);
  });

  it("closes the connections to a copy that stops answering, so pages reconnect (R72)", async () => {
    const c = await SeatClient.connect(proxy.url, "tok", "&copy=y");
    expect((await c.next()).copy).toBe("y");
    y.state.frozen = true;
    expect(await c.waitClosed(5000)).not.toBeNull();
    for (let i = 0; i < 3; i++) expect(await copyOf("/api/x")).toBe("x");
    y.state.frozen = false;
  });
});

describe("the proxy in front of real copies", () => {
  let a: RunningServer;
  let b: RunningServer;
  let proxy: RunningProxy;
  beforeAll(async () => {
    const db = await freshDatabaseUrl();
    const opts = { port: 0, testMode: true, databaseUrl: db, fixedLoad: QUIET, leaseMs: 1500, beatMs: 200 };
    a = await startServer({ ...opts, copyName: "a" });
    b = await startServer({ ...opts, copyName: "b" });
    proxy = await startProxy({ port: 0, upstreams: [a.url.replace("http://localhost", "127.0.0.1"), b.url.replace("http://localhost", "127.0.0.1")], checkMs: 200 });
  });
  afterAll(async () => {
    await proxy.close();
    await Promise.all([a.close(), b.close()]);
  });

  it("answers /health with a copy's, and seats play through it", async () => {
    const h = await (await fetch(proxy.url + "/health")).json();
    expect(["a", "b"]).toContain(h.copy);
    const t = await createTable(proxy.url, { seats: ["open", "open", "bot", "bot"] });
    const seats = await Promise.all([0, 1].map((i) => SeatClient.connect(proxy.url, t.seatTokens[i]!)));
    await Promise.all(seats.map((s) => s.nextState()));
    expect((await post(proxy.url, "/test/tables/" + t.tableId + "/start")).status).toBe(200);
    await Promise.all(seats.map((s) => s.nextState((m) => m.phase === "play")));
    seats.forEach((s) => s.close());
  });

  it("carries many WebSocket connections at once (R74)", async () => {
    const t = await createTable(proxy.url, { seats: ["open", "open", "open", "open"] });
    const many = await Promise.all(Array.from({ length: 200 }, (_, i) => SeatClient.connect(proxy.url, i % 2 ? t.seatTokens[0]! + "x" : "nope" + i)));
    const closed = await Promise.all(many.map((c) => c.waitClosed()));
    expect(closed.every((c) => c?.code === 4004)).toBe(true);
  });
});

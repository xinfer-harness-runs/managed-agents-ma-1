import http from "node:http";
import os from "node:os";
import type net from "node:net";
import type { Duplex } from "node:stream";
import fs from "node:fs/promises";
import nodePath from "node:path";
import type { AddressInfo } from "node:net";
import { isFullDeck } from "../rules/cards.js";
import { parseRank } from "../rules/cards.js";
import { MemoryStore } from "./store.js";
import { PgStore } from "./pgstore.js";
import { CLOSE_RESTART, LEASE_MS, TableService, type CreateTable, type Conn, type Place, type Runtime } from "./tables.js";
import { Cluster } from "./cluster.js";
import { LoadMeter } from "./load.js";
import { HOP_HEADER, forwardRequest, pipeUpgrade } from "./relay.js";
import { WebSocketServer, type WebSocket } from "ws";
import { HttpError, badRequest, bearer, readJson, readRaw, sendJson } from "./http.js";
import { AccountService } from "./accounts.js";
import { Lobby } from "./lobby.js";
import { makeModel } from "./ai.js";
import { TestMailer, makeMailer, type EmailSettings } from "./mail.js";
import type { TurnstileSettings } from "./turnstile.js";
import { hasRoomVoice, type User } from "./store.js";
import { VoiceRelay, type VoiceConn } from "./voice.js";

/** One call of the HTTP interfaces under /api/. */
interface Route {
  method: string;
  pattern: RegExp;
  /** Needs a sign-in token (section 4.4). */
  auth: boolean;
  run(ctx: { req: http.IncomingMessage; user: User; params: string[] }): Promise<{ status: number; body: unknown }>;
}

export interface ServerOptions {
  port: number;
  testMode: boolean;
  /** Folder of the built web app; when missing, no pages are served. */
  webDir?: string;
  /** The Postgres database (R33). Without one, everything is kept in memory. */
  databaseUrl?: string;
  /** The email provider (section 4.1); none when missing. */
  email?: EmailSettings;
  /** Cloudflare Turnstile (R38); off when missing. */
  turnstile?: TurnstileSettings;
  /** The time, in ms since the epoch; tests move it. */
  clock?: () => number;
  /** The address the product is served at, for links in emails (`PUBLIC_URL`). */
  publicUrl?: string;
  /** `AI_MODEL`: the model AI players use (R40, R41); `fake` when missing. */
  aiModel?: string;
  /** `ANTHROPIC_API_KEY`, for the adapter for Anthropic's Messages API. */
  anthropicApiKey?: string;
  pingIntervalMs?: number;
  deadAfterMs?: number;
  /** This copy's name (R63); the host name when missing. */
  copyName?: string;
  /** Where the other copies reach this one; this machine's address and the port when missing. */
  copyAddress?: string;
  /** How long a heartbeat holds a copy's tables (R67). */
  leaseMs?: number;
  /** How often a copy writes its heartbeat. */
  beatMs?: number;
  /** A load to report instead of the measured one, for tests that share a busy machine. */
  fixedLoad?: { cpu: number; memory: number };
}

export interface RunningServer {
  url: string;
  port: number;
  /** Stops at once. */
  close(): Promise<void>;
  /** Stops as on SIGTERM: answers 503 at /health, closes the seat connections, finishes the work under way. */
  drain(): Promise<void>;
}

/** R48: a ping on each seat connection at least every 30 seconds; one that answers none for 60 seconds is closed. */
export const PING_INTERVAL_MS = 15_000;
export const DEAD_AFTER_MS = 60_000;
/** A connection that stops reading is closed once this much waits to be sent to it, so it holds up nothing. */
const MAX_BUFFERED = 4 * 1024 * 1024;
/** Voice for a page that reads too slowly is dropped rather than queued: it is live. */
const MAX_VOICE_BUFFERED = 64 * 1024;
/** On SIGTERM, how long /health answers 503 before the server stops listening. */
const DRAIN_GRACE_MS = 1000;
/** How long a copy holds a request or a seat connection for a table whose copy can't be reached (R67). */
const HOLD_MS = 15_000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** This machine's address that other machines reach, such as a container's address in its network. */
function machineAddress(): string {
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list ?? []) if (a.family === "IPv4" && !a.internal) return a.address;
  }
  return "127.0.0.1";
}

/** Requests that make a table, which go to a copy that isn't busy (R64). */
const CREATE = /^\/(?:api\/tables|api\/bot-tables|test\/tables)$/;
/** Requests about one table, which its copy serves. */
const ONE_TABLE = /^\/(?:api\/tables\/([^/]+)(?:\/.*)?|test\/tables\/([^/]+)\/(?:deck|start|state))$/;


const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".json": "application/json",
};

/** Serves a file of the web app, or its index.html for the app's pages. */
async function serveWeb(webDir: string, urlPath: string, res: http.ServerResponse): Promise<boolean> {
  const root = nodePath.resolve(webDir);
  const file = nodePath.resolve(root, "." + decodeURIComponent(urlPath));
  const inside = file.startsWith(root + nodePath.sep);
  const candidates = inside && nodePath.extname(file) ? [file] : [nodePath.join(root, "index.html")];
  for (const f of candidates) {
    try {
      const body = await fs.readFile(f);
      const immutable = f.includes(nodePath.sep + "assets" + nodePath.sep);
      res.writeHead(200, {
        "content-type": TYPES[nodePath.extname(f)] ?? "application/octet-stream",
        "cache-control": immutable ? "public, max-age=31536000, immutable" : "no-cache",
      });
      res.end(body);
      return true;
    } catch {
      // Not there.
    }
  }
  return false;
}

function parseDeck(deck: unknown): string[] {
  if (!Array.isArray(deck) || !isFullDeck(deck as string[])) throw badRequest("deck must be 108 card codes: two decks.");
  return deck as string[];
}

function parseLevel(level: unknown): number {
  const rank = typeof level === "string" ? parseRank(level) : null;
  if (rank === null) throw badRequest("A level is a rank from 2 to A.");
  return rank;
}

function isSeat(n: unknown): n is number {
  return Number.isInteger(n) && (n as number) >= 0 && (n as number) <= 3;
}

/** The body of POST /test/tables (section 4.3). */
function parseTestTable(body: Record<string, unknown>): CreateTable {
  const seats = body.seats;
  if (!Array.isArray(seats) || seats.length !== 4) throw badRequest("seats must have four entries.");
  const opts: CreateTable = {
    test: true,
    seats: seats.map((s) => {
      if (s === "open" || s === "bot" || s === "model") return { kind: s };
      if (typeof s === "object" && s !== null && typeof (s as { userId?: unknown }).userId === "string") {
        return { kind: "user" as const, userId: (s as { userId: string }).userId };
      }
      throw badRequest("A seat is \"open\", \"bot\", \"model\" or {\"userId\"}.");
    }),
  };
  if (body.levels !== undefined) {
    if (!Array.isArray(body.levels) || body.levels.length !== 2) throw badRequest("levels must have two ranks.");
    opts.levels = [parseLevel(body.levels[0]), parseLevel(body.levels[1])];
  }
  if (body.levelTeam !== undefined) {
    if (body.levelTeam !== 0 && body.levelTeam !== 1) throw badRequest("levelTeam is 0 or 1.");
    opts.levelTeam = body.levelTeam;
  }
  if (body.deck !== undefined) opts.deck = parseDeck(body.deck);
  if (body.firstLeader !== undefined) {
    if (!isSeat(body.firstLeader)) throw badRequest("firstLeader is a seat from 0 to 3.");
    opts.firstLeader = body.firstLeader;
  }
  if (body.clockSeconds !== undefined) {
    if (typeof body.clockSeconds !== "number" || !(body.clockSeconds > 0)) throw badRequest("clockSeconds must be positive.");
    opts.clockSeconds = body.clockSeconds;
  }
  if (body.botDelayMs !== undefined) {
    if (typeof body.botDelayMs !== "number" || body.botDelayMs < 0) throw badRequest("botDelayMs must be 0 or more.");
    opts.botDelayMs = body.botDelayMs;
  }
  if (body.aiModel !== undefined) {
    if (typeof body.aiModel !== "string") throw badRequest("aiModel must be a string.");
    opts.aiModel = body.aiModel;
  }
  return opts;
}

export async function startServer(opts: ServerOptions): Promise<RunningServer> {
  const store = opts.databaseUrl ? await PgStore.open(opts.databaseUrl) : new MemoryStore();
  const copy = opts.copyName ?? os.hostname();
  const leaseMs = opts.leaseMs ?? LEASE_MS;
  const tables = new TableService(store, {
    aiModel: opts.aiModel,
    models: (name) => makeModel(name, { apiKey: opts.anthropicApiKey }),
    copy,
    leaseMs,
    onLost: (id) => voice.closeRoom(id, CLOSE_RESTART),
  });
  const meter = new LoadMeter();
  if (opts.fixedLoad) meter.override(opts.fixedLoad);
  let cluster: Cluster | null = null;
  let ready = false;
  const mailer = opts.email ? makeMailer(opts.email, store) : null;
  const accounts = new AccountService(store, { mailer, turnstile: opts.turnstile ?? null, clock: opts.clock ?? Date.now });
  const ok = { status: 200, body: { ok: true } };
  const clock = opts.clock ?? Date.now;
  const lobby = new Lobby(tables, store, { mailer, turnstile: opts.turnstile ?? null, clock, publicUrl: opts.publicUrl });
  const tablePath = (rest: string) => new RegExp("^/api/tables/([^/]+)" + rest + "$");
  const routes: Route[] = [
    { method: "POST", pattern: /^\/api\/signup$/, auth: false, run: async ({ req }) => ({ status: 201, body: await accounts.signup(await readJson(req)) }) },
    { method: "POST", pattern: /^\/api\/signin$/, auth: false, run: async ({ req }) => ({ status: 200, body: await accounts.signin(await readJson(req)) }) },
    { method: "POST", pattern: /^\/api\/signup\/confirm$/, auth: false, run: async ({ req }) => (await accounts.confirm(await readJson(req)), ok) },
    { method: "POST", pattern: /^\/api\/password\/forgot$/, auth: false, run: async ({ req }) => (await accounts.forgot(await readJson(req)), ok) },
    { method: "POST", pattern: /^\/api\/password\/reset$/, auth: false, run: async ({ req }) => (await accounts.reset(await readJson(req)), ok) },
    {
      method: "GET",
      pattern: /^\/api\/config$/,
      auth: false,
      run: async () => ({ status: 200, body: { email: mailer !== null, turnstileSiteKey: opts.turnstile?.siteKey ?? null } }),
    },
    { method: "GET", pattern: /^\/api\/users\/([^/]+)$/, auth: true, run: async ({ params }) => ({ status: 200, body: await accounts.publicUser(params[0]) }) },
    {
      method: "POST",
      pattern: /^\/api\/bot-tables$/,
      auth: true,
      run: async ({ user }) => {
        const created = await tables.create({
          seats: [{ kind: "user", userId: user.id, name: user.displayName }, { kind: "bot" }, { kind: "bot" }, { kind: "bot" }],
        });
        return { status: 201, body: { tableId: created.tableId, matchId: created.matchId, seat: 0, seatToken: created.seatTokens[0] } };
      },
    },
    { method: "POST", pattern: /^\/api\/tables$/, auth: true, run: async ({ req, user }) => ({ status: 201, body: await lobby.create(user, await readJson(req)) }) },
    { method: "GET", pattern: tablePath(""), auth: true, run: async ({ user, params }) => ({ status: 200, body: await lobby.view(user, params[0]) }) },
    {
      method: "POST",
      pattern: tablePath("/invite"),
      auth: true,
      run: async ({ req, user, params }) => (await lobby.invite(user, params[0], await readJson(req), req), ok),
    },
    { method: "POST", pattern: tablePath("/join"), auth: true, run: async ({ user, params }) => ({ status: 200, body: await lobby.join(user, params[0]) }) },
    {
      method: "POST",
      pattern: tablePath("/seats/([^/]+)/ai"),
      auth: true,
      run: async ({ req, user, params }) => (await lobby.fillSeat(user, params[0], params[1], await readJson(req)), ok),
    },
    { method: "POST", pattern: tablePath("/start"), auth: true, run: async ({ user, params }) => ({ status: 200, body: await lobby.start(user, params[0]) }) },
    {
      method: "GET",
      pattern: /^\/api\/matches\/([^/]+)$/,
      auth: true,
      run: async ({ params }) => {
        const m = await store.getMatch(params[0]);
        if (!m) throw new HttpError(404, "notFound", "No such match.");
        return { status: 200, body: m };
      },
    },
    { method: "GET", pattern: /^\/api\/invitations$/, auth: true, run: async ({ user }) => ({ status: 200, body: await lobby.invitations(user) }) },
  ];

  async function route(req: http.IncomingMessage, res: http.ServerResponse) {
    const url = new URL(req.url ?? "/", "http://localhost");
    const path = url.pathname;
    const method = req.method ?? "GET";
    if (path === "/health" && method === "GET") {
      if (draining || !ready) return sendJson(res, 503, { ok: false, copy, error: draining ? "stopping" : "starting" });
      return sendJson(res, 200, { ok: true, copy, cpu: meter.cpu(), memory: meter.memory(), tables: tables.count() });
    }
    if (draining || !ready) {
      res.setHeader("x-guandan-stopping", "1");
      return sendJson(res, 503, { error: "unavailable", message: "This server is stopping. Try again." });
    }
    if (path.startsWith("/test/") && !opts.testMode) return sendJson(res, 404, { error: "notFound" });
    const hop = req.headers[HOP_HEADER] !== undefined;

    // A table's requests go to the copy that runs it (R50).
    const one = ONE_TABLE.exec(path);
    if (one && (await passOn(decodeURIComponent(one[1] ?? one[2]), req, res, hop))) return;
    // A new table goes to a copy that isn't busy (R64, R65).
    if (method === "POST" && CREATE.test(path) && !hop) {
      const target = await cluster!.place();
      if (!target) {
        return sendJson(res, 503, { error: "busy", message: "Every server is busy. Try again shortly." });
      }
      if (target.name !== copy && (await forwardRequest(req, res, target.address, await readRaw(req)))) {
        cluster!.placed(target.name);
        return;
      }
    }

    if (path.startsWith("/test/")) {
      const where = /^\/test\/tables\/([^/]+)$/.exec(path);
      if (where && method === "GET") {
        const place = await tables.place(decodeURIComponent(where[1]));
        if (!place) return sendJson(res, 404, { error: "notFound" });
        return sendJson(res, 200, { copy: "here" in place ? copy : place.owner });
      }
      if (path === "/test/load" && method === "POST") {
        const body = await readJson(req);
        const load = typeof body.cpu === "number" && typeof body.memory === "number" ? { cpu: body.cpu, memory: body.memory } : null;
        meter.override(load);
        await cluster!.beat();
        return sendJson(res, 200, { ok: true });
      }
      if (path === "/test/tables" && method === "POST") {
        const created = await tables.create(parseTestTable(await readJson(req)));
        return sendJson(res, 200, created);
      }
      if (path === "/test/emails" && method === "GET" && mailer instanceof TestMailer) {
        return sendJson(res, 200, await mailer.to(url.searchParams.get("to") ?? ""));
      }
      const peek = /^\/test\/tables\/([^/]+)\/state$/.exec(path);
      if (peek && method === "GET") {
        const state = await tables.peek(decodeURIComponent(peek[1]));
        return state ? sendJson(res, 200, state) : sendJson(res, 404, { error: "notFound" });
      }
      const m = /^\/test\/tables\/([^/]+)\/(deck|start)$/.exec(path);
      if (m && method === "POST") {
        const id = decodeURIComponent(m[1]);
        const body = await readJson(req);
        const result = m[2] === "deck" ? await tables.setDeck(id, parseDeck(body.deck)) : await tables.start(id);
        const status = { ok: 200, notFound: 404, conflict: 409 }[result];
        return sendJson(res, status, result === "ok" ? { ok: true } : { error: result });
      }
      return sendJson(res, 404, { error: "notFound" });
    }

    if (path.startsWith("/api/")) {
      for (const r of routes) {
        const m = r.method === method ? r.pattern.exec(path) : null;
        if (!m) continue;
        const user = r.auth ? await accounts.auth(bearer(req)) : null;
        const result = await r.run({ req, user: user!, params: m.slice(1).map(decodeURIComponent) });
        return sendJson(res, result.status, result.body);
      }
      return sendJson(res, 404, { error: "notFound" });
    }

    if (opts.webDir && method === "GET" && !path.startsWith("/api/") && (await serveWeb(opts.webDir, path, res))) return;
    sendJson(res, 404, { error: "notFound" });
  }

  /**
   * Passes a request about a table on to the copy that runs it. When that copy can't be reached, waits until it
   * can, or until this copy takes the table. False when this copy runs the table, or it is unknown.
   */
  async function passOn(id: string, req: http.IncomingMessage, res: http.ServerResponse, hop: boolean): Promise<boolean> {
    const until = Date.now() + HOLD_MS;
    for (;;) {
      const place = await tables.place(id);
      if (!place || "here" in place) return false;
      if (place.address && !hop && (await forwardRequest(req, res, place.address, await readRaw(req)))) return true;
      if (Date.now() > until) {
        sendJson(res, 503, { error: "unavailable", message: "The table's server can't be reached. Try again." });
        return true;
      }
      await sleep(500);
    }
  }

  const server = http.createServer((req, res) => {
    route(req, res).catch((err) => {
      if (err instanceof HttpError) return sendJson(res, err.status, { error: err.code, message: err.message });
      console.error(err);
      if (!res.headersSent) sendJson(res, 500, { error: "internal" });
    });
  });
  const wss = new WebSocketServer({ noServer: true });
  /** Connections passed on to other copies, by the copy, so they close when that copy is lost (R72). */
  const piped = new Map<string, Set<net.Socket>>();
  server.on("upgrade", (req, socket, head) => {
    upgrade(req, socket, head).catch((err) => {
      console.error(err);
      socket.destroy();
    });
  });

  /**
   * A seat's connection (section 4.2) or a page's voice may reach any copy (R50). The copy that runs the table serves
   * it; another copy passes it on. When the table's copy can't be reached, this copy holds the connection until it
   * takes the table or the copy answers again (R67).
   */
  async function upgrade(req: http.IncomingMessage, socket: Duplex, head: Buffer) {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (url.pathname !== "/ws" && url.pathname !== "/voice") return socket.destroy();
    if (draining || !ready) {
      return socket.end("HTTP/1.1 503 Service Unavailable\r\nconnection: close\r\ncontent-length: 0\r\n\r\n");
    }
    const token = url.searchParams.get("token") ?? "";
    const found = await tables.findToken(token);
    let place: Place = found ? await tables.place(found.tableId) : null;
    if (found && place && !("here" in place) && place.address && req.headers[HOP_HEADER] === undefined) {
      const up = await pipeUpgrade(req, socket, head, place.address);
      if (up) {
        const owner = place.owner;
        if (!piped.has(owner)) piped.set(owner, new Set());
        piped.get(owner)!.add(up);
        up.on("close", () => piped.get(owner)?.delete(up));
        return;
      }
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      let closed = false;
      ws.on("close", () => (closed = true));
      const where = (async (): Promise<{ rt: Runtime; seat: number } | null> => {
        const until = Date.now() + HOLD_MS;
        while (found && place && !("here" in place)) {
          if (closed) return null;
          if (Date.now() > until || draining) {
            ws.close(CLOSE_RESTART, "try again");
            return null;
          }
          await sleep(500);
          place = await tables.place(found.tableId);
        }
        if (!found || !place || !("here" in place)) {
          ws.close(4004, "unknown token");
          return null;
        }
        return { rt: place.here, seat: found.seat };
      })();
      if (url.pathname === "/ws") onSeatSocket(ws, where);
      else onVoiceSocket(ws, where);
    });
  }

  const voice = new VoiceRelay();
  /** Room voice (R56): a page at a table with room voice sends and gets voice packets on /voice?token=<seatToken>. */
  function onVoiceSocket(ws: WebSocket, where: Promise<{ rt: Runtime; seat: number } | null>) {
    const heard = () => lastHeard.set(ws, Date.now());
    heard();
    ws.on("pong", heard);
    const conn: VoiceConn = {
      send: (data) => {
        if (ws.readyState === ws.OPEN && ws.bufferedAmount < MAX_VOICE_BUFFERED) ws.send(data, { binary: true });
      },
      close: (code, reason) => ws.close(code, reason),
    };
    let joined = false;
    let closed = false;
    ws.on("close", () => {
      closed = true;
      voice.leave(conn);
    });
    ws.on("message", (data, isBinary) => {
      heard();
      if (joined && isBinary) voice.relay(conn, data as Buffer);
    });
    where.then((found) => {
      if (closed || !found) return;
      const rec = found.rt.rec;
      // Only people on the web pages speak: bots, AI players and test tables have no room voice (R61).
      if (!hasRoomVoice(rec) || rec.seats[found.seat].kind !== "user") return ws.close(4003, "no room voice");
      voice.join(conn, rec.id, found.seat);
      joined = true;
      ws.send(JSON.stringify({ type: "voice", seat: found.seat }));
    });
  }

  const lastHeard = new WeakMap<WebSocket, number>();
  const pinger = setInterval(() => {
    const now = Date.now();
    for (const ws of wss.clients) {
      if (now - (lastHeard.get(ws) ?? now) > (opts.deadAfterMs ?? DEAD_AFTER_MS)) ws.terminate();
      else ws.ping();
    }
  }, opts.pingIntervalMs ?? PING_INTERVAL_MS);

  function onSeatSocket(ws: WebSocket, where: Promise<{ rt: Runtime; seat: number } | null>) {
    const heard = () => lastHeard.set(ws, Date.now());
    heard();
    ws.on("pong", heard);
    const conn: Conn = {
      send: (text) => {
        if (ws.readyState !== ws.OPEN) return;
        if (ws.bufferedAmount > MAX_BUFFERED) return ws.terminate();
        ws.send(text);
      },
      close: (code, reason) => ws.close(code, reason),
    };
    // Messages that come before the seat is known wait for it.
    let attached: Promise<boolean> = where.then((found) => {
      if (!found || ws.readyState !== ws.OPEN) return false;
      tables.attach(found.rt, found.seat, conn);
      return true;
    });
    ws.on("message", (data) => {
      heard();
      attached = attached.then(async (ok) => {
        if (ok) await tables.receive(conn, String(data));
        return ok;
      });
    });
    ws.on("close", () => tables.disconnect(conn));
  }

  let draining = false;
  await new Promise<void>((resolve) => server.listen(opts.port, resolve));
  const port = (server.address() as AddressInfo).port;
  cluster = new Cluster(store, tables, meter, {
    name: copy,
    address: opts.copyAddress ?? "http://" + machineAddress() + ":" + port,
    leaseMs,
    beatMs: opts.beatMs,
  });
  // A copy that is lost closes the connections passed on to it, so the pages reconnect (R72).
  cluster.onBeat((alive) => {
    for (const [owner, sockets] of piped) {
      if (alive.has(owner)) continue;
      for (const s of sockets) s.destroy();
      piped.delete(owner);
    }
  });
  try {
    await cluster.start();
  } catch (err) {
    server.close();
    if (store instanceof PgStore) await store.close();
    throw err;
  }
  ready = true;
  cluster.ready = true;
  await cluster.beat();
  const close = async () => {
    cluster!.stop();
    clearInterval(pinger);
    await new Promise<void>((resolve) => {
      tables.close();
      for (const ws of wss.clients) ws.terminate();
      server.closeAllConnections();
      server.close(() => resolve());
    });
    await tables.idle();
    if (store instanceof PgStore) await store.close();
  };
  return {
    url: "http://localhost:" + port,
    port,
    close,
    drain: async () => {
      draining = true;
      // The other copies place no more tables here, and take this copy's tables at once (R67).
      cluster!.stopping = true;
      cluster!.stop();
      await cluster!.beat().catch(() => undefined);
      tables.close();
      await tables.idle();
      await store.release(copy).catch((err) => console.error("release:", err.message));
      // Pages reconnect by themselves (R46), and reach the copies that run the tables now.
      tables.loseAll();
      for (const ws of wss.clients) ws.close(CLOSE_RESTART, "restarting");
      for (const sockets of piped.values()) for (const s of sockets) s.destroy();
      await sleep(DRAIN_GRACE_MS);
      await close();
    },
  };
}

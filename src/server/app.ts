import http from "node:http";
import fs from "node:fs/promises";
import nodePath from "node:path";
import type { AddressInfo } from "node:net";
import { isFullDeck } from "../rules/cards.js";
import { parseRank } from "../rules/cards.js";
import { MemoryStore } from "./store.js";
import { PgStore } from "./pgstore.js";
import { TableService, type CreateTable, type Conn } from "./tables.js";
import { WebSocketServer, type WebSocket } from "ws";
import { HttpError, badRequest, bearer, readJson, sendJson } from "./http.js";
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
  const tables = new TableService(store, {
    aiModel: opts.aiModel,
    models: (name) => makeModel(name, { apiKey: opts.anthropicApiKey }),
  });
  const mailer = opts.email ? makeMailer(opts.email) : null;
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
      return draining ? sendJson(res, 503, { ok: false, error: "stopping" }) : sendJson(res, 200, { ok: true });
    }

    if (path.startsWith("/test/")) {
      if (!opts.testMode) return sendJson(res, 404, { error: "notFound" });
      if (path === "/test/tables" && method === "POST") {
        const created = await tables.create(parseTestTable(await readJson(req)));
        return sendJson(res, 200, created);
      }
      if (path === "/test/emails" && method === "GET" && mailer instanceof TestMailer) {
        return sendJson(res, 200, mailer.to(url.searchParams.get("to") ?? ""));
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

  const server = http.createServer((req, res) => {
    route(req, res).catch((err) => {
      if (err instanceof HttpError) return sendJson(res, err.status, { error: err.code, message: err.message });
      console.error(err);
      if (!res.headersSent) sendJson(res, 500, { error: "internal" });
    });
  });
  const wss = new WebSocketServer({ noServer: true });
  server.on("upgrade", (req, socket, head) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    if ((url.pathname !== "/ws" && url.pathname !== "/voice") || draining) return socket.destroy();
    const token = url.searchParams.get("token") ?? "";
    wss.handleUpgrade(req, socket, head, (ws) => (url.pathname === "/ws" ? onSeatSocket(ws, token) : onVoiceSocket(ws, token)));
  });

  const voice = new VoiceRelay();
  /** Room voice (R56): a page at a table with room voice sends and gets voice packets on /voice?token=<seatToken>. */
  function onVoiceSocket(ws: WebSocket, token: string) {
    const heard = () => lastHeard.set(ws, Date.now());
    heard();
    ws.on("pong", heard);
    const conn: VoiceConn = {
      send: (data) => {
        if (ws.readyState === ws.OPEN && ws.bufferedAmount < MAX_VOICE_BUFFERED) ws.send(data, { binary: true });
      },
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
    tables.seatByToken(token).then((found) => {
      if (closed) return;
      if (!found) return ws.close(4004, "unknown token");
      // Only people on the web pages speak: bots, AI players and test tables have no room voice (R61).
      if (!hasRoomVoice(found.rec) || found.rec.seats[found.seat].kind !== "user") return ws.close(4003, "no room voice");
      voice.join(conn, found.rec.id, found.seat);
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

  function onSeatSocket(ws: WebSocket, token: string) {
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
    let ready: Promise<boolean> = tables.connect(token, conn);
    ws.on("message", (data) => {
      heard();
      ready = ready.then(async (ok) => {
        if (ok) await tables.receive(conn, String(data));
        return ok;
      });
    });
    ws.on("close", () => tables.disconnect(conn));
    ready.then((ok) => {
      if (!ok) ws.close(4004, "unknown token");
    });
  }

  let draining = false;
  await tables.resume();
  await new Promise<void>((resolve) => server.listen(opts.port, resolve));
  const port = (server.address() as AddressInfo).port;
  const close = async () => {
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
      // Pages reconnect by themselves (R46); 1012 says the server restarts.
      for (const ws of wss.clients) ws.close(1012, "restarting");
      tables.close();
      await tables.idle();
      await new Promise((r) => setTimeout(r, DRAIN_GRACE_MS));
      await close();
    },
  };
}

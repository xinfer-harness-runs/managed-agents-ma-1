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

export interface ServerOptions {
  port: number;
  testMode: boolean;
  /** Folder of the built web app; when missing, no pages are served. */
  webDir?: string;
  /** The Postgres database (R33). Without one, everything is kept in memory. */
  databaseUrl?: string;
}

export interface RunningServer {
  url: string;
  port: number;
  close(): Promise<void>;
}

export function sendJson(res: http.ServerResponse, status: number, body: unknown) {
  const text = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "content-length": Buffer.byteLength(text) });
  res.end(text);
}

class BadRequest extends Error {}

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

async function readJson(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const text = Buffer.concat(chunks).toString("utf8");
  if (!text.trim()) return {};
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new BadRequest("The body isn't JSON.");
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) throw new BadRequest("The body isn't an object.");
  return body as Record<string, unknown>;
}

function parseDeck(deck: unknown): string[] {
  if (!Array.isArray(deck) || !isFullDeck(deck as string[])) throw new BadRequest("deck must be 108 card codes: two decks.");
  return deck as string[];
}

function parseLevel(level: unknown): number {
  const rank = typeof level === "string" ? parseRank(level) : null;
  if (rank === null) throw new BadRequest("A level is a rank from 2 to A.");
  return rank;
}

function isSeat(n: unknown): n is number {
  return Number.isInteger(n) && (n as number) >= 0 && (n as number) <= 3;
}

/** The body of POST /test/tables (section 4.3). */
function parseTestTable(body: Record<string, unknown>): CreateTable {
  const seats = body.seats;
  if (!Array.isArray(seats) || seats.length !== 4) throw new BadRequest("seats must have four entries.");
  const opts: CreateTable = {
    test: true,
    seats: seats.map((s) => {
      if (s === "open" || s === "bot" || s === "model") return { kind: s };
      if (typeof s === "object" && s !== null && typeof (s as { userId?: unknown }).userId === "string") {
        return { kind: "user" as const, userId: (s as { userId: string }).userId };
      }
      throw new BadRequest("A seat is \"open\", \"bot\", \"model\" or {\"userId\"}.");
    }),
  };
  if (body.levels !== undefined) {
    if (!Array.isArray(body.levels) || body.levels.length !== 2) throw new BadRequest("levels must have two ranks.");
    opts.levels = [parseLevel(body.levels[0]), parseLevel(body.levels[1])];
  }
  if (body.levelTeam !== undefined) {
    if (body.levelTeam !== 0 && body.levelTeam !== 1) throw new BadRequest("levelTeam is 0 or 1.");
    opts.levelTeam = body.levelTeam;
  }
  if (body.deck !== undefined) opts.deck = parseDeck(body.deck);
  if (body.firstLeader !== undefined) {
    if (!isSeat(body.firstLeader)) throw new BadRequest("firstLeader is a seat from 0 to 3.");
    opts.firstLeader = body.firstLeader;
  }
  if (body.clockSeconds !== undefined) {
    if (typeof body.clockSeconds !== "number" || !(body.clockSeconds > 0)) throw new BadRequest("clockSeconds must be positive.");
    opts.clockSeconds = body.clockSeconds;
  }
  if (body.botDelayMs !== undefined) {
    if (typeof body.botDelayMs !== "number" || body.botDelayMs < 0) throw new BadRequest("botDelayMs must be 0 or more.");
    opts.botDelayMs = body.botDelayMs;
  }
  if (body.aiModel !== undefined) {
    if (typeof body.aiModel !== "string") throw new BadRequest("aiModel must be a string.");
    opts.aiModel = body.aiModel;
  }
  return opts;
}

export async function startServer(opts: ServerOptions): Promise<RunningServer> {
  const store = opts.databaseUrl ? await PgStore.open(opts.databaseUrl) : new MemoryStore();
  const tables = new TableService(store);

  async function route(req: http.IncomingMessage, res: http.ServerResponse) {
    const url = new URL(req.url ?? "/", "http://localhost");
    const path = url.pathname;
    const method = req.method ?? "GET";
    if (path === "/health" && method === "GET") return sendJson(res, 200, { ok: true });

    if (path.startsWith("/test/")) {
      if (!opts.testMode) return sendJson(res, 404, { error: "notFound" });
      if (path === "/test/tables" && method === "POST") {
        const created = await tables.create(parseTestTable(await readJson(req)));
        return sendJson(res, 200, created);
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

    if (path === "/api/bot-tables" && method === "POST") {
      const body = await readJson(req);
      const raw = typeof body.displayName === "string" ? body.displayName.trim().slice(0, 24) : "";
      const created = await tables.create({
        seats: [{ kind: "open", name: raw || "You" }, { kind: "bot" }, { kind: "bot" }, { kind: "bot" }],
      });
      return sendJson(res, 201, { tableId: created.tableId, matchId: created.matchId, seat: 0, seatToken: created.seatTokens[0] });
    }

    if (opts.webDir && method === "GET" && !path.startsWith("/api/") && (await serveWeb(opts.webDir, path, res))) return;
    sendJson(res, 404, { error: "notFound" });
  }

  const server = http.createServer((req, res) => {
    route(req, res).catch((err) => {
      if (err instanceof BadRequest) return sendJson(res, 400, { error: "badRequest", message: err.message });
      console.error(err);
      if (!res.headersSent) sendJson(res, 500, { error: "internal" });
    });
  });
  const wss = new WebSocketServer({ noServer: true });
  server.on("upgrade", (req, socket, head) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (url.pathname !== "/ws") return socket.destroy();
    wss.handleUpgrade(req, socket, head, (ws) => onSeatSocket(ws, url.searchParams.get("token") ?? ""));
  });

  function onSeatSocket(ws: WebSocket, token: string) {
    const conn: Conn = {
      send: (text) => {
        if (ws.readyState === ws.OPEN) ws.send(text);
      },
      close: (code, reason) => ws.close(code, reason),
    };
    // Messages that come before the seat is known wait for it.
    let ready: Promise<boolean> = tables.connect(token, conn);
    ws.on("message", (data) => {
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

  await new Promise<void>((resolve) => server.listen(opts.port, resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    url: "http://localhost:" + port,
    port,
    close: async () => {
      await new Promise<void>((resolve) => {
        tables.close();
        for (const ws of wss.clients) ws.terminate();
        server.closeAllConnections();
        server.close(() => resolve());
      });
      if (store instanceof PgStore) await store.close();
    },
  };
}

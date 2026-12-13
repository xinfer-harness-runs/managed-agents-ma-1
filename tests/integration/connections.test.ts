import { describe, it, expect } from "vitest";
import WebSocket from "ws";
import pg from "pg";
import { randomBytes } from "node:crypto";
import { startServer } from "../../src/server/app.js";
import { QUIET } from "./server.js";
import { makeDeck } from "../../src/rules/cards.js";
import { SeatClient, createTable, post } from "./client.js";
import { newEmail } from "./accounts.js";
import { baseDatabaseUrl, freshDatabaseUrl } from "./db.js";

describe("seat connections (R48)", () => {
  it("pings every connection, and closes one that answers no ping", async () => {
    const server = await startServer({ fixedLoad: QUIET,
      port: 0,
      testMode: true,
      databaseUrl: await freshDatabaseUrl(),
      pingIntervalMs: 100,
      deadAfterMs: 500,
    });
    const t = await createTable(server.url, { seats: ["open", "open", "bot", "bot"] });
    const wsUrl = server.url.replace("http", "ws") + "/ws?token=";
    const alive = new WebSocket(wsUrl + t.seatTokens[0]);
    const dead = new WebSocket(wsUrl + t.seatTokens[1], { autoPong: false });
    let pings = 0;
    alive.on("ping", () => pings++);
    let deadClosed = 0;
    dead.on("close", () => (deadClosed = Date.now()));
    await new Promise((r) => setTimeout(r, 1200));
    expect(pings).toBeGreaterThanOrEqual(5);
    expect(alive.readyState).toBe(WebSocket.OPEN);
    expect(deadClosed).toBeGreaterThan(0);
    alive.close();
    await server.close();
  });

  it("pings at least every 30 seconds and closes after 60 by default", async () => {
    const { PING_INTERVAL_MS, DEAD_AFTER_MS } = await import("../../src/server/app.js");
    expect(PING_INTERVAL_MS).toBeLessThanOrEqual(30000);
    expect(DEAD_AFTER_MS).toBe(60000);
  });

  it("a connection that stops reading doesn't hold up its table", async () => {
    const server = await startServer({ fixedLoad: QUIET, port: 0, testMode: true, databaseUrl: await freshDatabaseUrl() });
    const t = await createTable(server.url, { seats: ["open", "open", "open", "open"], deck: makeDeck(), firstLeader: 0 });
    const seats = await Promise.all(t.seatTokens.map((tok) => SeatClient.connect(server.url, tok!)));
    await Promise.all(seats.map((s) => s.nextState()));
    // Seat 3 stops reading.
    (seats[3].ws as unknown as { _socket: { pause(): void } })._socket.pause();
    await post(server.url, "/test/tables/" + t.tableId + "/start");
    await Promise.all(seats.slice(0, 3).map((s) => s.nextState((m) => m.phase === "play")));
    const plays = [["6S"], ["7S"], ["8S"]];
    for (let seat = 0; seat < 3; seat++) {
      const t0 = Date.now();
      seats[seat].send({ type: "play", cards: plays[seat] });
      await Promise.all(seats.slice(0, 3).map((s) => s.nextState((m) => m.lastPlays[seat] !== null, 1000)));
      expect(Date.now() - t0).toBeLessThan(1000);
    }
    seats.forEach((s) => s.close());
    await server.close();
  });
});

describe("connections to Postgres (R49)", () => {
  it("holds at most 10, also while 20 people sign up at once", async () => {
    const name = "r49_" + randomBytes(4).toString("hex");
    const url = new URL(await freshDatabaseUrl());
    url.searchParams.set("application_name", name);
    const server = await startServer({ fixedLoad: QUIET, port: 0, testMode: true, databaseUrl: url.toString() });
    const watcher = new pg.Client(baseDatabaseUrl());
    await watcher.connect();
    let most = 0;
    let watching = true;
    const watch = (async () => {
      while (watching) {
        const { rows } = await watcher.query("SELECT count(*)::int AS n FROM pg_stat_activity WHERE application_name = $1", [name]);
        most = Math.max(most, rows[0].n);
        await new Promise((r) => setTimeout(r, 5));
      }
    })();
    const ups = await Promise.all(
      Array.from({ length: 20 }, (_, i) => post(server.url, "/api/signup", { email: newEmail(), password: "password-1", displayName: "P" + i })),
    );
    expect(ups.every((r) => r.status === 201)).toBe(true);
    watching = false;
    await watch;
    await watcher.end();
    expect(most).toBeGreaterThan(0);
    expect(most).toBeLessThanOrEqual(10);
    await server.close();
  });
});

describe("stopping and starting again in one process (R46)", () => {
  it("drains: 503 at /health, closes the seats with 1012, then stops; a new server takes the tables up", async () => {
    const url = await freshDatabaseUrl();
    const first = await startServer({ fixedLoad: QUIET, port: 0, testMode: true, databaseUrl: url });
    const t = await createTable(first.url, { seats: ["open", "open", "open", "open"], deck: makeDeck(), firstLeader: 1, clockSeconds: 0.5 });
    const c = await SeatClient.connect(first.url, t.seatTokens[0]!);
    await c.nextState();
    await post(first.url, "/test/tables/" + t.tableId + "/start");
    const waiting = await c.nextState((m) => m.timeout?.action === "wait");
    expect(waiting.clockMsLeft).toBe(0);
    const draining = first.drain();
    await new Promise((r) => setTimeout(r, 100));
    expect((await fetch(first.url + "/health")).status).toBe(503);
    expect((await c.waitClosed())!.code).toBe(1012);
    await draining;

    const second = await startServer({ fixedLoad: QUIET, port: 0, testMode: true, databaseUrl: url });
    const again = await SeatClient.connect(second.url, t.seatTokens[0]!);
    const m = await again.nextState();
    // A full turn again, so the table waits for the leader only once its new time is up.
    expect(m.timeout).toBeNull();
    expect(m.clockMsLeft).toBeGreaterThan(300);
    expect((await again.nextState((x) => x.timeout?.action === "wait")).turn).toBe(1);
    again.close();
    await second.close();
  });
});

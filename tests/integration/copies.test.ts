import { describe, it, expect, afterAll, beforeAll } from "vitest";
import { startServer, type RunningServer, type ServerOptions } from "../../src/server/app.js";
import { makeDeck } from "../../src/rules/cards.js";
import { freshDatabaseUrl } from "./db.js";
import { SeatClient, createTable, post } from "./client.js";
import { api, signUp } from "./accounts.js";
import { actAndWait } from "./drive.js";
import { QUIET } from "./server.js";
import WebSocket from "ws";
import pg from "pg";

const LEASE = 1500;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Copies of the server in this process, on one database. */
async function copy(name: string, databaseUrl: string, more: Partial<ServerOptions> = {}) {
  return startServer({ port: 0, testMode: true, databaseUrl, copyName: name, leaseMs: LEASE, beatMs: 200, fixedLoad: QUIET, ...more });
}

const where = async (url: string, id: string) => (await (await fetch(url + "/test/tables/" + id)).json()).copy;
const setLoad = (url: string, cpu: number, memory = 0.1) => post(url, "/test/load", { cpu, memory });

describe("several copies on one database (R50, R63 to R71)", () => {
  let db: string;
  let a: RunningServer;
  let b: RunningServer;
  beforeAll(async () => {
    db = await freshDatabaseUrl();
    [a, b] = await Promise.all([copy("a", db), copy("b", db)]);
  });
  afterAll(async () => {
    await Promise.all([a, b].map((s) => s.close().catch(() => undefined)));
  });

  it("each copy names itself at /health", async () => {
    expect((await (await fetch(a.url + "/health")).json()).copy).toBe("a");
    expect((await (await fetch(b.url + "/health")).json()).copy).toBe("b");
  });

  it("a new table goes to a copy that isn't busy, whichever copy got the request; all busy answers 503 (R64, R65)", async () => {
    await setLoad(a.url, 0.95);
    const t = await createTable(a.url, { seats: ["open", "bot", "bot", "bot"] });
    expect(await where(a.url, t.tableId)).toBe("b");
    expect(await where(b.url, t.tableId)).toBe("b");
    await setLoad(b.url, 0.1, 0.9);
    const res = await post(a.url, "/test/tables", { seats: ["open", "bot", "bot", "bot"] });
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ error: "busy", message: expect.stringMatching(/try again/i) });
    const user = await signUp(b.url);
    expect((await api(b.url, "POST", "/api/tables", user.token, { private: true })).status).toBe(503);
    expect((await api(b.url, "POST", "/api/bot-tables", user.token)).status).toBe(503);
    await setLoad(a.url, 0.1);
    await setLoad(b.url, 0.1);
  });

  it("a burst of new tables spreads over the copies (R64)", async () => {
    const made = await Promise.all(Array.from({ length: 10 }, (_, i) => createTable(i % 2 ? a.url : b.url, { seats: ["open", "bot", "bot", "bot"] })));
    const copies = await Promise.all(made.map((t) => where(a.url, t.tableId)));
    const onA = copies.filter((c) => c === "a").length;
    expect(onA).toBeGreaterThanOrEqual(3);
    expect(onA).toBeLessThanOrEqual(8);
  });

  it("players on different copies play at one table, and each move reaches every seat within a second (R50)", async () => {
    await setLoad(a.url, 0.95);
    const t = await createTable(a.url, { seats: ["open", "open", "open", "open"], deck: makeDeck(), firstLeader: 0 });
    await setLoad(a.url, 0.1);
    expect(await where(a.url, t.tableId)).toBe("b");
    const seats = await Promise.all(t.seatTokens.map((tok, i) => SeatClient.connect(i % 2 ? b.url : a.url, tok!)));
    await Promise.all(seats.map((s) => s.nextState()));
    expect((await post(a.url, "/test/tables/" + t.tableId + "/start")).status).toBe(200);
    await Promise.all(seats.map((s) => s.nextState((m) => m.phase === "play")));
    const t0 = Date.now();
    const after = await actAndWait(seats[0], { type: "play", cards: ["6S"] });
    const seen = await Promise.all(seats.map((s) => (s.latestState().version >= after.version ? s.latestState() : s.nextState((m) => m.version >= after.version))));
    expect(Date.now() - t0).toBeLessThan(1000);
    for (const m of seen) expect(m.cardsLeft).toEqual([26, 27, 27, 27]);
    seats.forEach((s) => s.close());
  });

  it("a newer connection to a seat, on any copy, closes the older one with 4001 (R70)", async () => {
    const t = await createTable(a.url, { seats: ["open", "bot", "bot", "bot"] });
    const first = await SeatClient.connect(a.url, t.seatTokens[0]!);
    await first.nextState();
    const second = await SeatClient.connect(b.url, t.seatTokens[0]!);
    await second.nextState();
    expect((await first.waitClosed())?.code).toBe(4001);
    const n = first.messages.length;
    await post(b.url, "/test/tables/" + t.tableId + "/start");
    await second.nextState((m) => m.phase === "play");
    expect(first.messages.length).toBe(n);
    second.close();
  });

  it("a sign-in token from one copy works on the other; a private table works through either (R66)", async () => {
    const mei = await signUp(a.url, { displayName: "Mei" });
    const lan = await signUp(b.url, { displayName: "Lan" });
    expect((await api(b.url, "GET", "/api/users/" + mei.userId, mei.token)).status).toBe(200);
    const made = await (await api(a.url, "POST", "/api/tables", mei.token, { private: true, roomVoice: false })).json();
    expect((await api(b.url, "POST", "/api/tables/" + made.tableId + "/invite", mei.token, { email: lan.email })).status).toBe(200);
    const joined = await api(b.url, "POST", "/api/tables/" + made.tableId + "/join", lan.token);
    expect(joined.status).toBe(200);
    const view = await (await api(a.url, "GET", "/api/tables/" + made.tableId, lan.token)).json();
    expect(view.seats[1]).toMatchObject({ kind: "user", name: "Lan" });
  });
});

describe("a copy lost in the middle of a hand (R67, R68)", () => {
  it("killed: its tables go on through another copy, with the same seats and cards, and a full turn", async () => {
    const db = await freshDatabaseUrl();
    const a = await copy("a", db);
    const b = await copy("b", db);
    try {
      await setLoad(a.url, 0.95);
      const t = await createTable(a.url, { seats: ["open", "open", "open", "open"], deck: makeDeck(), firstLeader: 0, clockSeconds: 10 });
      const bots = await createTable(a.url, { seats: ["bot", "model", "bot", "model"], botDelayMs: 20 });
      await setLoad(a.url, 0.1);
      expect(await where(a.url, t.tableId)).toBe("b");
      let seats = await Promise.all(t.seatTokens.map((tok) => SeatClient.connect(a.url, tok!)));
      await Promise.all(seats.map((s) => s.nextState()));
      await post(a.url, "/test/tables/" + t.tableId + "/start");
      await post(a.url, "/test/tables/" + bots.tableId + "/start");
      await Promise.all(seats.map((s) => s.nextState((m) => m.phase === "play")));
      await actAndWait(seats[0], { type: "play", cards: ["6S"] });
      await seats[1].nextState((m) => m.turn === 1);
      const before = (await actAndWait(seats[1], { type: "play", cards: ["7S"] })).version;
      await Promise.all(seats.map((s) => (s.latestState().version >= before ? null : s.nextState((m) => m.version >= before))));
      const hands = seats.map((s) => s.latestState().hand);

      const lostAt = Date.now();
      await b.close();
      for (const s of seats) expect(await s.waitClosed()).not.toBeNull();
      seats = await Promise.all(t.seatTokens.map((tok) => SeatClient.connect(a.url, tok!)));
      const after = await Promise.all(seats.map((s) => s.nextState(() => true, 15000)));
      const back = Date.now();
      expect(back - lostAt).toBeLessThan(15000);
      expect(await where(a.url, t.tableId)).toBe("a");
      after.forEach((m, seat) => {
        expect(m.hand).toEqual(hands[seat]);
        expect(m.turn).toBe(2);
        expect(m.cardsLeft).toEqual([26, 26, 27, 27]);
        expect(m.clockMsLeft).toBeGreaterThan(10000 - (Date.now() - back) - 1500);
      });
      const played = await actAndWait(seats[2], { type: "play", cards: ["8S"] });
      expect(played.cardsLeft).toEqual([26, 26, 26, 27]);
      seats.forEach((s) => s.close());

      // The bots' table goes on by itself.
      let state = await (await fetch(a.url + "/test/tables/" + bots.tableId + "/state")).json();
      for (let i = 0; i < 300 && state.phase !== "handOver"; i++) {
        await sleep(50);
        state = await (await fetch(a.url + "/test/tables/" + bots.tableId + "/state")).json();
      }
      expect(state.phase).toBe("handOver");
    } finally {
      await a.close();
    }
  }, 40000);

  it("stopped: it hands its tables to another copy at once", async () => {
    const db = await freshDatabaseUrl();
    const a = await copy("a", db);
    const b = await copy("b", db);
    try {
      await setLoad(a.url, 0.95);
      const t = await createTable(a.url, { seats: ["open", "bot", "bot", "bot"], deck: makeDeck(), firstLeader: 0 });
      await setLoad(a.url, 0.1);
      const me = await SeatClient.connect(b.url, t.seatTokens[0]!);
      await me.nextState();
      await post(a.url, "/test/tables/" + t.tableId + "/start");
      const dealt = await me.nextState((m) => m.phase === "play");
      const t0 = Date.now();
      const stopping = b.drain();
      expect((await me.waitClosed())?.code).toBe(1012);
      const again = await SeatClient.connect(a.url, t.seatTokens[0]!);
      const m = await again.nextState();
      expect(Date.now() - t0).toBeLessThan(LEASE);
      expect(m.hand).toEqual(dealt.hand);
      expect(await where(a.url, t.tableId)).toBe("a");
      await actAndWait(again, { type: "play", cards: ["2S"] });
      again.close();
      await stopping;
    } finally {
      await a.close();
    }
  }, 30000);
});

describe("emails and their limits across copies (R69, R71)", () => {
  let a: RunningServer;
  let b: RunningServer;
  beforeAll(async () => {
    const db = await freshDatabaseUrl();
    [a, b] = await Promise.all([copy("a", db, { email: { provider: "test" } }), copy("b", db, { email: { provider: "test" } })]);
  });
  afterAll(async () => {
    await Promise.all([a.close(), b.close()]);
  });
  const emails = async (url: string, to: string) => (await fetch(url + "/test/emails?to=" + encodeURIComponent(to))).json();

  it("GET /test/emails on any copy answers the emails every copy sent, and wrong tries count on every copy", async () => {
    const email = "x" + Date.now() + "@example.com";
    expect((await post(a.url, "/api/signup", { email, password: "password-1", displayName: "X" })).status).toBe(201);
    const fromB = await emails(b.url, email);
    expect(fromB).toHaveLength(1);
    expect(await emails(a.url, email)).toEqual(fromB);
    const code = fromB[0].text.match(/\d{6}/)[0];
    const wrong = String((Number(code) + 1) % 1000000).padStart(6, "0");
    for (let i = 0; i < 5; i++) expect((await post(i % 2 ? a.url : b.url, "/api/signup/confirm", { email, code: wrong })).status).toBe(400);
    expect((await post(a.url, "/api/signup/confirm", { email, code })).status).toBe(400);
  });

  it("after a password reset through one copy, the older sign-in tokens answer 401 on every copy (R66)", async () => {
    const email = "r" + Date.now() + "@example.com";
    await post(a.url, "/api/signup", { email, password: "password-1", displayName: "R" });
    await post(b.url, "/api/signup/confirm", { email, code: (await emails(a.url, email))[0].text.match(/\d{6}/)[0] });
    const onA = await (await post(a.url, "/api/signin", { email, password: "password-1" })).json();
    const onB = await (await post(b.url, "/api/signin", { email, password: "password-1" })).json();
    for (const [url, tok] of [[a.url, onA.token], [b.url, onA.token], [a.url, onB.token], [b.url, onB.token]]) {
      expect((await api(url, "GET", "/api/invitations", tok)).status).toBe(200);
    }
    await post(b.url, "/api/password/forgot", { email });
    const code = (await emails(a.url, email)).at(-1).text.match(/\d{6}/)[0];
    expect((await post(a.url, "/api/password/reset", { email, code, password: "password-2" })).status).toBe(200);
    for (const [url, tok] of [[a.url, onA.token], [b.url, onA.token], [a.url, onB.token], [b.url, onB.token]]) {
      expect((await api(url, "GET", "/api/invitations", tok)).status).toBe(401);
    }
    expect((await post(b.url, "/api/signin", { email, password: "password-2" })).status).toBe(200);
  });

  it("16 invitation emails in an hour count the emails sent through every copy", async () => {
    const people = [];
    for (let i = 0; i < 2; i++) {
      const email = "inv" + i + "-" + Date.now() + "@example.com";
      await post(a.url, "/api/signup", { email, password: "password-1", displayName: "P" + i });
      const code = (await emails(a.url, email))[0].text.match(/\d{6}/)[0];
      await post(b.url, "/api/signup/confirm", { email, code });
      const res = await post(b.url, "/api/signin", { email, password: "password-1" });
      people.push({ email, ...(await res.json()) });
    }
    const [host, guest] = people;
    const made = await (await api(a.url, "POST", "/api/tables", host.token, { private: true, roomVoice: false })).json();
    for (let i = 0; i < 16; i++) {
      const res = await api(i % 2 ? a.url : b.url, "POST", "/api/tables/" + made.tableId + "/invite", host.token, { email: guest.email });
      expect(res.status).toBe(200);
    }
    expect((await api(b.url, "POST", "/api/tables/" + made.tableId + "/invite", host.token, { email: guest.email })).status).toBe(429);
    expect(await emails(b.url, guest.email)).toHaveLength(17);
  });
});

describe("copies that start together (R73)", () => {
  it("set an empty database up once, and every copy becomes ready", async () => {
    const db = await freshDatabaseUrl();
    const copies = await Promise.all(["w", "x", "y", "z"].map((n) => copy(n, db)));
    try {
      for (const c of copies) expect((await fetch(c.url + "/health")).status).toBe(200);
      const t = await createTable(copies[3].url, { seats: ["open", "bot", "bot", "bot"] });
      expect(["w", "x", "y", "z"]).toContain(await where(copies[0].url, t.tableId));
    } finally {
      await Promise.all(copies.map((c) => c.close()));
    }
  });
});

describe("a copy that finds another copy took its table (R72)", () => {
  it("lets it go: its seat and voice connections close, and it sends them nothing more", async () => {
    const db = await freshDatabaseUrl();
    const a = await copy("a", db);
    try {
      const mei = await signUp(a.url, { displayName: "Mei" });
      const made = await (await api(a.url, "POST", "/api/tables", mei.token, { private: true })).json();
      const seat = await SeatClient.connect(a.url, made.seatToken);
      await seat.nextState();
      const voice = new WebSocket(a.url.replace("http", "ws") + "/voice?token=" + made.seatToken);
      const voiceClosed = new Promise<number>((r) => voice.on("close", (code) => r(code)));
      await new Promise((r) => voice.on("message", r));

      // Another copy takes the table, as after a freeze longer than a lease.
      const client = new pg.Client(db);
      await client.connect();
      await client.query(
        "INSERT INTO copies (name, address, cpu, memory, tables, stopping, heartbeat_at) VALUES ('elsewhere', 'http://127.0.0.1:9', 0, 0, 1, false, now())",
      );
      await client.query("UPDATE tables SET owner = 'elsewhere', epoch = epoch + 1 WHERE id = $1", [made.tableId]);
      await client.end();

      expect((await seat.waitClosed(3000))?.code).toBe(1012);
      expect(await voiceClosed).toBe(1012);
      expect((await (await fetch(a.url + "/health")).json()).tables).toBe(0);
    } finally {
      await a.close();
    }
  });
});

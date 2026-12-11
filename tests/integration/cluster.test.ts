import { describe, it, expect, afterAll, beforeAll } from "vitest";
import { makeDeck } from "../../src/rules/cards.js";
import { Cluster } from "./cluster.js";
import { SeatClient, createTable, post, type Msg } from "./client.js";
import { api, signUp } from "./accounts.js";
import { actAndWait } from "./drive.js";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const where = async (url: string, id: string) => (await (await fetch(url + "/test/tables/" + id)).json()).copy;

/** Connects a seat again and again until it gets a state, as a page does. */
async function reconnect(url: string, token: string, timeoutMs = 15000): Promise<{ seat: SeatClient; state: Msg }> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      const seat = await SeatClient.connect(url, token);
      const state = await seat.nextState(() => true, Math.max(100, deadline - Date.now()));
      return { seat, state };
    } catch (err) {
      if (Date.now() > deadline) throw err;
      await sleep(200);
    }
  }
}

/** Seats waits until each has seen a state at least as new as `version`. */
const caughtUp = (seats: SeatClient[], version: number) =>
  Promise.all(seats.map((s) => (s.latestState()?.version >= version ? s.latestState() : s.nextState((m) => m.version >= version))));

describe("pnpm start:cluster: two copies and the proxy (R50, R52, R64, R67, R73)", () => {
  // Without an email provider, sign-ups need no code.
  const cluster = new Cluster({ EMAIL_PROVIDER: "" });
  beforeAll(() => cluster.start(), 60000);
  afterAll(() => cluster.stop(), 20000);

  it("runs two copies with their own names, which set the database up once", async () => {
    expect(cluster.copies).toHaveLength(2);
    const names = await Promise.all(cluster.copies.map(async (c) => (await (await fetch(c.url + "/health")).json()).copy));
    expect(new Set(names).size).toBe(2);
    expect(names).toEqual(cluster.copies.map((c) => c.name));
    const health = await (await fetch(cluster.url + "/health")).json();
    expect(names).toContain(health.copy);
    const migrations = await cluster.query("SELECT count(*)::int AS n, count(DISTINCT id)::int AS d FROM schema_migrations");
    expect(migrations[0].n).toBe(migrations[0].d);
  });

  it("players signed in through different copies play at one table; each move reaches every seat within a second", async () => {
    const [c1, c2] = cluster.copies;
    const people = [];
    for (let i = 0; i < 4; i++) people.push(await signUp(i % 2 ? c2.url : c1.url, { displayName: "P" + i }));
    const host = people[0];
    const made = await (await api(cluster.url, "POST", "/api/tables", host.token, { private: true, roomVoice: false })).json();
    for (const p of people.slice(1)) {
      expect((await api(c2.url, "POST", "/api/tables/" + made.tableId + "/invite", host.token, { email: p.email })).status).toBe(200);
    }
    const tokens = [made.seatToken];
    for (const p of people.slice(1)) tokens.push((await (await api(c1.url, "POST", "/api/tables/" + made.tableId + "/join", p.token)).json()).seatToken);
    const seats = await Promise.all(tokens.map((tok, i) => SeatClient.connect(i % 2 ? c1.url : c2.url, tok)));
    await Promise.all(seats.map((s) => s.nextState()));
    expect((await api(c2.url, "POST", "/api/tables/" + made.tableId + "/start", host.token)).status).toBe(200);
    let state = (await Promise.all(seats.map((s) => s.nextState((m) => m.phase === "play"))))[0];
    for (let move = 0; move < 6; move++) {
      const seat = seats[state.turn];
      const mine = seat.latestState();
      const t0 = Date.now();
      const after = await actAndWait(seat, mine.trick.top ? { type: "pass" } : { type: "play", cards: [mine.hand[0]] });
      await caughtUp(seats, after.version);
      expect(Date.now() - t0).toBeLessThan(1000);
      state = after;
    }
    seats.forEach((s) => s.close());
    const match = await (await api(c1.url, "GET", "/api/matches/" + state.matchId, people[3].token)).json();
    expect(match.rated).toBe(true);
  });

  it("a new table goes to the copy that isn't busy (R64)", async () => {
    const [c1, c2] = cluster.copies;
    await post(c1.url, "/test/load", { cpu: 0.97, memory: 0.2 });
    try {
      for (let i = 0; i < 4; i++) {
        const t = await createTable(cluster.url, { seats: ["open", "bot", "bot", "bot"] });
        expect(await where(cluster.url, t.tableId)).toBe(c2.name);
      }
      await post(c2.url, "/test/load", { cpu: 0.2, memory: 0.95 });
      expect((await post(cluster.url, "/test/tables", { seats: ["open", "bot", "bot", "bot"] })).status).toBe(503);
    } finally {
      await post(c1.url, "/test/load", { cpu: 0.05, memory: 0.1 });
      await post(c2.url, "/test/load", { cpu: 0.05, memory: 0.1 });
    }
    const t = await createTable(cluster.url, { seats: ["open", "bot", "bot", "bot"] });
    expect(await where(cluster.url, t.tableId)).toBe(c1.name);
  });

  it("a copy killed in the middle of a hand: its table goes on through the other within 15 seconds (R67, R68)", async () => {
    const t = await createTable(cluster.url, { seats: ["open", "open", "open", "open"], deck: makeDeck(), firstLeader: 0, clockSeconds: 20 });
    const owner = await where(cluster.url, t.tableId);
    let seats = await Promise.all(t.seatTokens.map((tok) => SeatClient.connect(cluster.url, tok!)));
    await Promise.all(seats.map((s) => s.nextState()));
    await post(cluster.url, "/test/tables/" + t.tableId + "/start");
    await Promise.all(seats.map((s) => s.nextState((m) => m.phase === "play")));
    const played = await actAndWait(seats[0], { type: "play", cards: ["6S"] });
    await caughtUp(seats, played.version);
    const hands = seats.map((s) => s.latestState().hand);

    const t0 = Date.now();
    cluster.signal(owner, "SIGKILL");
    for (const s of seats) expect(await s.waitClosed(10000)).not.toBeNull();
    const back = await Promise.all(t.seatTokens.map((tok) => reconnect(cluster.url, tok!)));
    expect(Date.now() - t0).toBeLessThan(15000);
    seats = back.map((b) => b.seat);
    back.forEach(({ state }, seat) => {
      expect(state.hand).toEqual(hands[seat]);
      expect(state.turn).toBe(1);
      expect(state.clockMsLeft).toBeGreaterThan(18000);
    });
    expect(await where(cluster.url, t.tableId)).not.toBe(owner);
    const next = await actAndWait(seats[1], { type: "play", cards: ["7S"] });
    expect(next.cardsLeft).toEqual([26, 26, 27, 27]);
    seats.forEach((s) => s.close());
  }, 40000);
});

describe("pnpm start:cluster: a copy stopped or frozen (R67, R72)", () => {
  const cluster = new Cluster();
  beforeAll(() => cluster.start(), 60000);
  afterAll(() => cluster.stop(), 20000);

  it("a frozen copy that wakes up changes nothing at the tables that went on elsewhere, and its connections close", async () => {
    const t = await createTable(cluster.url, { seats: ["open", "bot", "open", "bot"], deck: makeDeck(), firstLeader: 1, clockSeconds: 30, botDelayMs: 3000 });
    const owner = await where(cluster.url, t.tableId);
    const seats = await Promise.all([0, 2].map((i) => SeatClient.connect(cluster.url, t.seatTokens[i]!)));
    await Promise.all(seats.map((s) => s.nextState()));
    await post(cluster.url, "/test/tables/" + t.tableId + "/start");
    const dealt = await seats[0].nextState((m) => m.phase === "play");
    expect(dealt.turn).toBe(1);

    // Frozen while its bot waits to lead.
    cluster.signal(owner, "SIGSTOP");
    for (const s of seats) expect(await s.waitClosed(15000)).not.toBeNull();
    const back = await Promise.all([0, 2].map((i) => reconnect(cluster.url, t.seatTokens[i]!)));
    expect(await where(cluster.url, t.tableId)).not.toBe(owner);
    // The bot moves once, through the copy that took the table.
    const moved = await back[0].seat.nextState((m) => m.turn === 2, 10000);
    expect(moved.cardsLeft[1]).toBeLessThan(27);

    cluster.signal(owner, "SIGCONT");
    await sleep(5000);
    const now = back[0].seat.latestState();
    expect(now.cardsLeft).toEqual(moved.cardsLeft);
    expect(now.version).toBe(moved.version);
    for (const b of back) expect(b.seat.closed).toBeNull();
    // It is a copy again, with none of those tables.
    const health = await (await fetch(cluster.copy(owner).url + "/health")).json();
    expect(health.tables).toBe(0);
    back.forEach((b) => b.seat.close());
  }, 60000);

  it("a copy stopped with SIGTERM hands its tables over at once; seats come back within 15 seconds (R67)", async () => {
    const t = await createTable(cluster.url, { seats: ["open", "bot", "bot", "bot"], deck: makeDeck(), firstLeader: 0 });
    const owner = await where(cluster.url, t.tableId);
    const me = await SeatClient.connect(cluster.url, t.seatTokens[0]!);
    await me.nextState();
    await post(cluster.url, "/test/tables/" + t.tableId + "/start");
    const dealt = await me.nextState((m) => m.phase === "play");
    const t0 = Date.now();
    cluster.signal(owner, "SIGTERM");
    let saw503 = false;
    for (let i = 0; i < 50 && !saw503; i++) {
      saw503 = (await fetch(cluster.copy(owner).url + "/health").catch(() => null))?.status === 503;
    }
    expect(saw503).toBe(true);
    expect((await me.waitClosed(10000))?.code).toBe(1012);
    const { seat, state } = await reconnect(cluster.url, t.seatTokens[0]!);
    expect(Date.now() - t0).toBeLessThan(15000);
    expect(state.hand).toEqual(dealt.hand);
    expect(await where(cluster.url, t.tableId)).not.toBe(owner);
    await actAndWait(seat, { type: "play", cards: ["2S"] });
    seat.close();
    await cluster.gone(owner);
    expect((await fetch(cluster.url + "/health")).status).toBe(200);
  }, 40000);
});

describe("pnpm start:cluster: many people at once (R74)", () => {
  const cluster = new Cluster();
  beforeAll(() => cluster.start(), 60000);
  afterAll(() => cluster.stop(), 20000);

  it("when a copy that runs 100 tables of four people is killed, all 400 are back within 15 seconds", async () => {
    const [c1, c2] = cluster.copies;
    await post(c2.url, "/test/load", { cpu: 0.97, memory: 0.1 });
    const made = await Promise.all(Array.from({ length: 100 }, () => createTable(cluster.url, { seats: ["open", "open", "open", "open"] })));
    await post(c2.url, "/test/load", { cpu: 0.05, memory: 0.1 });
    for (const t of made.slice(0, 5)) expect(await where(cluster.url, t.tableId)).toBe(c1.name);
    const tokens = made.flatMap((t) => t.seatTokens as string[]);
    const seats = await Promise.all(tokens.map((tok) => SeatClient.connect(cluster.url, tok)));
    await Promise.all(seats.map((s) => s.nextState()));
    expect((await (await fetch(c1.url + "/health")).json()).tables).toBe(100);

    const t0 = Date.now();
    cluster.signal(c1.name, "SIGKILL");
    await Promise.all(seats.map((s) => s.waitClosed(10000)));
    const back = await Promise.all(tokens.map((tok) => reconnect(cluster.url, tok)));
    expect(Date.now() - t0).toBeLessThan(15000);
    expect(back.every((b) => b.state.phase === "waiting")).toBe(true);
    expect((await (await fetch(c2.url + "/health")).json()).tables).toBe(100);
    back.forEach((b) => b.seat.close());
  }, 60000);
});

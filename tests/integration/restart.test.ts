import { describe, it, expect, afterAll, beforeAll } from "vitest";
import { makeDeck } from "../../src/rules/cards.js";
import { SeatClient, createTable, post } from "./client.js";
import { api, newEmail, signIn } from "./accounts.js";
import { actAndWait } from "./drive.js";
import { freshDatabaseUrl } from "./db.js";
import { ServerProcess, freePort } from "./process.js";

describe("restarts lose nothing (R46, R47)", () => {
  let server: ServerProcess;
  beforeAll(async () => {
    server = new ServerProcess(await freePort(), {
      DATABASE_URL: await freshDatabaseUrl(),
      TEST_MODE: "1",
      EMAIL_PROVIDER: "test",
      AI_MODEL: "fake",
    });
    await server.start();
  });
  afterAll(() => server.stop());

  const emails = async (to: string) => (await fetch(server.url + "/test/emails?to=" + encodeURIComponent(to))).json();

  it("a kill in the middle of a hand: every table goes on with the same seats, hands, levels and turn", async () => {
    const t = await createTable(server.url, { seats: ["open", "open", "open", "open"], deck: makeDeck(), firstLeader: 0, clockSeconds: 20 });
    const bots = await createTable(server.url, { seats: ["bot", "model", "bot", "model"], botDelayMs: 20 });
    let seats = await Promise.all(t.seatTokens.map((tok) => SeatClient.connect(server.url, tok!)));
    await Promise.all(seats.map((s) => s.nextState()));
    await post(server.url, "/test/tables/" + t.tableId + "/start");
    await post(server.url, "/test/tables/" + bots.tableId + "/start");
    await Promise.all(seats.map((s) => s.nextState((m) => m.phase === "play")));
    await actAndWait(seats[0], { type: "play", cards: ["6S"] });
    await seats[1].nextState((m) => m.turn === 1);
    await actAndWait(seats[1], { type: "play", cards: ["7S"] });
    await Promise.all(seats.map((s) => (s.latestState().turn === 2 ? null : s.nextState((m) => m.turn === 2))));
    const before = seats.map((s) => s.latestState());

    server.kill("SIGKILL");
    await server.exited;
    for (const s of seats) expect(await s.waitClosed()).not.toBeNull();
    await server.start();
    const back = Date.now();

    seats = await Promise.all(t.seatTokens.map((tok) => SeatClient.connect(server.url, tok!)));
    const after = await Promise.all(seats.map((s) => s.nextState()));
    after.forEach((m, seat) => {
      expect(m.hand).toEqual(before[seat].hand);
      expect(m.levels).toEqual(before[seat].levels);
      expect(m.turn).toBe(2);
      expect(m.trick).toEqual(before[seat].trick);
      expect(m.cardsLeft).toEqual([26, 26, 27, 27]);
      // The seat whose turn it was gets a full turn, counted from when its table goes on.
      expect(m.clockMsLeft).toBeGreaterThan(20000 - (Date.now() - back) - 1500);
    });
    // The seat can play.
    const played = await actAndWait(seats[2], { type: "play", cards: ["8S"] });
    expect(played.cardsLeft).toEqual([26, 26, 26, 27]);
    seats.forEach((s) => s.close());

    // The table of bots and AI players goes on by itself.
    let state = await (await fetch(server.url + "/test/tables/" + bots.tableId + "/state")).json();
    for (let i = 0; i < 300 && state.phase === "play"; i++) {
      await new Promise((r) => setTimeout(r, 50));
      state = await (await fetch(server.url + "/test/tables/" + bots.tableId + "/state")).json();
    }
    expect(["handOver", "matchOver"]).toContain(state.phase);
  }, 60000);

  it("sign-in tokens, email codes and the count of wrong tries survive a kill", async () => {
    const email = newEmail();
    await post(server.url, "/api/signup", { email, password: "password-1", displayName: "Mei" });
    const code = (await emails(email))[0].text.match(/\d{6}/)[0];
    const wrong = String((Number(code) + 1) % 1000000).padStart(6, "0");
    for (let i = 0; i < 3; i++) await post(server.url, "/api/signup/confirm", { email, code: wrong });

    const other = newEmail();
    await post(server.url, "/api/signup", { email: other, password: "password-1", displayName: "Lan" });
    const otherCode = (await emails(other))[0].text.match(/\d{6}/)[0];
    await post(server.url, "/api/signup/confirm", { email: other, code: otherCode });
    const signedIn = await signIn(server.url, other, "password-1");

    server.kill("SIGKILL");
    await server.exited;
    await server.start();

    expect((await api(server.url, "GET", "/api/users/" + signedIn.userId, signedIn.token)).status).toBe(200);
    // Two more wrong tries make five: then even the right code no longer works.
    for (let i = 0; i < 2; i++) expect((await post(server.url, "/api/signup/confirm", { email, code: wrong })).status).toBe(400);
    expect((await post(server.url, "/api/signup/confirm", { email, code })).status).toBe(400);
  }, 60000);

  it("on SIGTERM, answers 503 at /health until it stops, stops within 10 seconds, and loses nothing", async () => {
    const t = await createTable(server.url, { seats: ["open", "bot", "bot", "bot"], deck: makeDeck(), firstLeader: 0 });
    const me = await SeatClient.connect(server.url, t.seatTokens[0]!);
    await me.nextState();
    await post(server.url, "/test/tables/" + t.tableId + "/start");
    const dealt = await me.nextState((m) => m.phase === "play");

    const t0 = Date.now();
    server.kill("SIGTERM");
    let saw503 = false;
    for (let i = 0; i < 100; i++) {
      try {
        const res = await fetch(server.url + "/health");
        if (res.status === 503) {
          saw503 = true;
          break;
        }
      } catch {
        break;
      }
      await new Promise((r) => setTimeout(r, 10));
    }
    expect(saw503).toBe(true);
    const code = await server.exited;
    expect(Date.now() - t0).toBeLessThan(10000);
    expect(code).toBe(0);
    expect(await me.waitClosed()).not.toBeNull();

    await server.start();
    const again = await SeatClient.connect(server.url, t.seatTokens[0]!);
    const m = await again.nextState();
    expect(m.hand).toEqual(dealt.hand);
    expect(m.turn).toBe(0);
    again.close();
  }, 60000);
});

import { describe, it, expect, afterAll, beforeAll } from "vitest";
import { start } from "./server.js";
import { SeatClient, createTable, post } from "./client.js";
import { actAndWait, playHandOut } from "./drive.js";
import type { RunningServer } from "../../src/server/app.js";
import { makeDeck } from "../../src/rules/cards.js";

describe("the turn clock (R13)", () => {
  let server: RunningServer;
  beforeAll(async () => (server = await start()));
  afterAll(() => server.close());

  async function table(extra: object) {
    const t = await createTable(server.url, { seats: ["open", "open", "open", "open"], firstLeader: 0, deck: makeDeck(), ...extra });
    const seats = await Promise.all(t.seatTokens.map((tok) => SeatClient.connect(server.url, tok!)));
    await Promise.all(seats.map((s) => s.nextState()));
    return { t, seats };
  }

  it("tells every seat how much time is left", async () => {
    const { t, seats } = await table({ clockSeconds: 30 });
    await post(server.url, "/test/tables/" + t.tableId + "/start");
    const m = await seats[2].nextState();
    expect(m.clockSeconds).toBe(30);
    expect(m.clockMsLeft).toBeGreaterThan(28000);
    expect(m.clockMsLeft).toBeLessThanOrEqual(30000);
    await new Promise((r) => setTimeout(r, 1100));
    const again = await SeatClient.connect(server.url, t.seatTokens[2]!);
    const later = await again.nextState();
    expect(later.clockMsLeft).toBeLessThan(29000);
    expect(later.clockMsLeft).toBeGreaterThan(27000);
    [...seats, again].forEach((s) => s.close());
  });

  it("passes for a follower when the time runs out, and says so in timeout", async () => {
    const { t, seats } = await table({ clockSeconds: 0.4 });
    await post(server.url, "/test/tables/" + t.tableId + "/start");
    await seats[0].nextState();
    const played = await actAndWait(seats[0], { type: "play", cards: ["2S"] });
    expect(played.timeout).toBeNull();
    const m = await seats[3].nextState((x) => x.timeout !== null);
    expect(m.timeout).toEqual({ seat: 1, action: "pass" });
    expect(m.lastPlays[1]).toBe("pass");
    expect(m.turn).toBe(2);
    // The next accepted message clears it.
    const after = await actAndWait(seats[2], { type: "pass" }, m.version);
    expect(after.timeout).toBeNull();
    seats.forEach((s) => s.close());
  });

  it("doesn't play for a leader: the table waits, without end, with 0 seconds left", async () => {
    const { t, seats } = await table({ clockSeconds: 0.3 });
    await post(server.url, "/test/tables/" + t.tableId + "/start");
    const m = await seats[1].nextState((x) => x.timeout !== null);
    expect(m.timeout).toEqual({ seat: 0, action: "wait" });
    expect(m.turn).toBe(0);
    expect(m.cardsLeft).toEqual([27, 27, 27, 27]);
    expect(m.clockMsLeft).toBe(0);
    await new Promise((r) => setTimeout(r, 1000));
    const late = await SeatClient.connect(server.url, t.seatTokens[1]!);
    const still = await late.nextState();
    expect(still.turn).toBe(0);
    expect(still.timeout).toEqual({ seat: 0, action: "wait" });
    expect(still.clockMsLeft).toBe(0);
    const played = await actAndWait(seats[0], { type: "play", cards: ["2S"] });
    expect(played.timeout).toBeNull();
    expect(played.clockMsLeft).toBeGreaterThan(0);
    [...seats, late].forEach((s) => s.close());
  });

  it("gives the tribute card R7.3 picks and returns the lowest card R7.5 allows", async () => {
    // A clock of 1 second is far longer than the driver needs for each move of the first hand.
    const { t, seats } = await table({ clockSeconds: 1 });
    await post(server.url, "/test/tables/" + t.tableId + "/start");
    await Promise.all(seats.map((s) => s.nextState((m) => m.phase === "play")));
    await playHandOut(seats);
    const deck = makeDeck();
    [deck[104], deck[107]] = [deck[107], deck[104]];
    await post(server.url, "/test/tables/" + t.tableId + "/deck", { deck });
    await post(server.url, "/test/tables/" + t.tableId + "/start");
    const gave = await seats[0].nextState((x) => x.timeout?.action === "tribute" && x.phase === "returnTribute", 5000);
    expect(gave.tribute.exchanges.map((e: { card: string }) => e.card)).toContain("BJ");
    const returned = await seats[0].nextState((x) => x.phase === "play", 5000);
    expect(returned.timeout.action).toBe("returnTribute");
    const ex = returned.tribute.exchanges;
    expect(ex.every((e: { returned: string | null }) => e.returned !== null)).toBe(true);
    // At hand level 5, seat 0's lowest card is 2S and seat 2's is 2C.
    expect(ex.map((e: { returned: string }) => e.returned)).toEqual(["2S", "2C"]);
    const timeouts = seats[0].messages.filter((x) => x.type === "state" && x.handNumber === 2 && x.timeout).map((x) => x.timeout);
    expect(timeouts).toContainEqual({ seat: 1, action: "tribute" });
    expect(timeouts).toContainEqual({ seat: 3, action: "tribute" });
    expect(timeouts).toContainEqual({ seat: 0, action: "returnTribute" });
    expect(timeouts).toContainEqual({ seat: 2, action: "returnTribute" });
    seats.forEach((s) => s.close());
  });
});

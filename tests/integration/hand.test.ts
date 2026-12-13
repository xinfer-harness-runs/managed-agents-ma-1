import { describe, it, expect, afterAll, beforeAll } from "vitest";
import { start } from "./server.js";
import { SeatClient, createTable, post } from "./client.js";
import { actAndWait, playHandOut } from "./drive.js";
import type { RunningServer } from "../../src/server/app.js";
import { makeDeck } from "../../src/rules/cards.js";
import { allowedTribute } from "../../src/rules/game.js";

describe("a whole hand and the tribute through the seat protocol", () => {
  let server: RunningServer;
  beforeAll(async () => (server = await start()));
  afterAll(() => server.close());

  async function afterFirstHand() {
    const t = await createTable(server.url, { seats: ["open", "open", "open", "open"], firstLeader: 0, deck: makeDeck() });
    const seats = await Promise.all(t.seatTokens.map((tok) => SeatClient.connect(server.url, tok!)));
    await Promise.all(seats.map((s) => s.nextState()));
    await post(server.url, "/test/tables/" + t.tableId + "/start");
    await Promise.all(seats.map((s) => s.nextState((m) => m.phase === "play")));
    const end = await playHandOut(seats);
    return { t, seats, end };
  }

  it("plays a hand to its end and moves the winners up", async () => {
    const { seats, end } = await afterFirstHand();
    expect(end.phase).toBe("handOver");
    expect(end.finished).toEqual([0, 2, 3, 1]);
    expect(end.levels).toEqual(["5", "2"]);
    expect(end.pending).toEqual([]);
    expect(end.turn).toBeNull();
    expect(end.tribute).toBeNull();
    seats.forEach((s) => s.close());
  });

  it("refuses the tribute when the givers hold both big jokers; the 1st finisher leads", async () => {
    const { t, seats } = await afterFirstHand();
    await post(server.url, "/test/tables/" + t.tableId + "/deck", { deck: makeDeck() });
    expect((await post(server.url, "/test/tables/" + t.tableId + "/start")).status).toBe(200);
    const m = await seats[2].nextState((x) => x.handNumber === 2);
    expect(m.phase).toBe("play");
    expect(m.handLevel).toBe("5");
    expect(m.lastFinished).toEqual([0, 2, 3, 1]);
    expect(m.tribute).toEqual({ givers: [1, 3], refused: true, exchanges: [] });
    expect(m.turn).toBe(0);
    seats.forEach((s) => s.close());
  });

  it("gives and returns double tribute cards, and every seat sees the exchange", async () => {
    const { t, seats } = await afterFirstHand();
    const deck = makeDeck();
    [deck[104], deck[107]] = [deck[107], deck[104]]; // the second big joker goes to seat 0
    expect((await post(server.url, "/test/tables/" + t.tableId + "/deck", { deck })).status).toBe(200);
    await post(server.url, "/test/tables/" + t.tableId + "/start");
    const states = await Promise.all(seats.map((s) => s.nextState((x) => x.handNumber === 2)));
    for (const m of states) {
      expect(m.phase).toBe("tribute");
      expect(m.pending).toEqual([1, 3]);
      expect(m.turn).toBeNull();
      expect(m.tribute).toEqual({ givers: [1, 3], refused: false, exchanges: [] });
    }
    const card3 = allowedTribute(states[3].hand, 5)[0];

    seats[0].send({ type: "tribute", card: states[0].hand[0] });
    expect((await seats[0].nextError()).code).toBe("notYourTurn");
    seats[1].send({ type: "tribute", card: "2S" });
    expect((await seats[1].nextError()).code).toBe("badCards");
    seats[1].send({ type: "tribute", card: states[1].hand.find((c: string) => c !== "BJ") });
    expect((await seats[1].nextError()).code).toBe("illegal");

    let m = await actAndWait(seats[1], { type: "tribute", card: "BJ" });
    expect(m.pending).toEqual([3]);
    expect(m.cardsLeft).toEqual([27, 26, 27, 27]);
    m = await actAndWait(seats[3], { type: "tribute", card: card3 }, m.version);
    expect(m.phase).toBe("returnTribute");
    expect(m.pending).toEqual([0, 2]);
    expect(m.tribute.exchanges).toEqual([
      { from: 1, to: 0, card: "BJ", returned: null },
      { from: 3, to: 2, card: card3, returned: null },
    ]);
    expect(m.cardsLeft).toEqual([28, 26, 28, 26]);

    seats[0].send({ type: "returnTribute", card: "BJ" });
    expect((await seats[0].nextError()).code).toBe("illegal");
    m = await actAndWait(seats[0], { type: "returnTribute", card: "4S" }, m.version);
    m = await actAndWait(seats[2], { type: "returnTribute", card: "4S" }, m.version);
    expect(m.phase).toBe("play");
    expect(m.turn).toBe(1);
    expect(m.cardsLeft).toEqual([27, 27, 27, 27]);
    const seen = await seats[1].nextState((x) => x.phase === "play");
    expect(seen.tribute.exchanges).toEqual([
      { from: 1, to: 0, card: "BJ", returned: "4S" },
      { from: 3, to: 2, card: card3, returned: "4S" },
    ]);
    expect(seen.hand).toContain("4S");
    expect(seen.lastFinished).toEqual([0, 2, 3, 1]);
    seats.forEach((s) => s.close());
  });
});

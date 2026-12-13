import { describe, it, expect, afterAll, beforeAll } from "vitest";
import { start } from "./server.js";
import { SeatClient, createTable, post } from "./client.js";
import type { RunningServer } from "../../src/server/app.js";
import { makeDeck } from "../../src/rules/cards.js";

describe("the seat protocol (section 4.2)", () => {
  let server: RunningServer;
  beforeAll(async () => (server = await start()));
  afterAll(() => server.close());

  async function fourSeats(extra: object = {}) {
    const t = await createTable(server.url, { seats: ["open", "open", "open", "open"], firstLeader: 0, deck: makeDeck(), ...extra });
    const seats = await Promise.all(t.seatTokens.map((tok) => SeatClient.connect(server.url, tok!)));
    await Promise.all(seats.map((s) => s.nextState()));
    return { t, seats };
  }

  it("closes a connection with an unknown token", async () => {
    const c = await SeatClient.connect(server.url, "no-such-token");
    expect(await c.waitClosed()).not.toBeNull();
  });

  it("sends the state on connecting", async () => {
    const t = await createTable(server.url, { seats: ["open", "bot", "bot", "open"] });
    const c = await SeatClient.connect(server.url, t.seatTokens[3]!);
    const m = await c.nextState();
    expect(m).toMatchObject({
      type: "state",
      tableId: t.tableId,
      matchId: t.matchId,
      seat: 3,
      hand: [],
      phase: "waiting",
      pending: [],
      turn: null,
      levels: ["2", "2"],
      handLevel: null,
      trick: { top: null },
      lastPlays: [null, null, null, null],
      finished: [],
      cardsLeft: [0, 0, 0, 0],
      winner: null,
      lastFinished: null,
      tribute: null,
      timeout: null,
    });
    c.close();
  });

  it("sends every seat its own state after the deal", async () => {
    const { t, seats } = await fourSeats();
    expect((await post(server.url, "/test/tables/" + t.tableId + "/start")).status).toBe(200);
    const states = await Promise.all(seats.map((s) => s.nextState()));
    const deck = makeDeck();
    states.forEach((m, seat) => {
      expect(m.seat).toBe(seat);
      expect(m.phase).toBe("play");
      expect(m.hand).toEqual(deck.filter((_, i) => i % 4 === seat));
      expect(m.pending).toEqual([0]);
      expect(m.turn).toBe(0);
      expect(m.handLevel).toBe("2");
      expect(m.trick).toEqual({ leader: 0, top: null });
      expect(m.cardsLeft).toEqual([27, 27, 27, 27]);
    });
    seats.forEach((s) => s.close());
  });

  it("refuses bad messages with an error to the sender only, and keeps the connection open", async () => {
    const { t, seats } = await fourSeats();
    await post(server.url, "/test/tables/" + t.tableId + "/start");
    await Promise.all(seats.map((s) => s.nextState()));
    const [a, b] = seats;

    a.send("not json");
    expect(await a.nextError()).toMatchObject({ type: "error", code: "badMessage", message: expect.any(String) });
    a.send({ type: "dance" });
    expect((await a.nextError()).code).toBe("badMessage");
    // A page asks whether the connection still works; only it gets the answer.
    a.send({ type: "ping" });
    expect((await a.next()).type).toBe("pong");
    a.send({ type: "play" });
    expect((await a.nextError()).code).toBe("badMessage");
    a.send({ type: "tribute" });
    expect((await a.nextError()).code).toBe("badMessage");
    a.send([1, 2]);
    expect((await a.nextError()).code).toBe("badMessage");

    b.send({ type: "play", cards: ["3S"] });
    expect((await b.nextError()).code).toBe("notYourTurn");
    b.send({ type: "pass" });
    expect((await b.nextError()).code).toBe("notYourTurn");
    b.send({ type: "tribute", card: "3S" });
    expect((await b.nextError()).code).toBe("notYourTurn");

    a.send({ type: "play", cards: ["1X"] });
    expect((await a.nextError()).code).toBe("badCards");
    a.send({ type: "play", cards: ["5S"] });
    expect((await a.nextError()).code).toBe("badCards");
    a.send({ type: "play", cards: [3] });
    expect((await a.nextError()).code).toBe("badCards");
    a.send({ type: "play", cards: ["2S", "6S"] });
    expect((await a.nextError()).code).toBe("illegal");
    a.send({ type: "pass" });
    expect((await a.nextError()).code).toBe("illegal");

    // Nothing changed, and nobody else heard of it.
    expect(a.closed).toBeNull();
    expect(seats[2].messages.filter((m) => m.type === "error")).toEqual([]);
    a.send({ type: "play", cards: ["2S"] });
    const after = await seats[2].nextState();
    expect(after.cardsLeft).toEqual([26, 27, 27, 27]);
    expect(seats[2].messages.filter((m) => m.type === "state")).toHaveLength(3);
    seats.forEach((s) => s.close());
  });

  it("a seat that connects again gets the current state", async () => {
    const { t, seats } = await fourSeats();
    await post(server.url, "/test/tables/" + t.tableId + "/start");
    await seats[0].nextState();
    seats[0].send({ type: "play", cards: ["2S"] });
    await seats[1].nextState((m) => m.turn === 1);
    seats[1].close();
    await seats[1].waitClosed();
    const again = await SeatClient.connect(server.url, t.seatTokens[1]!);
    const m = await again.nextState();
    expect(m.turn).toBe(1);
    expect(m.cardsLeft).toEqual([26, 27, 27, 27]);
    expect(m.lastPlays[0]).toEqual({ cards: ["2S"] });
    expect(m.trick).toEqual({ leader: 0, top: { seat: 0, cards: ["2S"] } });
    seats.forEach((s) => s.close());
    again.close();
  });
});

import { describe, it, expect } from "vitest";
import {
  newMatch, dealHands, act, pendingSeats, allowedTribute, allowedReturn, clockActions, type GameState,
} from "../../src/rules/game.js";
import { cards } from "./helpers.js";

/** The deal of a new hand after a hand that finished in `order`, with each seat holding the given cards. */
function nextHand(order: number[], hands: string[], levels: [number, number] = [3, 2]): GameState {
  const s = newMatch({ levels });
  s.phase = "handOver";
  s.handNumber = 1;
  s.finished = order;
  s.levelTeam = (order[0] % 2) as 0 | 1;
  return dealHands(s, hands.map(cards), 0);
}

function must(s: GameState, seat: number, action: Parameters<typeof act>[2]): GameState {
  const r = act(s, seat, action);
  if (!r.ok) throw new Error(r.code + ": " + r.message);
  return r.state;
}

describe("which cards may go (R7.3, R7.5)", () => {
  it("the tribute card is the highest card, not counting wild hearts; any card of that rank", () => {
    expect(allowedTribute(cards("3S BJ SJ BJ"), 2)).toEqual(["BJ", "BJ"]);
    expect(allowedTribute(cards("5H AS KD 3C"), 5)).toEqual(["AS"]);
    expect(allowedTribute(cards("5H 5S 5C AS"), 5)).toEqual(["5S", "5C"]);
    expect(allowedTribute(cards("2S AS"), 2)).toEqual(["2S"]);
  });

  it("the returned card is a 2 to 10 of any suit, whatever the level", () => {
    expect(allowedReturn(cards("10S JD 2C BJ"), 2)).toEqual(["10S", "2C"]);
    expect(allowedReturn(cards("10S 10H QC"), 10)).toEqual(["10S", "10H"]);
  });

  it("a player with no card from 2 to 10 returns their lowest card", () => {
    expect(allowedReturn(cards("QS JD JC BJ"), 2)).toEqual(["JD", "JC"]);
    expect(allowedReturn(cards("JS AS SJ"), 11)).toEqual(["AS"]);
  });
});

describe("single tribute (R7.1)", () => {
  const hands = ["3S 4S", "6S 7S", "8S 9S", "BJ KS 9C QD"];

  it("the 4th finisher gives the 1st finisher their highest card, gets a card back, and leads", () => {
    let s = nextHand([0, 1, 2, 3], hands);
    expect(s.phase).toBe("tribute");
    expect(s.handLevel).toBe(3);
    expect(s.lastFinished).toEqual([0, 1, 2, 3]);
    expect(pendingSeats(s)).toEqual([3]);
    expect(s.turn).toBeNull();
    expect(s.tribute).toMatchObject({ givers: [3], refused: false, exchanges: [] });

    expect(act(s, 3, { type: "tribute", card: "KS" })).toMatchObject({ ok: false, code: "illegal" });
    expect(act(s, 3, { type: "tribute", card: "SJ" })).toMatchObject({ ok: false, code: "badCards" });
    expect(act(s, 3, { type: "tribute", card: "XX" })).toMatchObject({ ok: false, code: "badCards" });
    expect(act(s, 0, { type: "tribute", card: "4S" })).toMatchObject({ ok: false, code: "notYourTurn" });
    expect(act(s, 3, { type: "play", cards: ["BJ"] })).toMatchObject({ ok: false, code: "notYourTurn" });
    expect(act(s, 0, { type: "returnTribute", card: "4S" })).toMatchObject({ ok: false, code: "notYourTurn" });

    s = must(s, 3, { type: "tribute", card: "BJ" });
    expect(s.phase).toBe("returnTribute");
    expect(pendingSeats(s)).toEqual([0]);
    expect(s.tribute!.exchanges).toEqual([{ from: 3, to: 0, card: "BJ", returned: null }]);
    expect(s.hands[0]).toEqual(["3S", "4S", "BJ"]);
    expect(s.hands[3]).toEqual(["KS", "9C", "QD"]);

    expect(act(s, 0, { type: "returnTribute", card: "BJ" })).toMatchObject({ ok: false, code: "illegal" });
    expect(act(s, 3, { type: "returnTribute", card: "9C" })).toMatchObject({ ok: false, code: "notYourTurn" });
    expect(act(s, 0, { type: "returnTribute", card: "9S" })).toMatchObject({ ok: false, code: "badCards" });
    s = must(s, 0, { type: "returnTribute", card: "4S" });
    expect(s.tribute!.exchanges).toEqual([{ from: 3, to: 0, card: "BJ", returned: "4S" }]);
    expect(s.hands[3]).toEqual(["KS", "9C", "QD", "4S"]);
    expect(s.phase).toBe("play");
    expect(s.turn).toBe(3);
    expect(s.trick.leader).toBe(3);
    expect(pendingSeats(s)).toEqual([3]);
  });

  it("happens when the 1st and 2nd finishers are not partners, whatever the 3rd", () => {
    const s = nextHand([2, 3, 1, 0], hands);
    expect(s.tribute!.givers).toEqual([0]);
    expect(pendingSeats(s)).toEqual([0]);
  });
});

describe("double tribute (R7.2)", () => {
  it("both players of the other team give; the higher card goes to the 1st finisher; its giver leads", () => {
    let s = nextHand([0, 2, 1, 3], ["3S 4S", "QS 5C", "8S 9S", "AS 6D"]);
    expect(s.tribute).toMatchObject({ givers: [1, 3], refused: false, exchanges: [] });
    expect(pendingSeats(s)).toEqual([1, 3]);
    s = must(s, 1, { type: "tribute", card: "QS" });
    expect(s.phase).toBe("tribute");
    expect(pendingSeats(s)).toEqual([3]);
    expect(s.tribute!.exchanges).toEqual([]);
    expect(s.hands[1]).toEqual(["5C"]);
    s = must(s, 3, { type: "tribute", card: "AS" });
    expect(s.phase).toBe("returnTribute");
    expect(s.tribute!.exchanges).toEqual([
      { from: 3, to: 0, card: "AS", returned: null },
      { from: 1, to: 2, card: "QS", returned: null },
    ]);
    expect(pendingSeats(s)).toEqual([0, 2]);
    s = must(s, 2, { type: "returnTribute", card: "8S" });
    expect(s.phase).toBe("returnTribute");
    expect(pendingSeats(s)).toEqual([0]);
    s = must(s, 0, { type: "returnTribute", card: "3S" });
    expect(s.phase).toBe("play");
    expect(s.turn).toBe(3);
    expect(s.hands[1]).toEqual(["5C", "8S"]);
    expect(s.hands[3]).toEqual(["6D", "3S"]);
  });

  it("with equal cards, the 1st finisher gets the card of the giver next after them, who leads", () => {
    let s = nextHand([0, 2, 3, 1], ["3S 4S", "AS 5C", "8S 9S", "AD 6D"]);
    s = must(s, 3, { type: "tribute", card: "AD" });
    s = must(s, 1, { type: "tribute", card: "AS" });
    expect(s.tribute!.exchanges).toEqual([
      { from: 1, to: 0, card: "AS", returned: null },
      { from: 3, to: 2, card: "AD", returned: null },
    ]);
    s = must(s, 0, { type: "returnTribute", card: "3S" });
    s = must(s, 2, { type: "returnTribute", card: "8S" });
    expect(s.turn).toBe(1);

    let t = nextHand([2, 0, 1, 3], ["3S 4S", "AS 5C", "8S 9S", "AD 6D"]);
    t = must(t, 1, { type: "tribute", card: "AS" });
    t = must(t, 3, { type: "tribute", card: "AD" });
    expect(t.tribute!.exchanges[0]).toEqual({ from: 3, to: 2, card: "AD", returned: null });
    t = must(t, 0, { type: "returnTribute", card: "3S" });
    t = must(t, 2, { type: "returnTribute", card: "8S" });
    expect(t.turn).toBe(3);
  });
});

describe("refusing tribute (R7.4)", () => {
  it("single: the one giver holds both big jokers; the 1st finisher leads", () => {
    const s = nextHand([1, 2, 0, 3], ["3S", "4S", "5S", "BJ BJ 6S"]);
    expect(s.tribute).toMatchObject({ givers: [3], refused: true, exchanges: [] });
    expect(s.phase).toBe("play");
    expect(s.turn).toBe(1);
  });

  it("single: one big joker is not enough", () => {
    const s = nextHand([1, 2, 0, 3], ["BJ", "4S", "5S", "BJ 6S"]);
    expect(s.tribute!.refused).toBe(false);
    expect(s.phase).toBe("tribute");
  });

  it("double: the two givers together hold both big jokers", () => {
    const s = nextHand([0, 2, 1, 3], ["3S", "BJ 4S", "5S", "BJ 6S"]);
    expect(s.tribute).toMatchObject({ givers: [1, 3], refused: true });
    expect(s.turn).toBe(0);
    const t = nextHand([3, 1, 0, 2], ["BJ BJ 3S", "4S", "5S", "6S"]);
    expect(t.tribute).toMatchObject({ givers: [0, 2], refused: true });
    expect(t.turn).toBe(3);
  });
});

describe("the turn clock's actions (R13)", () => {
  it("gives the card R7.3 picks and returns the lowest card R7.5 allows", () => {
    let s = nextHand([0, 2, 1, 3], ["3S 4S", "QS 5C", "8S 9S", "AS 6D"]);
    expect(clockActions(s)).toEqual([
      { seat: 1, action: { type: "tribute", card: "QS" } },
      { seat: 3, action: { type: "tribute", card: "AS" } },
    ]);
    s = must(s, 1, { type: "tribute", card: "QS" });
    s = must(s, 3, { type: "tribute", card: "AS" });
    expect(clockActions(s)).toEqual([
      { seat: 0, action: { type: "returnTribute", card: "4S" } },
      { seat: 2, action: { type: "returnTribute", card: "8S" } },
    ]);
  });

  it("passes for a follower and waits for a leader", () => {
    let s = nextHand([1, 2, 0, 3], ["3S", "4S 7S", "5S", "BJ BJ 6S"]);
    expect(clockActions(s)).toEqual([{ seat: 1, action: null }]);
    s = must(s, 1, { type: "play", cards: ["4S"] });
    expect(clockActions(s)).toEqual([{ seat: 2, action: { type: "pass" } }]);
  });

  it("has nothing to do when nobody is pending", () => {
    expect(clockActions(newMatch())).toEqual([]);
  });
});

import { describe, it, expect } from "vitest";
import { newMatch, dealHand, act, pendingSeats, type GameState } from "../../src/rules/game.js";
import { makeDeck } from "../../src/rules/cards.js";
import { cards } from "./helpers.js";

/** A hand in the play phase where each seat holds exactly the given cards. */
function handWith(hands: string[], leader: number, level = 2): GameState {
  const s = dealHand(newMatch({ levels: [level, level] }), makeDeck(), leader);
  s.hands = hands.map(cards);
  return s;
}

function must(s: GameState, seat: number, action: Parameters<typeof act>[2]): GameState {
  const r = act(s, seat, action);
  if (!r.ok) throw new Error(r.code + ": " + r.message);
  return r.state;
}

describe("dealing the first hand", () => {
  it("deals 27 cards each at level 2 and the chosen leader leads (R5.6)", () => {
    const s = dealHand(newMatch(), makeDeck(), 2);
    expect(s.phase).toBe("play");
    expect(s.hands.map((h) => h.length)).toEqual([27, 27, 27, 27]);
    expect(s.handLevel).toBe(2);
    expect(s.turn).toBe(2);
    expect(s.trick).toEqual({ leader: 2, top: null, passed: [] });
    expect(pendingSeats(s)).toEqual([2]);
    expect(s.tribute).toBeNull();
    expect(s.lastFinished).toBeNull();
  });

  it("plays the first hand at the level of the level team", () => {
    const s = dealHand(newMatch({ levels: [5, 9], levelTeam: 1 }), makeDeck(), 0);
    expect(s.handLevel).toBe(9);
  });

  it("starts waiting", () => {
    const s = newMatch();
    expect(s.phase).toBe("waiting");
    expect(pendingSeats(s)).toEqual([]);
    expect(s.levels).toEqual([2, 2]);
  });
});

describe("a hand's flow (R5)", () => {
  it("leading, following and passing go round in seat order", () => {
    let s = handWith(["3S 4S 9S", "5S 6S", "7S 8S", "9D 10S"], 0);
    s = must(s, 0, { type: "play", cards: ["3S"] });
    expect(s.turn).toBe(1);
    expect(s.trick.top).toEqual({ seat: 0, cards: ["3S"], reading: { type: "single", value: 3, size: 1 } });
    expect(s.lastPlays[0]).toEqual({ cards: ["3S"] });
    s = must(s, 1, { type: "play", cards: ["5S"] });
    s = must(s, 2, { type: "pass" });
    expect(s.lastPlays[2]).toBe("pass");
    expect(s.turn).toBe(3);
    s = must(s, 3, { type: "pass" });
    expect(s.turn).toBe(0);
    expect(s.hands[1]).toEqual(["6S"]);
  });

  it("the trick ends when every other player holding cards has passed once, and the last player to play leads", () => {
    let s = handWith(["3S 4S 9S", "5S 6S", "7S 8S", "9D 10S"], 0);
    s = must(s, 0, { type: "play", cards: ["3S"] });
    s = must(s, 1, { type: "play", cards: ["5S"] });
    s = must(s, 2, { type: "pass" });
    s = must(s, 3, { type: "pass" });
    s = must(s, 0, { type: "pass" });
    expect(s.trick).toEqual({ leader: 1, top: null, passed: [] });
    expect(s.turn).toBe(1);
    expect(s.lastPlays).toEqual([null, null, null, null]);
  });

  it("refuses a pass by the leader", () => {
    const s = handWith(["3S 4S", "5S", "7S", "9D"], 0);
    const r = act(s, 0, { type: "pass" });
    expect(r).toMatchObject({ ok: false, code: "illegal" });
  });

  it("refuses plays out of turn", () => {
    const s = handWith(["3S 4S", "5S", "7S", "9D"], 0);
    expect(act(s, 1, { type: "play", cards: ["5S"] })).toMatchObject({ ok: false, code: "notYourTurn" });
    expect(act(s, 1, { type: "pass" })).toMatchObject({ ok: false, code: "notYourTurn" });
    expect(act(s, 1, { type: "tribute", card: "5S" })).toMatchObject({ ok: false, code: "notYourTurn" });
    expect(act(s, 1, { type: "returnTribute", card: "5S" })).toMatchObject({ ok: false, code: "notYourTurn" });
  });

  it("refuses cards the seat doesn't hold or that don't exist", () => {
    const s = handWith(["3S 4S", "5S", "7S", "9D"], 0);
    expect(act(s, 0, { type: "play", cards: ["5S"] })).toMatchObject({ ok: false, code: "badCards" });
    expect(act(s, 0, { type: "play", cards: ["3S", "3S"] })).toMatchObject({ ok: false, code: "badCards" });
    expect(act(s, 0, { type: "play", cards: ["ZZ"] })).toMatchObject({ ok: false, code: "badCards" });
  });

  it("refuses cards that make no combination, and plays that don't beat the top", () => {
    let s = handWith(["3S 4S", "5S 2D", "7S", "9D"], 0);
    expect(act(s, 0, { type: "play", cards: ["3S", "4S"] })).toMatchObject({ ok: false, code: "illegal" });
    expect(act(s, 0, { type: "play", cards: [] })).toMatchObject({ ok: false, code: "illegal" });
    s = must(s, 0, { type: "play", cards: ["4S"] });
    expect(act(s, 1, { type: "play", cards: ["3S"] })).toMatchObject({ ok: false, code: "badCards" });
    expect(act(s, 1, { type: "play", cards: ["5S", "2D"] })).toMatchObject({ ok: false, code: "illegal" });
    const refused = act(s, 1, { type: "play", cards: ["5S", "2D"] });
    expect(refused.ok).toBe(false);
    expect(s.turn).toBe(1);
  });

  it("a player with no cards left is skipped (R5.2), and finishing is recorded (R5.5)", () => {
    let s = handWith(["3S", "5S 6S", "7S 8S", "9D 10S"], 0);
    s = must(s, 0, { type: "play", cards: ["3S"] });
    expect(s.finished).toEqual([0]);
    s = must(s, 1, { type: "pass" });
    s = must(s, 2, { type: "pass" });
    s = must(s, 3, { type: "play", cards: ["9D"] });
    expect(s.turn).toBe(1);
  });

  it("when the last player to play has no cards left, the lead goes to the partner (R5.4)", () => {
    let s = handWith(["3S", "5S 6S", "7S 8S", "2D 10S"], 0);
    s = must(s, 0, { type: "play", cards: ["3S"] });
    s = must(s, 1, { type: "pass" });
    s = must(s, 2, { type: "pass" });
    s = must(s, 3, { type: "pass" });
    expect(s.turn).toBe(2);
    expect(s.trick.leader).toBe(2);
  });

  it("the partner must pass too before taking the lead", () => {
    let s = handWith(["3S", "5S 6S", "7S 8S", "2D 10S"], 0);
    s = must(s, 0, { type: "play", cards: ["3S"] });
    s = must(s, 1, { type: "pass" });
    s = must(s, 2, { type: "play", cards: ["7S"] });
    expect(s.turn).toBe(3);
  });
});

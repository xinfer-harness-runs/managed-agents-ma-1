import { describe, it, expect } from "vitest";
import { newMatch, dealHand, act, pendingSeats, finishOrder, levelChange, type GameState } from "../../src/rules/game.js";
import { makeDeck } from "../../src/rules/cards.js";
import { cards } from "./helpers.js";

function handWith(hands: string[], leader: number, levels: [number, number] = [2, 2], levelTeam: 0 | 1 = 0): GameState {
  const s = dealHand(newMatch({ levels, levelTeam }), makeDeck(), leader);
  s.hands = hands.map(cards);
  return s;
}

function must(s: GameState, seat: number, action: Parameters<typeof act>[2]): GameState {
  const r = act(s, seat, action);
  if (!r.ok) throw new Error(r.code + ": " + r.message);
  return r.state;
}

/** Each seat in turn plays its one card, starting with seat 0, so the finishing order is 0, 1, 2, ... */
function playOut(s: GameState, order: number[]): GameState {
  for (const seat of order) {
    while (s.turn !== seat) s = must(s, s.turn!, { type: "pass" });
    s = must(s, seat, { type: "play", cards: [s.hands[seat][0]] });
    if (s.phase !== "play") break;
  }
  return s;
}

describe("the finishing order (R6.1)", () => {
  it("the hand ends when both players of a team have finished; the rest finish in turn order", () => {
    expect(finishOrder([0, 2], [0, 1, 0, 1])).toEqual([0, 2, 3, 1]);
    expect(finishOrder([1, 3], [1, 0, 1, 0])).toEqual([1, 3, 0, 2]);
    expect(finishOrder([0, 1, 2], [0, 0, 0, 5])).toEqual([0, 1, 2, 3]);
  });

  it("ends a hand as soon as one team has both finished", () => {
    let s = handWith(["3S", "4S 4D", "5S", "6S 6D"], 0);
    s = must(s, 0, { type: "play", cards: ["3S"] });
    s = must(s, 1, { type: "pass" });
    s = must(s, 2, { type: "play", cards: ["5S"] });
    expect(s.phase).toBe("handOver");
    expect(s.finished).toEqual([0, 2, 3, 1]);
    expect(s.turn).toBeNull();
    expect(pendingSeats(s)).toEqual([]);
    expect(s.levels).toEqual([5, 2]);
    expect(s.levelTeam).toBe(0);
  });
});

describe("level changes (R6.2, R6.3)", () => {
  it("moves the winning team up 3, 2 or 1 by the partner's place", () => {
    expect(levelChange([0, 2, 1, 3])).toEqual({ team: 0, up: 3 });
    expect(levelChange([1, 0, 3, 2])).toEqual({ team: 1, up: 2 });
    expect(levelChange([2, 1, 3, 0])).toEqual({ team: 0, up: 1 });
  });

  it("partner 3rd: up 2; the other team doesn't change; the next hand is at the winners' level (R1.4)", () => {
    let s = handWith(["3S 3D", "4S", "5S", "6S"], 1, [2, 4]);
    s = playOut(s, [1, 2, 3]);
    expect(s.phase).toBe("handOver");
    expect(s.finished).toEqual([1, 2, 3, 0]);
    expect(s.levels).toEqual([2, 6]);
    expect(s.levelTeam).toBe(1);
    expect(s.lastFinished).toBeNull();
  });

  it("partner 4th: up 1", () => {
    let s = handWith(["3S", "4S", "5S 5D", "6S"], 0, [3, 2], 1);
    s = playOut(s, [0, 1, 3]);
    expect(s.finished).toEqual([0, 1, 3, 2]);
    expect(s.levels).toEqual([4, 2]);
  });

  it("a level never goes above A: a team at Q moving up 3 goes to A", () => {
    let s = handWith(["3S", "4S 4D", "5S", "6S 6D"], 0, [12, 2]);
    s = playOut(s, [0, 2]);
    expect(s.levels).toEqual([14, 2]);
    expect(s.phase).toBe("handOver");
    expect(s.winner).toBeNull();
  });

  it("deals the next hand at the level of the team whose player finished first", () => {
    let s = handWith(["3S 3D", "4S", "5S", "6S"], 1, [2, 4]);
    s = playOut(s, [1, 2, 3]);
    s = dealHand(s, makeDeck(), 0);
    expect(s.handLevel).toBe(6);
    expect(s.lastFinished).toEqual([1, 2, 3, 0]);
    expect(s.finished).toEqual([]);
    expect(s.handNumber).toBe(2);
  });

  it("refuses actions once the hand is over", () => {
    let s = handWith(["3S", "4S 4D", "5S", "6S 6D"], 0);
    s = playOut(s, [0, 2]);
    expect(act(s, 1, { type: "pass" })).toMatchObject({ ok: false, code: "notYourTurn" });
  });
});

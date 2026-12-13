import { describe, it, expect } from "vitest";
import { newMatch, dealHands, act, type GameState } from "../../src/rules/game.js";
import { cards } from "./helpers.js";

/** A first hand at the given levels where seats finish in `order`: each seat holds one card, leader first. */
function finishHand(levels: [number, number], levelTeam: 0 | 1, order: number[]): GameState {
  // Seat order[0] leads its single card; the rest pass or play higher until the order is made.
  const hands = ["", "", "", ""];
  const ranks = ["3", "4", "5", "6"];
  order.forEach((seat, i) => (hands[seat] = ranks[i] + "S " + ranks[i] + "D"));
  let s = dealHands(newMatch({ levels, levelTeam }), hands.map(cards), order[0]);
  for (const seat of order) {
    while (s.turn !== seat) s = step(s, s.turn!, { type: "pass" });
    s = step(s, seat, { type: "play", cards: [...s.hands[seat]] });
    if (s.phase !== "play") break;
  }
  return s;
}

function step(s: GameState, seat: number, action: Parameters<typeof act>[2]): GameState {
  const r = act(s, seat, action);
  if (!r.ok) throw new Error(r.code + ": " + r.message);
  return r.state;
}

describe("winning a match (R8)", () => {
  it("a team at A wins a hand played at A with the partner 2nd", () => {
    const s = finishHand([14, 9], 0, [0, 2, 1, 3]);
    expect(s.phase).toBe("matchOver");
    expect(s.winner).toBe(0);
    expect(s.levels).toEqual([14, 9]);
  });

  it("a team at A wins a hand played at A with the partner 3rd", () => {
    const s = finishHand([14, 9], 0, [2, 1, 0, 3]);
    expect(s.phase).toBe("matchOver");
    expect(s.winner).toBe(0);
  });

  it("with the partner 4th, the team stays at A and the match goes on (R8.2)", () => {
    const s = finishHand([14, 9], 0, [0, 1, 3, 2]);
    expect(s.phase).toBe("handOver");
    expect(s.winner).toBeNull();
    expect(s.levels).toEqual([14, 9]);
  });

  it("the other team at A wins a hand played at A too", () => {
    const s = finishHand([14, 14], 0, [1, 3, 0, 2]);
    expect(s.winner).toBe(1);
  });

  it("a team at A doesn't win a hand played at the other team's level", () => {
    const s = finishHand([14, 9], 1, [0, 2, 1, 3]);
    expect(s.phase).toBe("handOver");
    expect(s.winner).toBeNull();
    expect(s.levels).toEqual([14, 9]);
    expect(s.levelTeam).toBe(0);
  });

  it("a team that reaches A by moving up has not won yet (R8.3)", () => {
    const s = finishHand([12, 2], 0, [0, 2, 1, 3]);
    expect(s.levels).toEqual([14, 2]);
    expect(s.phase).toBe("handOver");
    expect(s.winner).toBeNull();
  });

  it("a team not at A that finishes 1st and 2nd at a hand played at A moves up and doesn't win", () => {
    const s = finishHand([14, 9], 0, [1, 3, 0, 2]);
    expect(s.levels).toEqual([14, 12]);
    expect(s.winner).toBeNull();
    expect(s.levelTeam).toBe(1);
  });

  it("refuses every action once the match is over", () => {
    const s = finishHand([14, 9], 0, [0, 2, 1, 3]);
    expect(act(s, 1, { type: "pass" })).toMatchObject({ ok: false, code: "notYourTurn" });
    expect(act(s, 1, { type: "tribute", card: "4S" })).toMatchObject({ ok: false, code: "notYourTurn" });
  });
});

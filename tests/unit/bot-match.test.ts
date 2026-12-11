import { describe, it, expect } from "vitest";
import { botAction } from "../../src/rules/strategy.js";
import { newMatch, dealHand, act, pendingSeats, type GameState } from "../../src/rules/game.js";
import { makeDeck, shuffle, rankCode } from "../../src/rules/cards.js";

function view(s: GameState, seat: number) {
  return {
    phase: s.phase,
    seat,
    hand: s.hands[seat],
    handLevel: s.handLevel === null ? null : rankCode(s.handLevel),
    pending: pendingSeats(s),
    cardsLeft: s.hands.map((h) => h.length),
    trick: { leader: s.trick.leader, top: s.trick.top },
    topReading: s.trick.top?.reading ?? null,
  };
}

describe("four bots play whole matches", () => {
  it("never get stuck, and every match ends with a winner at A", () => {
    let seed = 42;
    const rng = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let match = 0; match < 3; match++) {
      let s = newMatch();
      let hands = 0;
      while (s.phase !== "matchOver") {
        s = dealHand(s, shuffle(makeDeck(), rng), Math.floor(rng() * 4));
        hands++;
        let moves = 0;
        while (s.phase !== "handOver" && s.phase !== "matchOver") {
          const seat = pendingSeats(s)[0];
          const action = botAction(view(s, seat))!;
          const r = act(s, seat, action);
          if (!r.ok) throw new Error(r.code + " " + r.message + " " + JSON.stringify(action));
          s = r.state;
          if (++moves > 2000) throw new Error("hand did not end");
        }
        if (hands > 300) throw new Error("match did not end");
      }
      expect(s.winner === 0 || s.winner === 1).toBe(true);
      expect(s.levels[s.winner!]).toBe(14);
    }
  });
});

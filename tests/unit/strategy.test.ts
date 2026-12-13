import { describe, it, expect } from "vitest";
import { candidatePlays, hint, botAction } from "../../src/rules/strategy.js";
import { classify } from "../../src/rules/combos.js";
import { followReading } from "../../src/rules/compare.js";
import { makeDeck, shuffle, deal } from "../../src/rules/cards.js";
import { holds } from "../../src/rules/game.js";
import { cards } from "./helpers.js";

const top = (s: string, level = 2) => classify(cards(s), level)!;

describe("candidate plays", () => {
  it("finds plays of every kind in a hand, wild hearts included", () => {
    const hand = cards("3S 3D 4C 4S 5S 5H 6D 7C 7H 7S 7D SJ SJ BJ BJ 2H 2H");
    const kinds = new Set(candidatePlays(hand, 2).map((p) => classify(p, 2)?.type));
    for (const k of ["single", "pair", "triple", "fullHouse", "straight", "threePairs", "twoTriples", "bomb", "fourJokers"]) {
      expect(kinds).toContain(k);
    }
    const flush = candidatePlays(cards("3H 4H 5H 6H 7H 9S"), 2).map((p) => classify(p, 2)?.type);
    expect(flush).toContain("straightFlush");
  });

  it("only proposes cards from the hand", () => {
    const hand = cards("3S 3D 4C 4S 5S 5H 6D 7C 2H 2H");
    for (const p of candidatePlays(hand, 2)) expect(holds(hand, p)).toBe(true);
  });
});

describe("hint", () => {
  it("leads the lowest cards, as many of them as make one combination", () => {
    expect(hint(cards("3S 3D 3C 9S KD"), 2, null)).toEqual(["3S", "3D", "3C"]);
    expect(hint(cards("9S KD"), 2, null)).toEqual(["9S"]);
  });

  it("leads a joker or a wild heart when nothing else is left", () => {
    expect(hint(cards("BJ"), 2, null)).toEqual(["BJ"]);
    expect(hint(cards("2H"), 2, null)).toEqual(["2H"]);
  });

  it("follows with the lowest play of the same kind that beats the top", () => {
    expect(hint(cards("3S 9S KD AS"), 2, top("8D"))).toEqual(["9S"]);
    expect(hint(cards("9S 9D KD KS"), 2, top("8D 8C"))).toEqual(["9S", "9D"]);
  });

  it("follows with a bomb when nothing else beats the top", () => {
    expect(hint(cards("4S 4D 4C 4H 3S"), 2, top("AD"))).toEqual(["4S", "4D", "4C", "4H"]);
  });

  it("finds nothing when nothing beats the top", () => {
    expect(hint(cards("3S 5D"), 2, top("AD"))).toBeNull();
    expect(hint(cards("3S 5D"), 2, top("AD AC"))).toBeNull();
  });

  it("always gives a legal play on random hands", () => {
    let seed = 7;
    const rng = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let round = 0; round < 40; round++) {
      const hands = deal(shuffle(makeDeck(), rng));
      const level = 2 + (round % 13);
      const hand = hands[0].slice(0, 5 + (round % 23));
      const lead = hint(hand, level, null)!;
      expect(classify(lead, level)).not.toBeNull();
      expect(holds(hand, lead)).toBe(true);
      const t = classify(lead, level)!;
      const answer = hint(hands[1], level, t);
      if (answer) {
        expect(holds(hands[1], answer)).toBe(true);
        expect(followReading(answer, t, level)).not.toBeNull();
      }
    }
  });
});

describe("the built-in bot (R12)", () => {
  const base = {
    phase: "play",
    seat: 1,
    handLevel: "2",
    cardsLeft: [27, 27, 27, 27],
    pending: [1],
    tribute: null,
  };

  it("always leads a legal play", () => {
    expect(botAction({ ...base, hand: cards("5S 9D"), trick: { leader: 1, top: null } })).toEqual({ type: "play", cards: ["5S"] });
  });

  it("beats an opponent and passes on its partner", () => {
    const hand = cards("5S 9D");
    expect(botAction({ ...base, hand, trick: { leader: 0, top: { seat: 0, cards: ["4S"] } } })).toEqual({
      type: "play",
      cards: ["5S"],
    });
    expect(botAction({ ...base, hand, trick: { leader: 3, top: { seat: 3, cards: ["4S"] } } })).toEqual({ type: "pass" });
  });

  it("passes when it can't beat the top, and keeps its bombs while the opponent holds many cards", () => {
    const hand = cards("4S 4D 4C 4H 3S");
    expect(botAction({ ...base, hand, trick: { leader: 0, top: { seat: 0, cards: ["AS"] } } })).toEqual({ type: "pass" });
    expect(
      botAction({ ...base, hand, cardsLeft: [3, 5, 27, 27], trick: { leader: 0, top: { seat: 0, cards: ["AS"] } } }),
    ).toEqual({ type: "play", cards: ["4S", "4D", "4C", "4H"] });
  });

  it("gives the tribute card and returns its lowest allowed card", () => {
    expect(botAction({ ...base, phase: "tribute", hand: cards("3S BJ 9D") })).toEqual({ type: "tribute", card: "BJ" });
    expect(botAction({ ...base, phase: "returnTribute", hand: cards("9S 3D BJ") })).toEqual({ type: "returnTribute", card: "3D" });
  });

  it("does nothing when it isn't pending", () => {
    expect(botAction({ ...base, pending: [2], hand: cards("3S"), trick: { leader: 2, top: null } })).toBeNull();
    expect(botAction({ ...base, phase: "handOver", pending: [], hand: cards("3S") })).toBeNull();
  });
});

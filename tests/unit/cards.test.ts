import { describe, it, expect } from "vitest";
import { parseCard, isCardCode, makeDeck, shuffle, deal, rankCode, parseRank } from "../../src/rules/cards.js";

describe("cards", () => {
  it("parses card codes", () => {
    expect(parseCard("10H")).toEqual({ code: "10H", rank: 10, suit: "H" });
    expect(parseCard("QS")).toEqual({ code: "QS", rank: 12, suit: "S" });
    expect(parseCard("AD")).toEqual({ code: "AD", rank: 14, suit: "D" });
    expect(parseCard("2C")).toEqual({ code: "2C", rank: 2, suit: "C" });
    expect(parseCard("SJ")).toEqual({ code: "SJ", rank: 16, suit: null });
    expect(parseCard("BJ")).toEqual({ code: "BJ", rank: 17, suit: null });
  });

  it("rejects codes that don't exist", () => {
    for (const bad of ["1H", "11S", "QX", "", "JJ", "10", "h3", "3h", "BJS"]) {
      expect(isCardCode(bad)).toBe(false);
      expect(parseCard(bad)).toBeNull();
    }
    expect(isCardCode(5 as unknown as string)).toBe(false);
  });

  it("writes and reads ranks as in card codes", () => {
    expect(rankCode(10)).toBe("10");
    expect(rankCode(11)).toBe("J");
    expect(rankCode(14)).toBe("A");
    expect(parseRank("Q")).toBe(12);
    expect(parseRank("2")).toBe(2);
    expect(parseRank("1")).toBeNull();
  });

  it("makes two decks of 54: 108 cards", () => {
    const deck = makeDeck();
    expect(deck).toHaveLength(108);
    const counts = new Map<string, number>();
    for (const c of deck) counts.set(c, (counts.get(c) ?? 0) + 1);
    expect(counts.size).toBe(54);
    for (const n of counts.values()) expect(n).toBe(2);
    expect(counts.get("SJ")).toBe(2);
    expect(counts.get("BJ")).toBe(2);
  });

  it("shuffles with the given random source and keeps every card", () => {
    let seed = 1;
    const rng = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const deck = shuffle(makeDeck(), rng);
    expect([...deck].sort()).toEqual([...makeDeck()].sort());
    expect(deck).not.toEqual(makeDeck());
  });

  it("deals 27 cards to each seat, card i to seat i mod 4", () => {
    const deck = makeDeck();
    const hands = deal(deck);
    expect(hands).toHaveLength(4);
    for (const h of hands) expect(h).toHaveLength(27);
    expect(hands[0][0]).toBe(deck[0]);
    expect(hands[1][0]).toBe(deck[1]);
    expect(hands[3][1]).toBe(deck[7]);
  });
});

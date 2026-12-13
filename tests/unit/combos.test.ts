import { describe, it, expect } from "vitest";
import { classify, readings } from "../../src/rules/combos.js";

const c = (s: string) => s.split(" ");
const kind = (s: string, level = 2) => classify(c(s), level);

describe("recognizing combinations (section 1.3)", () => {
  it("single", () => {
    expect(kind("3S")).toEqual({ type: "single", value: 3, size: 1 });
    expect(kind("2S")).toEqual({ type: "single", value: 15, size: 1 });
    expect(kind("SJ")).toEqual({ type: "single", value: 16, size: 1 });
    expect(kind("BJ")).toEqual({ type: "single", value: 17, size: 1 });
  });

  it("pair, with jokers only as two of the same joker (R3.1)", () => {
    expect(kind("9S 9D")).toEqual({ type: "pair", value: 9, size: 2 });
    expect(kind("SJ SJ")).toEqual({ type: "pair", value: 16, size: 2 });
    expect(kind("BJ BJ")).toEqual({ type: "pair", value: 17, size: 2 });
    expect(kind("SJ BJ")).toBeNull();
    expect(kind("9S 8S")).toBeNull();
  });

  it("triple", () => {
    expect(kind("QS QD QC")).toEqual({ type: "triple", value: 12, size: 3 });
    expect(kind("QS QD KC")).toBeNull();
    expect(kind("SJ SJ BJ")).toBeNull();
  });

  it("full house, compared by the triple", () => {
    expect(kind("5S 5D 5C 9S 9D")).toEqual({ type: "fullHouse", value: 5, size: 5 });
    expect(kind("9S 9D 5S 5D 5C")).toEqual({ type: "fullHouse", value: 5, size: 5 });
    expect(kind("5S 5D 5C 9S 8D")).toBeNull();
    expect(kind("5S 5D 5C SJ SJ")).toBeNull();
  });

  it("straight: 5 consecutive ranks, not all one suit, ace low or high, no wrap", () => {
    expect(kind("3S 4D 5C 6S 7S")).toEqual({ type: "straight", value: 7, size: 5 });
    expect(kind("AS 2D 3C 4S 5S")).toEqual({ type: "straight", value: 5, size: 5 });
    expect(kind("10S JD QC KS AS")).toEqual({ type: "straight", value: 14, size: 5 });
    expect(kind("JS QD KC AS 2S")).toBeNull();
    expect(kind("3S 4D 5C 6S 8S")).toBeNull();
  });

  it("the level card keeps its usual place in straights (R2.3)", () => {
    expect(kind("AS 2D 3C 4S 5S", 2)).toEqual({ type: "straight", value: 5, size: 5 });
    expect(kind("6S 7D 8C 9S 10S", 8)).toEqual({ type: "straight", value: 10, size: 5 });
  });

  it("three consecutive pairs", () => {
    expect(kind("3S 3D 4C 4S 5S 5H")).toEqual({ type: "threePairs", value: 5, size: 6 });
    expect(kind("AS AD 2C 2S 3S 3H")).toEqual({ type: "threePairs", value: 3, size: 6 });
    expect(kind("QS QD KC KS AS AH")).toEqual({ type: "threePairs", value: 14, size: 6 });
    expect(kind("KS KD AC AS 2S 2H")).toBeNull();
    expect(kind("3S 3D 4C 4S 6S 6H")).toBeNull();
  });

  it("two consecutive triples", () => {
    expect(kind("3S 3D 3C 4S 4D 4H")).toEqual({ type: "twoTriples", value: 4, size: 6 });
    expect(kind("AS AD AC 2S 2D 2H")).toEqual({ type: "twoTriples", value: 2, size: 6 });
    expect(kind("KS KD KC AS AD AH")).toEqual({ type: "twoTriples", value: 14, size: 6 });
    expect(kind("3S 3D 3C 5S 5D 5H")).toBeNull();
  });

  it("bombs of 4 to 10 cards", () => {
    expect(kind("KS KD KC KH")).toEqual({ type: "bomb", value: 13, size: 4 });
    expect(kind("9S 9D 9C 9H 9S")).toEqual({ type: "bomb", value: 9, size: 5 });
    expect(kind("2S 2D 2C 2H", 2)).toEqual({ type: "bomb", value: 15, size: 4 });
    expect(kind("7S 7D 7C 7H 7S 7D 7C 7H")).toEqual({ type: "bomb", value: 7, size: 8 });
  });

  it("straight flush", () => {
    expect(kind("3H 4H 5H 6H 7H")).toEqual({ type: "straightFlush", value: 7, size: 5 });
    expect(kind("AS 2S 3S 4S 5S", 9)).toEqual({ type: "straightFlush", value: 5, size: 5 });
  });

  it("four jokers", () => {
    expect(kind("SJ SJ BJ BJ")).toEqual({ type: "fourJokers", value: 17, size: 4 });
    expect(kind("SJ SJ BJ")).toBeNull();
    expect(kind("SJ BJ BJ 3S")).toBeNull();
  });

  it("rejects cards that make no combination", () => {
    expect(kind("")).toBeNull();
    expect(kind("3S 4S")).toBeNull();
    expect(kind("3S 4S 5S 6S")).toBeNull();
    expect(kind("3S 3D 4C 4S 5S 5H 6S")).toBeNull();
    expect(kind("3S 3D 3C 3H 4S 4D 4C 4H 5S 5D 5C")).toBeNull();
  });
});

describe("wild hearts (R4)", () => {
  it("5H with 9S is a pair of 9s at hand level 5", () => {
    expect(kind("5H 9S", 5)).toEqual({ type: "pair", value: 9, size: 2 });
  });

  it("5H with 6C 7D 8S 9H reads as the straight to 10, the highest reading", () => {
    expect(kind("5H 6C 7D 8S 9H", 5)).toEqual({ type: "straight", value: 10, size: 5 });
    const all = readings(c("5H 6C 7D 8S 9H"), 5);
    expect(all).toContainEqual({ type: "straight", value: 9, size: 5 });
    expect(all).toContainEqual({ type: "straight", value: 10, size: 5 });
  });

  it("5H with a joker is not a pair", () => {
    expect(kind("5H SJ", 5)).toBeNull();
    expect(kind("5H BJ", 5)).toBeNull();
  });

  it("5H with 9S 9H 9C is a bomb of four 9s", () => {
    expect(kind("5H 9S 9H 9C", 5)).toEqual({ type: "bomb", value: 9, size: 4 });
  });

  it("a wild heart played alone is a level card", () => {
    expect(kind("5H", 5)).toEqual({ type: "single", value: 15, size: 1 });
  });

  it("two wild hearts make a pair of level cards, and can be used in the same play (R4.2)", () => {
    expect(kind("5H 5H", 5)).toEqual({ type: "pair", value: 15, size: 2 });
    expect(kind("5H 5H 9S 9D", 5)).toEqual({ type: "bomb", value: 9, size: 4 });
    expect(kind("5H 5H 3S 4D 6C", 5)).toEqual({ type: "straight", value: 7, size: 5 });
    expect(kind("5H 5H KS KD KC", 5)).toEqual({ type: "bomb", value: 13, size: 5 });
  });

  it("wild hearts fill a triple, a full house, pairs and triples", () => {
    expect(kind("7H 4S 4D", 7)).toEqual({ type: "triple", value: 4, size: 3 });
    expect(kind("7H 4S 4D 9C 9S", 7)).toEqual({ type: "fullHouse", value: 9, size: 5 });
    expect(kind("7H 3S 3D 4C 4S 5S", 7)).toEqual({ type: "threePairs", value: 5, size: 6 });
    expect(kind("7H 3S 3D 3C 4S 4D", 7)).toEqual({ type: "twoTriples", value: 4, size: 6 });
  });

  it("a wild heart can complete a straight flush", () => {
    expect(kind("5H 6S 7S 8S 9S", 5)).toEqual({ type: "straightFlush", value: 10, size: 5 });
    const all = readings(c("5H 6S 7S 8S 9S"), 5);
    expect(all).toContainEqual({ type: "straight", value: 10, size: 5 });
  });

  it("a wild heart can't stand for a joker", () => {
    expect(kind("5H SJ SJ BJ", 5)).toBeNull();
  });

  it("level cards that aren't hearts are not wild", () => {
    expect(kind("5S 9S", 5)).toBeNull();
  });

  it("two wild hearts with two adjacent pairs read as two consecutive triples, the highest kind", () => {
    const all = readings(c("7H 7H 3S 3D 4C 4S"), 7);
    expect(all).toContainEqual({ type: "twoTriples", value: 4, size: 6 });
    expect(all).toContainEqual({ type: "threePairs", value: 5, size: 6 });
    expect(kind("7H 7H 3S 3D 4C 4S", 7)).toEqual({ type: "twoTriples", value: 4, size: 6 });
  });
});

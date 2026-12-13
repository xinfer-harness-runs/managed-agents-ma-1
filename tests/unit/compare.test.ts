import { describe, it, expect } from "vitest";
import { classify } from "../../src/rules/combos.js";
import { beats, followReading } from "../../src/rules/compare.js";

const c = (s: string) => s.split(" ");
const r = (s: string, level = 2) => classify(c(s), level)!;
const follows = (play: string, top: string, level = 2) => followReading(c(play), r(top, level), level) !== null;

describe("comparing plays (R3.2, R3.3)", () => {
  it("same combination, same number of cards, higher rank", () => {
    expect(follows("4S", "3S")).toBe(true);
    expect(follows("3S", "4S")).toBe(false);
    expect(follows("4S", "4D")).toBe(false);
    expect(follows("2S", "AS")).toBe(true);
    expect(follows("SJ", "2S")).toBe(true);
    expect(follows("BJ", "SJ")).toBe(true);
    expect(follows("KS KD", "QS QD")).toBe(true);
    expect(follows("BJ BJ", "SJ SJ")).toBe(true);
    expect(follows("KS KD KC", "QS QD QH")).toBe(true);
  });

  it("a different combination or size doesn't follow", () => {
    expect(follows("KS KD", "3S")).toBe(false);
    expect(follows("KS", "3S 3D")).toBe(false);
    expect(follows("4S 5D 6C 7S 8S", "3S 3D 3C 4S 4D")).toBe(false);
  });

  it("full houses compare by the triple", () => {
    expect(follows("6S 6D 6C 3S 3D", "5S 5D 5C AS AD")).toBe(true);
    expect(follows("5S 5D 5C AS AD", "6S 6D 6C 3S 3D")).toBe(false);
  });

  it("straights compare by the highest card; A-2-3-4-5 is the lowest", () => {
    expect(follows("2S 3D 4C 5S 6S", "AS 2D 3C 4S 5S")).toBe(true);
    expect(follows("10S JD QC KS AS", "9S 10D JC QS KS")).toBe(true);
    expect(follows("AS 2D 3C 4S 5S", "2S 3D 4C 5S 6S")).toBe(false);
  });

  it("consecutive pairs and triples compare by the highest", () => {
    expect(follows("4S 4D 5C 5S 6S 6H", "3S 3D 4C 4S 5S 5H")).toBe(true);
    expect(follows("AS AD 2C 2S 3S 3H", "2S 2D 3C 3S 4S 4H")).toBe(false);
    expect(follows("KS KD KC AS AD AH", "QS QD QC KS KD KH")).toBe(true);
  });

  it("at hand level 2: 9-9-9-9-9 beats K-K-K-K", () => {
    expect(follows("9S 9D 9C 9H 9S", "KS KD KC KH")).toBe(true);
  });

  it("at hand level 2: the straight flush 3H-7H beats a bomb of five 9s, and six 4s beat that straight flush", () => {
    expect(follows("3H 4H 5H 6H 7H", "9S 9D 9C 9H 9S")).toBe(true);
    expect(follows("9S 9D 9C 9H 9S", "3H 4H 5H 6H 7H")).toBe(false);
    expect(follows("4S 4D 4C 4H 4S 4D", "3H 4H 5H 6H 7H")).toBe(true);
    expect(follows("3H 4H 5H 6H 7H", "4S 4D 4C 4H 4S 4D")).toBe(false);
  });

  it("at hand level 2: 2-2-2-2 beats A-A-A-A", () => {
    expect(follows("2S 2D 2C 2D", "AS AD AC AH")).toBe(true);
  });

  it("bombs of the same size compare by rank; bigger bombs beat smaller", () => {
    expect(follows("5S 5D 5C 5H", "4S 4D 4C 4H")).toBe(true);
    expect(follows("4S 4D 4C 4H", "5S 5D 5C 5H")).toBe(false);
    expect(follows("3S 3D 3C 3H 3S 3D 3C", "AS AD AC AH AS AD")).toBe(true);
    expect(follows("3S 3D 3C 3H 3S 3D 3C 3H 9S 9D".replace(" 9S 9D", ""), "AS AD AC AH AS AD AC")).toBe(true);
  });

  it("straight flushes compare by the highest card", () => {
    expect(follows("4S 5S 6S 7S 8S", "3H 4H 5H 6H 7H")).toBe(true);
    expect(follows("3S 4S 5S 6S 7S", "3H 4H 5H 6H 7H")).toBe(false);
  });

  it("the four jokers beat everything", () => {
    expect(follows("SJ SJ BJ BJ", "AS AD AC AH AS AD AC AH")).toBe(true);
    expect(follows("SJ SJ BJ BJ", "9S")).toBe(true);
    expect(follows("AS AD AC AH AS AD AC AH", "SJ SJ BJ BJ")).toBe(false);
  });

  it("a bomb beats any play that isn't a bomb", () => {
    expect(follows("3S 3D 3C 3H", "BJ")).toBe(true);
    expect(follows("3S 3D 3C 3H", "BJ BJ")).toBe(true);
    expect(follows("3S 3D 3C 3H", "10S JD QC KS AS")).toBe(true);
    expect(follows("3S 4S 5S 6S 7S", "QS QD QC KS KD KH")).toBe(true);
  });

  it("beats compares two readings", () => {
    expect(beats(r("5S"), r("4S"))).toBe(true);
    expect(beats(r("4S"), r("4D"))).toBe(false);
  });
});

describe("following with wild hearts (R4.1)", () => {
  it("only readings of the combination being followed count", () => {
    // 5H 6C 7D 8S 9H at level 5 reads as straights to 9 and to 10.
    expect(follows("5H 6C 7D 8S 9H", "5S 6D 7C 8D 9C", 5)).toBe(true);
    expect(followReading(c("5H 6C 7D 8S 9H"), r("6S 7D 8C 9D 10C", 5), 5)).toBeNull();
  });

  it("a bomb reading beats a play of another combination", () => {
    expect(followReading(c("5H 9S 9H 9C"), r("AS AD", 5), 5)).toEqual({ type: "bomb", value: 9, size: 4 });
  });

  it("a wild pair follows a pair", () => {
    expect(follows("5H 9S", "8S 8D", 5)).toBe(true);
    expect(follows("5H 5H", "AS AD", 5)).toBe(true);
    expect(follows("5H 5H", "SJ SJ", 5)).toBe(false);
  });

  it("among the readings that beat the top, the play counts as the highest", () => {
    expect(followReading(c("5H 6S 7S 8S 9S"), r("4S 5D 6C 7D 8C", 5), 5)).toEqual({ type: "straightFlush", value: 10, size: 5 });
    expect(followReading(c("5H 6C 7D 8S 9H"), r("4S 5D 6C 7D 8C", 5), 5)).toEqual({ type: "straight", value: 10, size: 5 });
  });

  it("cards that make no combination follow nothing", () => {
    expect(follows("3S 4S", "2D")).toBe(false);
  });
});

import { describe, it, expect } from "vitest";
import { cardValue, compareCards, isWild, sortHand } from "../../src/rules/order.js";

const v = (code: string, level: number) => cardValue(code, level);

describe("rank order (R2.1)", () => {
  it("at hand level 2: 3 is the lowest single, A beats K, 2 beats A, small joker beats 2", () => {
    const L = 2;
    for (const c of ["4S", "5S", "6S", "7S", "8S", "9S", "10S", "JS", "QS", "KS", "AS", "2S", "SJ", "BJ"]) {
      expect(v("3S", L)).toBeLessThan(v(c, L));
    }
    expect(v("AS", L)).toBeGreaterThan(v("KS", L));
    expect(v("2D", L)).toBeGreaterThan(v("AS", L));
    expect(v("SJ", L)).toBeGreaterThan(v("2D", L));
    expect(v("BJ", L)).toBeGreaterThan(v("SJ", L));
  });

  it("at hand level 8: 7 beats 6, 9 beats 7, A beats K, 8 beats A", () => {
    const L = 8;
    expect(v("7S", L)).toBeGreaterThan(v("6S", L));
    expect(v("9S", L)).toBeGreaterThan(v("7S", L));
    expect(v("AS", L)).toBeGreaterThan(v("KS", L));
    expect(v("8C", L)).toBeGreaterThan(v("AS", L));
    expect(v("2C", L)).toBeLessThan(v("3C", L));
  });

  it("at hand level A the ace is the level card, below the jokers", () => {
    expect(v("AS", 14)).toBeGreaterThan(v("KS", 14));
    expect(v("AS", 14)).toBeLessThan(v("SJ", 14));
    expect(v("2S", 14)).toBeLessThan(v("3S", 14));
  });

  it("suits don't matter for order", () => {
    expect(v("9S", 2)).toBe(v("9H", 2));
    expect(compareCards("9S", "9H", 2)).toBe(0);
  });

  it("knows the wild hearts: the hearts of the level rank", () => {
    expect(isWild("5H", 5)).toBe(true);
    expect(isWild("5S", 5)).toBe(false);
    expect(isWild("6H", 5)).toBe(false);
    expect(isWild("SJ", 5)).toBe(false);
    expect(isWild("AH", 14)).toBe(true);
  });

  it("sorts a hand from low to high", () => {
    expect(sortHand(["BJ", "2S", "AS", "3D", "SJ", "8H"], 8)).toEqual(["2S", "3D", "AS", "8H", "SJ", "BJ"]);
  });
});

import { describe, it, expect } from "vitest";
import { ratingChange, roundHalfUp, ratingChanges } from "../../src/server/ratings.js";

describe("rating changes (R35)", () => {
  it("rounds halves up", () => {
    expect(roundHalfUp(2.5)).toBe(3);
    expect(roundHalfUp(2.4999)).toBe(2);
    expect(roundHalfUp(15.5)).toBe(16);
  });

  it("moves four new accounts by 16", () => {
    expect(ratingChange(1500, 1500)).toBe(16);
  });

  it("moves less when the favourites win, more when they lose", () => {
    // E = 1 / (1 + 10^((1400 - 1600) / 400)) = 0.7597; d = round(32 × 0.2403) = round(7.69) = 8
    expect(ratingChange(1600, 1400)).toBe(8);
    // E = 0.2403; d = round(32 × 0.7597) = round(24.31) = 24
    expect(ratingChange(1400, 1600)).toBe(24);
  });

  it("uses the averages of each team's two ratings", () => {
    const out = ratingChanges(
      [
        { userId: "a", rating: 1700 },
        { userId: "b", rating: 1450 },
        { userId: "c", rating: 1500 },
        { userId: "d", rating: 1500 },
      ],
      0,
    );
    // Winners (seats 0 and 2) average 1600, losers (1 and 3) average 1475.
    const d = ratingChange(1600, 1475);
    expect(out).toEqual([
      { userId: "a", before: 1700, after: 1700 + d },
      { userId: "b", before: 1450, after: 1450 - d },
      { userId: "c", before: 1500, after: 1500 + d },
      { userId: "d", before: 1500, after: 1500 - d },
    ]);
  });
});

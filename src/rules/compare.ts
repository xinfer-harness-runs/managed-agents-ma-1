import { bombTier, compareReadings, isBombType, readings, type Reading } from "./combos.js";

/** True when a play read as `play` beats the play to beat, read as `top` (R3.2, R3.3). */
export function beats(play: Reading, top: Reading): boolean {
  const pb = isBombType(play.type), tb = isBombType(top.type);
  if (pb && !tb) return true;
  if (pb && tb) return bombTier(play) > bombTier(top) || (bombTier(play) === bombTier(top) && play.value > top.value);
  if (tb) return false;
  return play.type === top.type && play.size === top.size && play.value > top.value;
}

/** The highest reading of the cards that beats the top, or null when no reading does (R4.1). */
export function followReading(cards: string[], top: Reading, level: number): Reading | null {
  const winning = readings(cards, level).filter((r) => beats(r, top));
  if (winning.length === 0) return null;
  return winning.reduce((best, r) => (compareReadings(r, best) > 0 ? r : best));
}

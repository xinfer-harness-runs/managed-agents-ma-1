import { parseCard, BIG_JOKER, SMALL_JOKER, type Suit } from "./cards.js";
import { LEVEL_VALUE, rankValue } from "./order.js";

export type ComboType =
  | "single"
  | "pair"
  | "triple"
  | "fullHouse"
  | "straight"
  | "threePairs"
  | "twoTriples"
  | "bomb"
  | "straightFlush"
  | "fourJokers";

/**
 * One way to read a play. `value` is what two plays of the same type compare by: a rank's place by R2.1 for
 * singles, pairs, triples, full houses and bombs; the highest card's usual place (A-2-3-4-5 is 5, 10-J-Q-K-A is 14)
 * for straights, consecutive pairs and triples, and straight flushes.
 */
export interface Reading {
  type: ComboType;
  value: number;
  size: number;
}

const BOMB_TYPES: ComboType[] = ["bomb", "straightFlush", "fourJokers"];
export function isBombType(type: ComboType): boolean {
  return BOMB_TYPES.includes(type);
}

/** Where a bomb sits in R3.3's order: 4, 5, straight flush, 6 ... 10, four jokers. */
export function bombTier(r: Reading): number {
  if (r.type === "fourJokers") return 11;
  if (r.type === "straightFlush") return 5.5;
  return r.size;
}

/** Order among readings of one set of cards, used to pick "the highest reading" (R4.1). */
const TYPE_PRIORITY: ComboType[] = [
  "single", "pair", "triple", "straight", "fullHouse", "threePairs", "twoTriples", "bomb", "straightFlush", "fourJokers",
];
export function compareReadings(a: Reading, b: Reading): number {
  const ab = isBombType(a.type), bb = isBombType(b.type);
  if (ab && bb) return bombTier(a) - bombTier(b) || a.value - b.value;
  if (ab !== bb) return ab ? 1 : -1;
  return TYPE_PRIORITY.indexOf(a.type) - TYPE_PRIORITY.indexOf(b.type) || a.value - b.value;
}

interface Natural {
  rank: number;
  suit: Suit;
}

/** Every way the cards can be read as a combination at the hand level, wild hearts included. */
export function readings(cards: string[], level: number): Reading[] {
  const n = cards.length;
  if (n === 0 || n > 10) return [];
  const parsed = cards.map(parseCard);
  if (parsed.some((p) => p === null)) return [];
  let small = 0, big = 0, wild = 0;
  const nat: Natural[] = [];
  for (const p of parsed) {
    if (p!.rank === SMALL_JOKER) small++;
    else if (p!.rank === BIG_JOKER) big++;
    else if (p!.suit === "H" && p!.rank === level) wild++;
    else nat.push({ rank: p!.rank, suit: p!.suit! });
  }

  const out: Reading[] = [];
  const add = (type: ComboType, value: number) => {
    if (!out.some((r) => r.type === type && r.value === value)) out.push({ type, value, size: n });
  };

  if (small + big > 0) {
    if (n === 1) add("single", small ? SMALL_JOKER : BIG_JOKER);
    if (n === 2 && (small === 2 || big === 2)) add("pair", small ? SMALL_JOKER : BIG_JOKER);
    if (n === 4 && small === 2 && big === 2) add("fourJokers", BIG_JOKER);
    return out;
  }

  const counts = new Map<number, number>();
  for (const c of nat) counts.set(c.rank, (counts.get(c.rank) ?? 0) + 1);
  const ranks = [...counts.keys()];

  if (ranks.length <= 1) {
    const value = ranks.length ? rankValue(ranks[0], level) : LEVEL_VALUE;
    if (n === 1) add("single", value);
    if (n === 2) add("pair", value);
    if (n === 3) add("triple", value);
    if (n >= 4) add("bomb", value);
  }

  if (n === 5) {
    for (let t = 2; t <= 14; t++) {
      for (let p = 2; p <= 14; p++) {
        if (p === t) continue;
        const ct = counts.get(t) ?? 0, cp = counts.get(p) ?? 0;
        if (ct <= 3 && cp <= 2 && ct + cp === nat.length) add("fullHouse", rankValue(t, level));
      }
    }
    for (const lo of windows(5)) {
      if (!fits(nat, lo, 5, 1)) continue;
      const oneSuit = nat.every((c) => c.suit === nat[0].suit);
      if (oneSuit) add("straightFlush", lo + 4);
      if (wild > 0 || !oneSuit) add("straight", lo + 4);
    }
  }

  if (n === 6) {
    for (const lo of windows(3)) if (fits(nat, lo, 3, 2)) add("threePairs", lo + 2);
    for (const lo of windows(2)) if (fits(nat, lo, 2, 3)) add("twoTriples", lo + 1);
  }

  return out;
}

/** The lowest places of runs of a length, where the ace's place is 1 or 14. */
function windows(length: number): number[] {
  const out: number[] = [];
  for (let lo = 1; lo + length - 1 <= 14; lo++) out.push(lo);
  return out;
}

/** True when every natural card fits a run starting at lo, at most `per` cards on each place. */
function fits(nat: Natural[], lo: number, length: number, per: number): boolean {
  const used = new Map<number, number>();
  for (const c of nat) {
    const place = c.rank === 14 && lo === 1 ? 1 : c.rank;
    if (place < lo || place >= lo + length) return false;
    const k = (used.get(place) ?? 0) + 1;
    if (k > per) return false;
    used.set(place, k);
  }
  return true;
}

/** The highest reading of the cards (R4.1), or null when they make no combination. */
export function classify(cards: string[], level: number): Reading | null {
  const all = readings(cards, level);
  if (all.length === 0) return null;
  return all.reduce((best, r) => (compareReadings(r, best) > 0 ? r : best));
}

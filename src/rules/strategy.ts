import { parseCard, parseRank, BIG_JOKER, SMALL_JOKER, type Suit } from "./cards.js";
import { classify, compareReadings, isBombType, type Reading } from "./combos.js";
import { followReading } from "./compare.js";
import { cardValue, isWild } from "./order.js";
import { allowedReturn, allowedTribute, partner, type Action } from "./game.js";

/** Cards of a hand sorted for building plays. */
interface Pools {
  byRank: Map<number, string[]>;
  wild: string[];
  small: string[];
  big: string[];
}

function pools(hand: string[], level: number): Pools {
  const p: Pools = { byRank: new Map(), wild: [], small: [], big: [] };
  for (const code of hand) {
    const c = parseCard(code)!;
    if (c.rank === SMALL_JOKER) p.small.push(code);
    else if (c.rank === BIG_JOKER) p.big.push(code);
    else if (isWild(code, level)) p.wild.push(code);
    else p.byRank.set(c.rank, [...(p.byRank.get(c.rank) ?? []), code]);
  }
  return p;
}

/** `n` cards of a rank, natural ones first, then wild hearts; null when there aren't enough. */
function take(p: Pools, rank: number, n: number, wildLeft: number): { cards: string[]; wilds: number } | null {
  const nat = (p.byRank.get(rank) ?? []).slice(0, n);
  const wilds = n - nat.length;
  if (wilds > wildLeft || nat.length === 0) return null;
  return { cards: nat, wilds };
}

const placeRank = (place: number) => (place === 1 ? 14 : place);

/** Plays worth considering from a hand: every kind of combination, built from natural cards first. */
export function candidatePlays(hand: string[], level: number): string[][] {
  const p = pools(hand, level);
  const W = p.wild.length;
  const wildCards = (k: number) => p.wild.slice(0, k);
  const out: string[][] = [];
  const add = (cards: string[]) => out.push(cards);

  for (const code of new Set(hand)) add([code]);
  if (p.small.length === 2) add(p.small);
  if (p.big.length === 2) add(p.big);
  if (p.small.length === 2 && p.big.length === 2) add([...p.small, ...p.big]);
  if (W === 2) add(p.wild);

  const ranks = [...p.byRank.keys()];
  for (const r of ranks) {
    for (let n = 2; n <= 10; n++) {
      const t = take(p, r, n, W);
      if (t) add([...t.cards, ...wildCards(t.wilds)]);
    }
  }

  for (const t of ranks) {
    const tri = take(p, t, 3, W);
    if (!tri) continue;
    for (const q of ranks) {
      if (q === t) continue;
      const pair = take(p, q, 2, W - tri.wilds);
      if (pair) add([...tri.cards, ...pair.cards, ...wildCards(tri.wilds + pair.wilds)]);
    }
  }

  const runs: [number, number][] = [[5, 1], [3, 2], [2, 3]];
  for (const [length, per] of runs) {
    for (let lo = 1; lo + length - 1 <= 14; lo++) {
      const cardsInRun: string[] = [];
      let wilds = 0;
      for (let place = lo; place < lo + length; place++) {
        const nat = (p.byRank.get(placeRank(place)) ?? []).slice(0, per);
        cardsInRun.push(...nat);
        wilds += per - nat.length;
      }
      if (wilds <= W && cardsInRun.length > 0) add([...cardsInRun, ...wildCards(wilds)]);
    }
  }

  for (const suit of ["S", "H", "C", "D"] as Suit[]) {
    for (let lo = 1; lo <= 10; lo++) {
      const run: string[] = [];
      let wilds = 0;
      for (let place = lo; place < lo + 5; place++) {
        const code = (p.byRank.get(placeRank(place)) ?? []).find((c) => c.endsWith(suit));
        if (code) run.push(code);
        else wilds++;
      }
      if (wilds <= W && run.length > 0) add([...run, ...wildCards(wilds)]);
    }
  }
  return out;
}

const wildsIn = (cards: string[], level: number) => cards.filter((c) => isWild(c, level)).length;

/** The play "Hint" selects: a lead, or the lowest play that beats the top. Null when nothing beats it. */
export function hint(hand: string[], level: number, top: Reading | null): string[] | null {
  if (hand.length === 0) return null;
  const plays = candidatePlays(hand, level);
  if (!top) return lead(hand, level, plays);
  const beating = plays
    .map((cards) => ({ cards, reading: followReading(cards, top, level) }))
    .filter((x): x is { cards: string[]; reading: Reading } => x.reading !== null);
  if (beating.length === 0) return null;
  const plain = beating.filter((x) => !isBombType(x.reading.type));
  const pool = plain.length > 0 ? plain : beating;
  pool.sort(
    (a, b) =>
      (plain.length > 0 ? a.reading.value - b.reading.value : compareReadings(a.reading, b.reading)) ||
      wildsIn(a.cards, level) - wildsIn(b.cards, level),
  );
  return pool[0].cards;
}

function lead(hand: string[], level: number, plays: string[][]): string[] {
  const natural = hand.filter((c) => !isWild(c, level));
  if (natural.length === 0) return [hand[0]];
  const lowest = Math.min(...natural.map((c) => cardValue(c, level)));
  const options = plays
    .map((cards) => ({ cards, reading: classify(cards, level) }))
    .filter(
      (x): x is { cards: string[]; reading: Reading } =>
        x.reading !== null &&
        !isBombType(x.reading.type) &&
        x.cards.some((c) => !isWild(c, level) && cardValue(c, level) === lowest),
    );
  if (options.length === 0) return [natural.find((c) => cardValue(c, level) === lowest)!];
  options.sort(
    (a, b) =>
      wildsIn(a.cards, level) - wildsIn(b.cards, level) ||
      b.cards.length - a.cards.length ||
      a.reading.value - b.reading.value,
  );
  return options[0].cards;
}

/** What a bot needs from a state message (section 4.2), plus the reading of the top play when known. */
export interface BotView {
  phase: string;
  seat: number;
  hand: string[];
  handLevel: string | null;
  pending: number[];
  cardsLeft: number[];
  trick?: { leader: number | null; top: { seat: number; cards: string[] } | null };
  topReading?: Reading | null;
}

/** The built-in bot's move (R12), or null when it has nothing to do. */
export function botAction(view: BotView): Action | null {
  if (!view.pending.includes(view.seat) || view.handLevel === null) return null;
  const level = parseRank(view.handLevel)!;
  if (view.phase === "tribute") return { type: "tribute", card: allowedTribute(view.hand, level)[0] };
  if (view.phase === "returnTribute") {
    const allowed = allowedReturn(view.hand, level);
    return { type: "returnTribute", card: allowed.reduce((a, b) => (cardValue(b, level) < cardValue(a, level) ? b : a)) };
  }
  if (view.phase !== "play") return null;
  const top = view.trick?.top ?? null;
  if (!top) return { type: "play", cards: hint(view.hand, level, null)! };
  if (top.seat === partner(view.seat)) return { type: "pass" };
  const reading = view.topReading ?? classify(top.cards, level);
  if (!reading) return { type: "pass" };
  const play = hint(view.hand, level, reading);
  if (!play) return { type: "pass" };
  const bomb = isBombType(classify(play, level)!.type) && !isBombType(reading.type);
  const opponentLow = [1, 3].some((d) => view.cardsLeft[(view.seat + d) % 4] <= 6);
  if (bomb && !opponentLow) return { type: "pass" };
  return { type: "play", cards: play };
}

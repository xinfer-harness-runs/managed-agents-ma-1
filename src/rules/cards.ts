export type Suit = "S" | "H" | "C" | "D";

/** A card. Ranks: 2..10, J=11, Q=12, K=13, A=14, small joker=16, big joker=17. */
export interface Card {
  code: string;
  rank: number;
  suit: Suit | null;
}

export const SUITS: Suit[] = ["S", "H", "C", "D"];
export const SMALL_JOKER = 16;
export const BIG_JOKER = 17;

const RANK_CODES: Record<number, string> = {
  2: "2", 3: "3", 4: "4", 5: "5", 6: "6", 7: "7", 8: "8", 9: "9", 10: "10", 11: "J", 12: "Q", 13: "K", 14: "A",
};
const RANK_BY_CODE: Record<string, number> = Object.fromEntries(
  Object.entries(RANK_CODES).map(([n, c]) => [c, Number(n)]),
);

export function rankCode(rank: number): string {
  return RANK_CODES[rank];
}

export function parseRank(code: string): number | null {
  return Object.hasOwn(RANK_BY_CODE, code) ? RANK_BY_CODE[code] : null;
}

export function parseCard(code: string): Card | null {
  if (typeof code !== "string") return null;
  if (code === "SJ") return { code, rank: SMALL_JOKER, suit: null };
  if (code === "BJ") return { code, rank: BIG_JOKER, suit: null };
  const suit = code.slice(-1);
  const rank = parseRank(code.slice(0, -1));
  if (rank === null || !SUITS.includes(suit as Suit)) return null;
  return { code, rank, suit: suit as Suit };
}

export function isCardCode(code: string): boolean {
  return parseCard(code) !== null;
}

export function cardCode(rank: number, suit: Suit): string {
  return RANK_CODES[rank] + suit;
}

/** Two standard decks of 54 cards. */
export function makeDeck(): string[] {
  const one: string[] = [];
  for (const suit of SUITS) for (let rank = 2; rank <= 14; rank++) one.push(cardCode(rank, suit));
  one.push("SJ", "BJ");
  return [...one, ...one];
}

export function shuffle<T>(items: T[], rng: () => number = Math.random): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Card i goes to seat i mod 4. */
export function deal(deck: string[]): string[][] {
  const hands: string[][] = [[], [], [], []];
  deck.forEach((c, i) => hands[i % 4].push(c));
  return hands;
}

/** True when the cards are exactly two full decks. */
export function isFullDeck(cards: string[]): boolean {
  if (cards.length !== 108) return false;
  return [...cards].sort().join() === makeDeck().sort().join();
}

import { parseCard, SUITS } from "./cards.js";

/** The level card's value: above the ace (14), below the small joker (16). */
export const LEVEL_VALUE = 15;

/** A rank's place in the order of R2.1 at a hand level. Jokers keep 16 and 17. */
export function rankValue(rank: number, level: number): number {
  return rank === level ? LEVEL_VALUE : rank;
}

/** A card's place in the order of R2.1 at a hand level. */
export function cardValue(code: string, level: number): number {
  const card = parseCard(code);
  if (!card) throw new Error("unknown card " + code);
  return rankValue(card.rank, level);
}

export function isWild(code: string, level: number): boolean {
  const card = parseCard(code);
  return !!card && card.suit === "H" && card.rank === level;
}

export function compareCards(a: string, b: string, level: number): number {
  return cardValue(a, level) - cardValue(b, level);
}

/** Low to high by R2.1; suits in a fixed order within a rank. */
export function sortHand(cards: string[], level: number): string[] {
  const suitIndex = (c: string) => {
    const s = parseCard(c)!.suit;
    return s ? SUITS.indexOf(s) : 0;
  };
  return [...cards].sort((a, b) => compareCards(a, b, level) || suitIndex(a) - suitIndex(b));
}

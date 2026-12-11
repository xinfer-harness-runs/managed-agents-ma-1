import { makeDeck } from "../../src/rules/cards.js";

/** A 108-card deck whose deal gives each seat the listed cards first, then the rest of the deck in order. */
export function deckFor(wanted: string[][]): string[] {
  const rest = makeDeck();
  for (const hand of wanted) {
    for (const c of hand) {
      const i = rest.indexOf(c);
      if (i < 0) throw new Error("no card left: " + c);
      rest.splice(i, 1);
    }
  }
  const hands = wanted.map((h) => [...h]);
  for (const h of hands) while (h.length < 27) h.push(rest.shift()!);
  const deck: string[] = [];
  for (let i = 0; i < 27; i++) for (let s = 0; s < 4; s++) deck.push(hands[s][i]);
  return deck;
}

export const cards = (s: string) => (s.trim() ? s.trim().split(/\s+/) : []);

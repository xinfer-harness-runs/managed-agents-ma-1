import { deal, isCardCode, parseCard } from "./cards.js";
import { cardValue, isWild } from "./order.js";
import { classify, type Reading } from "./combos.js";
import { followReading } from "./compare.js";

export type Phase = "waiting" | "tribute" | "returnTribute" | "play" | "handOver" | "matchOver";
export type LastPlay = null | "pass" | { cards: string[] };

export interface Top {
  seat: number;
  cards: string[];
  reading: Reading;
}

export interface Trick {
  leader: number;
  top: Top | null;
  /** Seats that passed since the top play. */
  passed: number[];
}

export interface Exchange {
  from: number;
  to: number;
  card: string;
  returned: string | null;
}

export interface TributeState {
  givers: number[];
  refused: boolean;
  exchanges: Exchange[];
  /** Cards given before their receivers are known (double tribute). */
  given: { from: number; card: string }[];
  /** The seat that leads once the exchange is complete (R7.6). */
  leader: number | null;
}

export interface GameState {
  /** Team levels as rank numbers, 2..14. */
  levels: [number, number];
  /** The team whose level the next or current hand is played at. */
  levelTeam: 0 | 1;
  handLevel: number | null;
  handNumber: number;
  phase: Phase;
  hands: string[][];
  turn: number | null;
  trick: Trick;
  lastPlays: LastPlay[];
  finished: number[];
  lastFinished: number[] | null;
  tribute: TributeState | null;
  winner: 0 | 1 | null;
  /** Plays made in this hand. */
  plays: number;
}

export type Action =
  | { type: "play"; cards: string[] }
  | { type: "pass" }
  | { type: "tribute"; card: string }
  | { type: "returnTribute"; card: string };

export type ErrorCode = "notYourTurn" | "badCards" | "illegal";
export type ActResult = { ok: true; state: GameState } | { ok: false; code: ErrorCode; message: string };

export const partner = (seat: number) => (seat + 2) % 4;
export const teamOf = (seat: number): 0 | 1 => (seat % 2) as 0 | 1;

export function newMatch(opts: { levels?: [number, number]; levelTeam?: 0 | 1 } = {}): GameState {
  return {
    levels: opts.levels ?? [2, 2],
    levelTeam: opts.levelTeam ?? 0,
    handLevel: null,
    handNumber: 0,
    phase: "waiting",
    hands: [[], [], [], []],
    turn: null,
    trick: { leader: 0, top: null, passed: [] },
    lastPlays: [null, null, null, null],
    finished: [],
    lastFinished: null,
    tribute: null,
    winner: null,
    plays: 0,
  };
}

/** Deals a hand from a deck: card i goes to seat i mod 4. `firstLeader` leads a match's first hand. */
export function dealHand(prev: GameState, deck: string[], firstLeader: number): GameState {
  return dealHands(prev, deal(deck), firstLeader);
}

export function dealHands(prev: GameState, hands: string[][], firstLeader: number): GameState {
  const s = structuredClone(prev);
  s.hands = hands.map((h) => [...h]);
  s.handLevel = s.levels[s.levelTeam];
  s.handNumber += 1;
  if (prev.phase === "handOver") s.lastFinished = prev.finished;
  s.finished = [];
  s.plays = 0;
  s.lastPlays = [null, null, null, null];
  s.tribute = null;
  if (s.lastFinished) startTribute(s, s.lastFinished);
  else startPlay(s, firstLeader);
  return s;
}

function startTribute(s: GameState, order: number[]) {
  const double = teamOf(order[0]) === teamOf(order[1]);
  const givers = double ? [order[2], order[3]].sort() : [order[3]];
  const bigJokers = givers.reduce((n, g) => n + s.hands[g].filter((c) => c === "BJ").length, 0);
  const refused = bigJokers === 2;
  s.tribute = { givers, refused, exchanges: [], given: [], leader: null };
  if (refused) {
    startPlay(s, order[0]);
  } else {
    s.phase = "tribute";
    s.turn = null;
  }
}

function startPlay(s: GameState, leader: number) {
  s.phase = "play";
  s.turn = leader;
  s.trick = { leader, top: null, passed: [] };
  s.lastPlays = [null, null, null, null];
}

export function pendingSeats(s: GameState): number[] {
  if (s.phase === "play") return [s.turn!];
  if (s.phase === "tribute") return s.tribute!.givers.filter((g) => !s.tribute!.given.some((x) => x.from === g));
  if (s.phase === "returnTribute") return s.tribute!.exchanges.filter((e) => e.returned === null).map((e) => e.to).sort();
  return [];
}

/** The cards R7.3 allows as tribute: the highest by R2.1, not counting wild hearts. */
export function allowedTribute(hand: string[], level: number): string[] {
  const candidates = hand.filter((c) => !isWild(c, level));
  const top = Math.max(...candidates.map((c) => cardValue(c, level)));
  return candidates.filter((c) => cardValue(c, level) === top);
}

/** The cards R7.5 allows as a returned card: a 2 to 10, or else the lowest cards by R2.1. */
export function allowedReturn(hand: string[], level: number): string[] {
  const low = hand.filter((c) => parseCard(c)!.rank <= 10);
  if (low.length > 0) return low;
  const bottom = Math.min(...hand.map((c) => cardValue(c, level)));
  return hand.filter((c) => cardValue(c, level) === bottom);
}

/** What the turn clock does for each pending seat when the time runs out. `null`: the table waits for a leader. */
export function clockActions(s: GameState): { seat: number; action: Action | null }[] {
  const level = s.handLevel!;
  return pendingSeats(s).map((seat) => {
    if (s.phase === "tribute") return { seat, action: { type: "tribute", card: allowedTribute(s.hands[seat], level)[0] } };
    if (s.phase === "returnTribute") {
      const allowed = allowedReturn(s.hands[seat], level);
      const lowest = allowed.reduce((a, b) => (cardValue(b, level) < cardValue(a, level) ? b : a));
      return { seat, action: { type: "returnTribute", card: lowest } };
    }
    return { seat, action: s.trick.top ? { type: "pass" } : null };
  });
}

const fail = (code: ErrorCode, message: string): ActResult => ({ ok: false, code, message });

/** True when the hand holds every listed card, counting copies. */
export function holds(hand: string[], cards: string[]): boolean {
  const left = [...hand];
  for (const c of cards) {
    const i = left.indexOf(c);
    if (i < 0) return false;
    left.splice(i, 1);
  }
  return true;
}

function removeCards(hand: string[], cards: string[]) {
  for (const c of cards) hand.splice(hand.indexOf(c), 1);
}

function badCards(hand: string[], cards: string[]): string | null {
  const unknown = cards.find((c) => !isCardCode(c));
  if (unknown !== undefined) return "No such card: " + String(unknown);
  if (!holds(hand, cards)) return "You don't hold those cards.";
  return null;
}

export function act(prev: GameState, seat: number, action: Action): ActResult {
  if (action.type === "play" || action.type === "pass") {
    if (prev.phase !== "play" || prev.turn !== seat) return fail("notYourTurn", "It isn't your turn to play.");
    if (action.type === "play") return play(prev, seat, action.cards);
    return pass(prev, seat);
  }
  const phase = action.type === "tribute" ? "tribute" : "returnTribute";
  if (prev.phase !== phase || !pendingSeats(prev).includes(seat)) {
    return fail("notYourTurn", action.type === "tribute" ? "You have no tribute to give now." : "You have no card to return now.");
  }
  const bad = badCards(prev.hands[seat], [action.card]);
  if (bad) return fail("badCards", bad);
  return action.type === "tribute" ? giveTribute(prev, seat, action.card) : returnTribute(prev, seat, action.card);
}

function giveTribute(prev: GameState, seat: number, card: string): ActResult {
  const level = prev.handLevel!;
  if (!allowedTribute(prev.hands[seat], level).includes(card)) return fail("illegal", "Give your highest card.");
  const s = structuredClone(prev);
  const t = s.tribute!;
  const order = s.lastFinished!;
  removeCards(s.hands[seat], [card]);
  t.given.push({ from: seat, card });
  if (t.givers.length === 1) {
    t.exchanges.push({ from: seat, to: order[0], card, returned: null });
    t.leader = seat;
  } else if (t.given.length === 2) {
    const [a, b] = t.given;
    const diff = cardValue(a.card, level) - cardValue(b.card, level);
    let high = diff > 0 ? a : b;
    if (diff === 0) high = (a.from - order[0] + 4) % 4 < (b.from - order[0] + 4) % 4 ? a : b;
    const low = high === a ? b : a;
    t.exchanges.push({ from: high.from, to: order[0], card: high.card, returned: null });
    t.exchanges.push({ from: low.from, to: order[1], card: low.card, returned: null });
    t.leader = high.from;
  }
  if (t.exchanges.length === t.givers.length) {
    for (const e of t.exchanges) s.hands[e.to].push(e.card);
    s.phase = "returnTribute";
  }
  return { ok: true, state: s };
}

function returnTribute(prev: GameState, seat: number, card: string): ActResult {
  if (!allowedReturn(prev.hands[seat], prev.handLevel!).includes(card)) {
    return fail("illegal", "Return a card from 2 to 10.");
  }
  const s = structuredClone(prev);
  const t = s.tribute!;
  const e = t.exchanges.find((x) => x.to === seat)!;
  removeCards(s.hands[seat], [card]);
  s.hands[e.from].push(card);
  e.returned = card;
  if (t.exchanges.every((x) => x.returned !== null)) startPlay(s, t.leader!);
  return { ok: true, state: s };
}

function nextActive(s: GameState, seat: number): number {
  let next = (seat + 1) % 4;
  while (s.hands[next].length === 0) next = (next + 1) % 4;
  return next;
}

function play(prev: GameState, seat: number, cards: string[]): ActResult {
  const bad = badCards(prev.hands[seat], cards);
  if (bad) return fail("badCards", bad);
  const level = prev.handLevel!;
  const top = prev.trick.top;
  const reading = top ? followReading(cards, top.reading, level) : classify(cards, level);
  if (!reading) {
    if (!classify(cards, level)) return fail("illegal", "Those cards make no combination.");
    return fail("illegal", "That play doesn't beat the play on the table.");
  }
  const s = structuredClone(prev);
  removeCards(s.hands[seat], cards);
  s.trick.top = { seat, cards: [...cards], reading };
  s.trick.passed = [];
  s.lastPlays[seat] = { cards: [...cards] };
  s.plays += 1;
  if (s.hands[seat].length === 0) {
    s.finished.push(seat);
    if (s.finished.includes(partner(seat))) {
      endHand(s);
      return { ok: true, state: s };
    }
  }
  s.turn = nextActive(s, seat);
  return { ok: true, state: s };
}

function pass(prev: GameState, seat: number): ActResult {
  const top = prev.trick.top;
  if (!top) return fail("illegal", "The leader can't pass.");
  const s = structuredClone(prev);
  s.lastPlays[seat] = "pass";
  s.trick.passed.push(seat);
  const others = [0, 1, 2, 3].filter((x) => x !== top.seat && s.hands[x].length > 0);
  if (others.every((x) => s.trick.passed.includes(x))) {
    const leader = s.hands[top.seat].length > 0 ? top.seat : partner(top.seat);
    startPlay(s, leader);
  } else {
    s.turn = nextActive(s, seat);
  }
  return { ok: true, state: s };
}

/** The full finishing order once a team has both finished (R6.1). */
export function finishOrder(finished: number[], cardsLeft: number[]): number[] {
  const order = [...finished];
  let seat = finished[finished.length - 1];
  for (let i = 0; i < 3; i++) {
    seat = (seat + 1) % 4;
    if (!order.includes(seat) && cardsLeft[seat] > 0) order.push(seat);
  }
  return order;
}

/** The team that moves up after a hand, and by how much (R6.2). */
export function levelChange(order: number[]): { team: 0 | 1; up: number } {
  const first = order[0];
  const place = order.indexOf(partner(first));
  return { team: teamOf(first), up: [0, 3, 2, 1][place] };
}

function endHand(s: GameState) {
  s.finished = finishOrder(s.finished, s.hands.map((h) => h.length));
  const { team, up } = levelChange(s.finished);
  s.turn = null;
  if (s.handLevel === 14 && s.levels[team] === 14 && up >= 2) {
    s.winner = team;
    s.phase = "matchOver";
    return;
  }
  s.levels[team] = Math.min(14, s.levels[team] + up);
  s.levelTeam = team;
  s.phase = "handOver";
}

import { deal, isCardCode } from "./cards.js";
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

/** Deals a hand. `firstLeader` leads when the hand has no tribute. */
export function dealHand(prev: GameState, deck: string[], firstLeader: number): GameState {
  const s = structuredClone(prev);
  s.hands = deal(deck);
  s.handLevel = s.levels[s.levelTeam];
  s.handNumber += 1;
  s.finished = [];
  s.plays = 0;
  s.lastPlays = [null, null, null, null];
  s.tribute = null;
  startPlay(s, firstLeader);
  return s;
}

function startPlay(s: GameState, leader: number) {
  s.phase = "play";
  s.turn = leader;
  s.trick = { leader, top: null, passed: [] };
  s.lastPlays = [null, null, null, null];
}

export function pendingSeats(s: GameState): number[] {
  if (s.phase === "play") return [s.turn!];
  return [];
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
  return fail("notYourTurn", "There is no tribute to give or return now.");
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
  if (s.hands[seat].length === 0) s.finished.push(seat);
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

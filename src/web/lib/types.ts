export type LastPlay = null | "pass" | { cards: string[] };

export interface Exchange {
  from: number;
  to: number;
  card: string;
  returned: string | null;
}

export interface TimeoutInfo {
  seat: number;
  action: "pass" | "tribute" | "returnTribute" | "wait";
}

/** The state message of the seat protocol (section 4.2), with the server's extra fields. */
export interface StateMsg {
  type: "state";
  tableId: string;
  matchId: string;
  seat: number;
  hand: string[];
  phase: "waiting" | "tribute" | "returnTribute" | "play" | "handOver" | "matchOver";
  pending: number[];
  turn: number | null;
  levels: [string, string] | string[];
  handLevel: string | null;
  trick: { leader: number | null; top: { seat: number; cards: string[] } | null };
  lastPlays: LastPlay[];
  finished: number[];
  cardsLeft: number[];
  winner: 0 | 1 | null;
  lastFinished: number[] | null;
  tribute: { givers: number[]; refused: boolean; exchanges: Exchange[] } | null;
  timeout: TimeoutInfo | null;
  handNumber: number;
  plays: number;
  clockSeconds: number;
  clockMsLeft: number | null;
  timeoutSeq: number;
  version: number;
  names: (string | null)[];
  kinds: string[];
  topReading: { type: string; value: number; size: number } | null;
  /** The table has room voice (R54). */
  roomVoice?: boolean;
}

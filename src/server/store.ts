import type { GameState } from "../rules/game.js";

export type SeatKind = "open" | "bot" | "model" | "user";

export interface SeatRecord {
  kind: SeatKind;
  /** The seat token, for seats a person or an outside program plays; null for bots. */
  token: string | null;
  name: string | null;
  userId?: string;
}

export interface TableSettings {
  clockSeconds: number;
  botDelayMs: number;
  /** Test tables deal only when asked (R15). */
  test: boolean;
  aiModel: string | null;
}

export interface TimeoutRecord {
  seat: number;
  action: "pass" | "tribute" | "returnTribute" | "wait";
}

/** Everything about one table: its seats, settings, match and turn clock. */
export interface TableRecord {
  id: string;
  matchId: string;
  seats: SeatRecord[];
  settings: TableSettings;
  game: GameState;
  /** The order of the next deal, when set by a test. */
  nextDeck: string[] | null;
  /** The seat that leads the first hand, when set by a test. */
  firstLeader: number | null;
  /** When the turn clock runs out, in ms since the epoch, or null when nobody is waited on. */
  deadline: number | null;
  /** What the clock last did, until the next accepted message. */
  timeout: TimeoutRecord | null;
  /** Counts the clock's actions, so pages can tell a new one from an old one. */
  timeoutSeq: number;
  /** Goes up by one with every change, so seats can tell newer states from older. */
  version: number;
  /** Which wait the deadline belongs to. */
  clockKey?: string | null;
}

/** The one interface all game state sits behind (R14). */
export interface TableStore {
  get(id: string): Promise<TableRecord | null>;
  save(table: TableRecord): Promise<void>;
  findByToken(token: string): Promise<{ tableId: string; seat: number } | null>;
  list(): Promise<TableRecord[]>;
  /** The tables whose match isn't over. */
  live(): Promise<TableRecord[]>;
}

/** Group 1's store: tables kept in memory, as JSON, so every read is a copy. */
export class MemoryStore implements TableStore {
  private tables = new Map<string, string>();
  private tokens = new Map<string, { tableId: string; seat: number }>();

  async get(id: string): Promise<TableRecord | null> {
    const text = this.tables.get(id);
    return text ? (JSON.parse(text) as TableRecord) : null;
  }

  async save(table: TableRecord): Promise<void> {
    this.tables.set(table.id, JSON.stringify(table));
    table.seats.forEach((s, seat) => {
      if (s.token) this.tokens.set(s.token, { tableId: table.id, seat });
    });
  }

  async findByToken(token: string): Promise<{ tableId: string; seat: number } | null> {
    return this.tokens.get(token) ?? null;
  }

  async list(): Promise<TableRecord[]> {
    return [...this.tables.values()].map((t) => JSON.parse(t) as TableRecord);
  }

  async live(): Promise<TableRecord[]> {
    return (await this.list()).filter((t) => t.game.phase !== "matchOver");
  }
}

import { randomBytes, randomInt } from "node:crypto";
import { makeDeck, shuffle } from "../rules/cards.js";
import { dealHand, newMatch } from "../rules/game.js";
import type { SeatKind, TableRecord, TableStore } from "./store.js";

export interface CreateTable {
  seats: { kind: SeatKind; name?: string | null; userId?: string }[];
  levels?: [number, number];
  levelTeam?: 0 | 1;
  deck?: string[];
  firstLeader?: number;
  clockSeconds?: number;
  botDelayMs?: number;
  aiModel?: string | null;
  test?: boolean;
}

interface Runtime {
  rec: TableRecord;
  /** Serializes the work on one table. */
  queue: Promise<unknown>;
}

const newToken = () => randomBytes(24).toString("base64url");

export class TableService {
  private runtimes = new Map<string, Runtime>();
  private counter = 0;

  constructor(private store: TableStore) {}

  async create(opts: CreateTable): Promise<{ tableId: string; matchId: string; seatTokens: (string | null)[] }> {
    this.counter += 1;
    const id = "t" + this.counter + "-" + randomBytes(3).toString("hex");
    const rec: TableRecord = {
      id,
      matchId: "m" + this.counter + "-" + randomBytes(3).toString("hex"),
      seats: opts.seats.map((s) => ({
        kind: s.kind,
        token: s.kind === "open" || s.kind === "user" ? newToken() : null,
        name: s.name ?? null,
        ...(s.userId ? { userId: s.userId } : {}),
      })),
      settings: {
        clockSeconds: opts.clockSeconds ?? 30,
        botDelayMs: opts.botDelayMs ?? 800,
        test: opts.test ?? false,
        aiModel: opts.aiModel ?? null,
      },
      game: newMatch({ levels: opts.levels, levelTeam: opts.levelTeam }),
      nextDeck: opts.deck ?? null,
      firstLeader: opts.firstLeader ?? null,
      deadline: null,
      timeout: null,
      timeoutSeq: 0,
      clockKey: null,
    };
    await this.store.save(rec);
    this.runtimes.set(id, { rec, queue: Promise.resolve() });
    return { tableId: id, matchId: rec.matchId, seatTokens: rec.seats.map((s) => s.token) };
  }

  private async runtime(id: string): Promise<Runtime | null> {
    const known = this.runtimes.get(id);
    if (known) return known;
    const rec = await this.store.get(id);
    if (!rec) return null;
    const rt = { rec, queue: Promise.resolve() };
    this.runtimes.set(id, rt);
    return rt;
  }

  /** Runs work on a table, one piece at a time. */
  private exclusive<T>(rt: Runtime, work: () => Promise<T>): Promise<T> {
    const next = rt.queue.then(work, work);
    rt.queue = next.catch(() => undefined);
    return next;
  }

  async setDeck(id: string, deck: string[]): Promise<"ok" | "notFound"> {
    const rt = await this.runtime(id);
    if (!rt) return "notFound";
    return this.exclusive(rt, async () => {
      rt.rec.nextDeck = deck;
      await this.store.save(rt.rec);
      return "ok" as const;
    });
  }

  /** Deals the next hand, when the table is waiting for one. */
  async start(id: string): Promise<"ok" | "notFound" | "conflict"> {
    const rt = await this.runtime(id);
    if (!rt) return "notFound";
    return this.exclusive(rt, async () => {
      const phase = rt.rec.game.phase;
      if (phase !== "waiting" && phase !== "handOver") return "conflict" as const;
      await this.deal(rt);
      return "ok" as const;
    });
  }

  private async deal(rt: Runtime) {
    const rec = rt.rec;
    const deck = rec.nextDeck ?? shuffle(makeDeck());
    rec.nextDeck = null;
    const leader = rec.firstLeader ?? randomInt(4);
    rec.game = dealHand(rec.game, deck, leader);
    rec.timeout = null;
    await this.store.save(rec);
  }

  close() {}
}

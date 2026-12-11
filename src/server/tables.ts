import { randomBytes, randomInt } from "node:crypto";
import { makeDeck, shuffle } from "../rules/cards.js";
import { act, clockActions, dealHand, newMatch, pendingSeats, type Action, type GameState } from "../rules/game.js";
import type { LobbyInfo, MatchSeat, SeatKind, Store, TableRecord } from "./store.js";
import { stateFor } from "./view.js";
import { BotConn } from "./bot.js";
import { AiConn, makeModel, type ModelPlayer } from "./ai.js";

export interface TableServiceOptions {
  /** `AI_MODEL`: the model of AI players at tables that name none (R40). */
  aiModel?: string;
  /** Makes the model player for a model's name. */
  models?: (name: string) => ModelPlayer;
}

/** One connection to a seat: a WebSocket, or a bot in the server. */
export interface Conn {
  send(text: string): void;
  close(code?: number, reason?: string): void;
}

type Parsed = { action: Action } | { error: "badMessage"; message: string };

/** Reads a seat's message (section 4.2). Card codes are checked by the rules, after the turn. */
export function parseMessage(raw: string): Parsed {
  let msg: unknown;
  try {
    msg = JSON.parse(raw);
  } catch {
    return { error: "badMessage", message: "The message isn't JSON." };
  }
  if (typeof msg !== "object" || msg === null || Array.isArray(msg)) {
    return { error: "badMessage", message: "The message must be a JSON object." };
  }
  const m = msg as Record<string, unknown>;
  switch (m.type) {
    case "play":
      if (!Array.isArray(m.cards)) return { error: "badMessage", message: "A play needs \"cards\", a list of card codes." };
      return { action: { type: "play", cards: m.cards as string[] } };
    case "pass":
      return { action: { type: "pass" } };
    case "tribute":
    case "returnTribute":
      if (m.card === undefined) return { error: "badMessage", message: "This message needs \"card\"." };
      return { action: { type: m.type, card: m.card as string } };
    default:
      return { error: "badMessage", message: "Unknown message type." };
  }
}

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
  lobby?: LobbyInfo;
}

interface Runtime {
  rec: TableRecord;
  conns: Map<Conn, number>;
  clockTimer?: NodeJS.Timeout;
  dealTimer?: NodeJS.Timeout;
  /** Serializes the work on one table. */
  queue: Promise<unknown>;
  /** The seats a bot or AI player in the server plays. */
  bots: Set<number>;
}

/** R15: the next hand is dealt 5 seconds after a hand ends. */
const NEXT_DEAL_MS = 5000;

/** Names the wait the turn clock times: a new key starts a full turn. */
function clockKey(g: GameState): string | null {
  if (pendingSeats(g).length === 0) return null;
  if (g.phase === "play") return [g.handNumber, g.phase, g.turn, g.plays, g.trick.passed.length].join(":");
  return g.handNumber + ":" + g.phase;
}

const newToken = () => randomBytes(24).toString("base64url");

export class TableService {
  private runtimes = new Map<string, Runtime>();

  private models = new Map<string, ModelPlayer>();

  constructor(
    private store: Store,
    private opts: TableServiceOptions = {},
  ) {}

  private model(name: string): ModelPlayer {
    let m = this.models.get(name);
    if (!m) {
      m = this.opts.models ? this.opts.models(name) : makeModel(name);
      this.models.set(name, m);
    }
    return m;
  }

  newSeatToken() {
    return newToken();
  }

  async create(opts: CreateTable): Promise<{ tableId: string; matchId: string; seatTokens: (string | null)[] }> {
    const id = "t" + randomBytes(6).toString("hex");
    const rec: TableRecord = {
      id,
      matchId: "m" + randomBytes(6).toString("hex"),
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
      version: 0,
      clockKey: null,
      lobby: opts.lobby ?? null,
    };
    if (!rec.lobby) await this.recordMatch(rec);
    await this.store.save(rec);
    const rt = this.newRuntime(rec);
    if (!rec.settings.test && (!rec.lobby || rec.lobby.started)) await this.exclusive(rt, () => this.deal(rt));
    return { tableId: id, matchId: rec.matchId, seatTokens: rec.seats.map((s) => s.token) };
  }

  private bindings = new Map<Conn, Runtime>();

  /** Connects a seat by its token. False when the token is unknown. */
  async connect(token: string, conn: Conn): Promise<boolean> {
    const found = await this.store.findByToken(token);
    const rt = found && (await this.runtime(found.tableId));
    if (!found || !rt) return false;
    this.attach(rt, found.seat, conn);
    return true;
  }

  /** The table and seat of a seat token, or null when it is unknown. */
  async seatByToken(token: string): Promise<{ rec: TableRecord; seat: number } | null> {
    const found = await this.store.findByToken(token);
    const rt = found && (await this.runtime(found.tableId));
    return found && rt ? { rec: rt.rec, seat: found.seat } : null;
  }

  private attach(rt: Runtime, seat: number, conn: Conn) {
    rt.conns.set(conn, seat);
    this.bindings.set(conn, rt);
    conn.send(JSON.stringify(stateFor(rt.rec, seat, Date.now())));
  }

  disconnect(conn: Conn) {
    const rt = this.bindings.get(conn);
    if (!rt) return;
    rt.conns.delete(conn);
    this.bindings.delete(conn);
  }

  /** A message from a connected seat. */
  async receive(conn: Conn, raw: string): Promise<void> {
    const rt = this.bindings.get(conn);
    if (!rt) return;
    const seat = rt.conns.get(conn)!;
    const parsed = parseMessage(raw);
    if ("error" in parsed) return sendError(conn, parsed.error, parsed.message);
    await this.exclusive(rt, async () => {
      const result = act(rt.rec.game, seat, parsed.action);
      if (!result.ok) return sendError(conn, result.code, result.message);
      rt.rec.game = result.state;
      rt.rec.timeout = null;
      await this.changed(rt);
    });
  }

  /** Sets the turn clock, saves the table and sends every connected seat its new state. */
  private async changed(rt: Runtime) {
    const rec = rt.rec;
    const now = Date.now();
    const key = clockKey(rec.game);
    if (key !== rec.clockKey) {
      rec.clockKey = key;
      rec.deadline = key === null ? null : now + rec.settings.clockSeconds * 1000;
    }
    rec.version += 1;
    await this.store.save(rec);
    for (const [conn, seat] of rt.conns) conn.send(JSON.stringify(stateFor(rec, seat, now)));
    this.schedule(rt);
  }

  private schedule(rt: Runtime) {
    const rec = rt.rec;
    clearTimeout(rt.clockTimer);
    const waiting = rec.timeout?.action === "wait";
    if (rec.deadline !== null && !waiting) {
      const key = rec.clockKey;
      rt.clockTimer = setTimeout(() => {
        void this.exclusive(rt, () => this.clockRanOut(rt, key));
      }, Math.max(0, rec.deadline - Date.now()));
    }
    if (rec.game.phase === "handOver" && !rec.settings.test && !rt.dealTimer) {
      rt.dealTimer = setTimeout(() => {
        rt.dealTimer = undefined;
        void this.exclusive(rt, async () => {
          if (rt.rec.game.phase === "handOver") await this.deal(rt);
        });
      }, NEXT_DEAL_MS);
    }
  }

  /** The turn clock's actions (R13), for every seat still pending. */
  private async clockRanOut(rt: Runtime, key: string | null | undefined) {
    const rec = rt.rec;
    if (rec.clockKey !== key || rec.deadline === null) return;
    // Timers may fire a moment early.
    if (rec.deadline > Date.now()) return this.schedule(rt);
    for (const { seat, action } of clockActions(rec.game)) {
      if (rec.clockKey !== key) break;
      if (action === null) {
        rec.timeout = { seat, action: "wait" };
      } else {
        const result = act(rec.game, seat, action);
        if (!result.ok) continue;
        rec.game = result.state;
        rec.timeout = { seat, action: action.type as "pass" | "tribute" | "returnTribute" };
      }
      rec.timeoutSeq += 1;
      await this.changed(rt);
    }
  }

  /** Built-in bots sit in the bot seats, and AI players in the model seats. */
  private seatBots(rt: Runtime) {
    const { botDelayMs, clockSeconds, aiModel } = rt.rec.settings;
    const delay = Math.min(botDelayMs, (clockSeconds * 1000) / 2);
    rt.rec.seats.forEach((s, seat) => {
      if ((s.kind !== "bot" && s.kind !== "model") || rt.bots.has(seat)) return;
      rt.bots.add(seat);
      const deliver = (conn: Conn, raw: string) => void this.receive(conn, raw);
      const bot =
        s.kind === "bot" ? new BotConn(delay, deliver) : new AiConn(this.model(aiModel ?? this.opts.aiModel ?? "fake"), delay, deliver);
      this.attach(rt, seat, bot);
    });
  }

  /** The table's state as seat 0 sees it, for tests. */
  async peek(id: string) {
    const rt = await this.runtime(id);
    return rt ? stateFor(rt.rec, 0, Date.now()) : null;
  }

  private async runtime(id: string): Promise<Runtime | null> {
    const known = this.runtimes.get(id);
    if (known) return known;
    const rec = await this.store.get(id);
    if (!rec) return null;
    return this.runtimes.get(id) ?? this.newRuntime(rec);
  }

  private newRuntime(rec: TableRecord): Runtime {
    const rt: Runtime = { rec, conns: new Map(), queue: Promise.resolve(), bots: new Set() };
    this.runtimes.set(rec.id, rt);
    this.seatBots(rt);
    return rt;
  }

  /** Records the table's match as it starts. It is rated when four different accounts sit there (R34). */
  private async recordMatch(rec: TableRecord) {
    const seats: MatchSeat[] = rec.seats.map((s) =>
      s.kind === "bot" || s.kind === "model" ? { kind: s.kind, userId: null } : { kind: "user", userId: s.userId ?? null },
    );
    const ids = seats.map((s) => s.userId).filter((x): x is string => x !== null);
    const known = await Promise.all([...new Set(ids)].map((id) => this.store.userById(id)));
    const rated = ids.length === 4 && new Set(ids).size === 4 && known.every((u) => u !== null);
    await this.store.createMatch({ matchId: rec.matchId, tableId: rec.id, rated, seats });
  }

  /** The table's record, to read; null for an unknown table. */
  async record(id: string): Promise<TableRecord | null> {
    return (await this.runtime(id))?.rec ?? null;
  }

  /**
   * Changes a table, one change at a time, then saves it and tells every seat. `change` checks first and throws
   * before it changes anything. A table whose lobby starts is dealt. Null for an unknown table.
   */
  async update<T>(id: string, change: (rec: TableRecord) => T): Promise<{ value: T } | null> {
    const rt = await this.runtime(id);
    if (!rt) return null;
    return this.exclusive(rt, async () => {
      const wasStarted = rt.rec.lobby?.started;
      const value = change(rt.rec);
      this.seatBots(rt);
      if (rt.rec.lobby && !wasStarted && rt.rec.lobby.started) {
        await this.recordMatch(rt.rec);
        await this.deal(rt);
      } else {
        await this.changed(rt);
      }
      return { value };
    });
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
    await this.changed(rt);
  }

  /**
   * Takes up the live tables after a start, so tables with bots, AI players or a running clock go on by themselves.
   * The seat whose turn it was gets a full turn, counted from now (R46).
   */
  async resume() {
    const now = Date.now();
    for (const rec of await this.store.live()) {
      if (this.runtimes.has(rec.id)) continue;
      rec.clockKey = clockKey(rec.game);
      rec.deadline = rec.clockKey === null ? null : now + rec.settings.clockSeconds * 1000;
      if (rec.timeout?.action === "wait") rec.timeout = null;
      this.schedule(this.newRuntime(rec));
    }
  }

  /** Waits until no table has work running. */
  async idle() {
    await Promise.all([...this.runtimes.values()].map((rt) => rt.queue));
  }

  close() {
    for (const rt of this.runtimes.values()) {
      clearTimeout(rt.clockTimer);
      clearTimeout(rt.dealTimer);
      for (const conn of rt.conns.keys()) if (conn instanceof BotConn || conn instanceof AiConn) conn.stop();
    }
  }
}

function sendError(conn: Conn, code: string, message: string) {
  conn.send(JSON.stringify({ type: "error", code, message }));
}

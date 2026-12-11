import { randomBytes } from "node:crypto";
import { ratingChanges, type RatingChange } from "./ratings.js";
import type { GameState } from "../rules/game.js";
import { MemoryEmails, type TestEmailStore } from "./mail.js";

export type SeatKind = "open" | "bot" | "model" | "user" | "empty";

/** A table made through the accounts interface, before and after its match starts (R31, R32). */
export interface LobbyInfo {
  private: boolean;
  creatorId: string;
  started: boolean;
  /** The accounts the creator invited. */
  invited: string[];
  /** Live voice for the people seated (R54); fixed when the table is made. Missing in records made before it. */
  roomVoice?: boolean;
}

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
  /** Set for tables made with `POST /api/tables`. */
  lobby?: LobbyInfo | null;
}

/** Whether a table has room voice (R54): only tables made through the accounts interface with it on. */
export function hasRoomVoice(rec: TableRecord): boolean {
  return rec.lobby?.roomVoice === true;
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

export interface User {
  id: string;
  email: string;
  passwordHash: string;
  displayName: string;
  rating: number;
  confirmed: boolean;
}

export type NewUser = Omit<User, "id" | "rating">;

/** Accounts and sign-ins (R30, R33). */
export interface AccountStore {
  /**
   * Creates an account. The email of an unconfirmed account isn't taken: that account starts again with the new
   * password and display name (R37). Null when a confirmed account has the email.
   */
  createUser(user: NewUser): Promise<User | null>;
  userByEmail(email: string): Promise<User | null>;
  userById(id: string): Promise<User | null>;
  confirmUser(id: string): Promise<void>;
  /** Sets a new password and ends every sign-in of the account (R37). */
  setPassword(id: string, passwordHash: string): Promise<void>;
  addSession(tokenHash: string, userId: string): Promise<void>;
  sessionUser(tokenHash: string): Promise<string | null>;
  /** Keeps a new email code, in place of any earlier one for the same email and purpose. */
  putCode(email: string, purpose: CodePurpose, codeHash: string, expiresAt: number): Promise<void>;
  /**
   * Uses a code once (R37): true when it is right, unused, not expired and has had fewer than 5 wrong tries. A wrong
   * code counts as a try.
   */
  useCode(email: string, purpose: CodePurpose, codeHash: string, now: number): Promise<boolean>;
}

export type CodePurpose = "signup" | "reset";

export interface Invitation {
  tableId: string;
  creatorId: string;
  creatorName: string;
}

/** Private tables' invitations (R31, R39, R44). */
export interface InvitationStore {
  addInvitation(tableId: string, userId: string, creatorId: string, at: number): Promise<void>;
  /** The invitations to tables whose match hasn't started, newest first. */
  invitationsFor(userId: string): Promise<Invitation[]>;
  /** Counts one invitation email, unless the account has sent 16 in the last 60 minutes (R39): then false. */
  takeInviteEmail(userId: string, now: number): Promise<boolean>;
}

export const INVITE_EMAILS_PER_HOUR = 16;
export const HOUR_MS = 60 * 60 * 1000;

/** Five wrong tries end a code (R37). */
export const MAX_CODE_TRIES = 5;

interface CodeRecord {
  codeHash: string;
  expiresAt: number;
  tries: number;
  used: boolean;
}

export type MatchSeat = { kind: "user" | "bot" | "model"; userId: string | null };

export interface MatchRecord {
  matchId: string;
  tableId: string;
  status: "playing" | "finished";
  winner: 0 | 1 | null;
  rated: boolean;
  seats: MatchSeat[];
  ratingChanges: RatingChange[];
}

/** Matches and ratings (R33 to R35). */
export interface MatchStore {
  /** Records a match as it starts; a match recorded already stays as it is. */
  createMatch(m: { matchId: string; tableId: string; rated: boolean; seats: MatchSeat[] }): Promise<void>;
  getMatch(id: string): Promise<MatchRecord | null>;
}

/** A copy's heartbeat (R63): also its lease on the tables it runs. */
export interface CopyBeat {
  name: string;
  /** Where the other copies reach it, such as `http://10.0.0.5:3000`. */
  address: string;
  cpu: number;
  memory: number;
  tables: number;
  /** Set from SIGTERM on: it takes no new tables. */
  stopping: boolean;
}

/** A table this copy now runs, with the epoch its writes must carry. */
export interface Acquired {
  rec: TableRecord;
  epoch: number;
}

/** Where a table is run, as far as the database knows. */
export interface Location {
  owner: string | null;
  address: string | null;
  /** The owner's heartbeat is recent. */
  alive: boolean;
  live: boolean;
}

/**
 * Several copies on one database (R50, R67, R68): each table has one owner and an epoch. A copy writes a table only at
 * its epoch, so a copy that has lost a table can't write it any more.
 */
export interface ClusterStore {
  beat(c: CopyBeat): Promise<void>;
  /** The copies whose heartbeat is younger than the lease. */
  copies(leaseMs: number): Promise<CopyBeat[]>;
  /** Writes a new table, owned by `owner` at epoch 1. */
  insertOwned(t: TableRecord, owner: string): Promise<number>;
  /** Writes a table when `owner` still owns it at `epoch`; false when it doesn't. */
  saveOwned(t: TableRecord, owner: string, epoch: number): Promise<boolean>;
  locate(id: string, leaseMs: number): Promise<Location | null>;
  /**
   * Takes a table, with a new epoch, when it has no owner, its owner's heartbeat is older than the lease, or `me`
   * owns it. Otherwise answers its owner; null for an unknown table.
   */
  acquire(id: string, me: string, leaseMs: number): Promise<Acquired | { owner: string; address: string | null } | null>;
  /** Takes back the live tables a copy of the same name ran before it started again. */
  claimOwn(me: string): Promise<Acquired[]>;
  /** Takes up to `max` live tables that have no owner or whose owner's heartbeat is old. */
  claimOrphans(me: string, leaseMs: number, max: number): Promise<Acquired[]>;
  /** The live tables a copy owns, with their epochs. */
  owned(me: string): Promise<Record<string, number>>;
  /** Gives up every table a copy owns, so other copies take them at once. */
  release(me: string): Promise<void>;
  /** The number of live tables each copy owns. */
  liveCounts(): Promise<Record<string, number>>;
}

export type Store = TableStore & AccountStore & InvitationStore & MatchStore & ClusterStore & TestEmailStore;

/**
 * The match as it should be once its table's record is saved: finished with the winner and, when rated, the new
 * ratings, when the table's match is over and the match still plays. Null when nothing changes, so saving again
 * changes each rating once (R47).
 */
export function finishing(t: TableRecord, m: MatchRecord | null, ratings: Map<string, number>): MatchRecord | null {
  if (!m || m.status !== "playing" || t.game.phase !== "matchOver" || t.game.winner === null) return null;
  const winner = t.game.winner;
  const changes = m.rated
    ? ratingChanges(m.seats.map((s) => ({ userId: s.userId!, rating: ratings.get(s.userId!) ?? 1500 })), winner)
    : [];
  return { ...m, status: "finished", winner, ratingChanges: changes };
}

const newUserId = () => "u" + randomBytes(8).toString("hex");
export { newUserId };

/** The store kept in memory, as JSON, so every read is a copy. */
export class MemoryStore extends MemoryEmails implements Store {
  private users = new Map<string, User>();
  private sessions = new Map<string, string>();
  private codes = new Map<string, CodeRecord>();
  private invitations: { tableId: string; userId: string; creatorId: string; at: number }[] = [];
  private inviteEmails = new Map<string, number[]>();

  async addInvitation(tableId: string, userId: string, creatorId: string, at: number): Promise<void> {
    this.invitations = this.invitations.filter((i) => !(i.tableId === tableId && i.userId === userId));
    this.invitations.push({ tableId, userId, creatorId, at });
  }

  async invitationsFor(userId: string): Promise<Invitation[]> {
    const out: (Invitation & { at: number })[] = [];
    for (const i of this.invitations) {
      if (i.userId !== userId) continue;
      const table = await this.get(i.tableId);
      if (!table || table.lobby?.started !== false) continue;
      const creator = await this.userById(i.creatorId);
      out.push({ tableId: i.tableId, creatorId: i.creatorId, creatorName: creator?.displayName ?? "", at: i.at });
    }
    return out.sort((a, b) => b.at - a.at).map(({ at: _at, ...rest }) => rest);
  }

  async takeInviteEmail(userId: string, now: number): Promise<boolean> {
    const recent = (this.inviteEmails.get(userId) ?? []).filter((t) => t > now - HOUR_MS);
    if (recent.length >= INVITE_EMAILS_PER_HOUR) return false;
    this.inviteEmails.set(userId, [...recent, now]);
    return true;
  }

  async putCode(email: string, purpose: CodePurpose, codeHash: string, expiresAt: number): Promise<void> {
    this.codes.set(purpose + ":" + email, { codeHash, expiresAt, tries: 0, used: false });
  }

  async useCode(email: string, purpose: CodePurpose, codeHash: string, now: number): Promise<boolean> {
    const c = this.codes.get(purpose + ":" + email);
    if (!c || c.used || c.expiresAt <= now || c.tries >= MAX_CODE_TRIES) return false;
    if (c.codeHash !== codeHash) {
      c.tries += 1;
      return false;
    }
    c.used = true;
    return true;
  }

  async createUser(u: NewUser): Promise<User | null> {
    const old = await this.userByEmail(u.email);
    if (old?.confirmed) return null;
    const user: User = { ...u, id: old?.id ?? newUserId(), rating: old?.rating ?? 1500 };
    this.users.set(user.id, user);
    return { ...user };
  }

  async userByEmail(email: string): Promise<User | null> {
    const u = [...this.users.values()].find((x) => x.email === email);
    return u ? { ...u } : null;
  }

  async userById(id: string): Promise<User | null> {
    const u = this.users.get(id);
    return u ? { ...u } : null;
  }

  async confirmUser(id: string): Promise<void> {
    const u = this.users.get(id);
    if (u) u.confirmed = true;
  }

  async setPassword(id: string, passwordHash: string): Promise<void> {
    const u = this.users.get(id);
    if (u) u.passwordHash = passwordHash;
    for (const [token, userId] of this.sessions) if (userId === id) this.sessions.delete(token);
  }

  async addSession(tokenHash: string, userId: string): Promise<void> {
    this.sessions.set(tokenHash, userId);
  }

  async sessionUser(tokenHash: string): Promise<string | null> {
    return this.sessions.get(tokenHash) ?? null;
  }

  private tables = new Map<string, string>();
  private owners = new Map<string, { owner: string | null; epoch: number }>();
  private beats = new Map<string, CopyBeat & { at: number }>();

  async beat(c: CopyBeat): Promise<void> {
    this.beats.set(c.name, { ...c, at: Date.now() });
  }

  private aliveCopy(name: string | null, leaseMs: number) {
    const b = name === null ? undefined : this.beats.get(name);
    return b !== undefined && b.at > Date.now() - leaseMs;
  }

  async copies(leaseMs: number): Promise<CopyBeat[]> {
    return [...this.beats.values()].filter((b) => this.aliveCopy(b.name, leaseMs)).map(({ at: _at, ...b }) => b);
  }

  async insertOwned(t: TableRecord, owner: string): Promise<number> {
    await this.save(t);
    this.owners.set(t.id, { owner, epoch: 1 });
    return 1;
  }

  async saveOwned(t: TableRecord, owner: string, epoch: number): Promise<boolean> {
    const o = this.owners.get(t.id);
    if (!o || o.owner !== owner || o.epoch !== epoch) return false;
    await this.save(t);
    return true;
  }

  async locate(id: string, leaseMs: number): Promise<Location | null> {
    const t = await this.get(id);
    if (!t) return null;
    const owner = this.owners.get(id)?.owner ?? null;
    return {
      owner,
      address: owner === null ? null : (this.beats.get(owner)?.address ?? null),
      alive: this.aliveCopy(owner, leaseMs),
      live: t.game.phase !== "matchOver",
    };
  }

  private take(id: string, me: string): Acquired {
    const o = this.owners.get(id) ?? { owner: null, epoch: 0 };
    const next = { owner: me, epoch: o.epoch + 1 };
    this.owners.set(id, next);
    return { rec: JSON.parse(this.tables.get(id)!) as TableRecord, epoch: next.epoch };
  }

  async acquire(id: string, me: string, leaseMs: number) {
    if (!this.tables.has(id)) return null;
    const owner = this.owners.get(id)?.owner ?? null;
    if (owner === null || owner === me || !this.aliveCopy(owner, leaseMs)) return this.take(id, me);
    return { owner, address: this.beats.get(owner)?.address ?? null };
  }

  async claimOwn(me: string): Promise<Acquired[]> {
    const ids = Object.keys(await this.owned(me));
    return ids.map((id) => this.take(id, me));
  }

  async claimOrphans(me: string, leaseMs: number, max: number): Promise<Acquired[]> {
    const out: Acquired[] = [];
    for (const t of await this.live()) {
      if (out.length >= max) break;
      const owner = this.owners.get(t.id)?.owner ?? null;
      if (owner === null || !this.aliveCopy(owner, leaseMs)) out.push(this.take(t.id, me));
    }
    return out;
  }

  async owned(me: string): Promise<Record<string, number>> {
    const out: Record<string, number> = {};
    for (const t of await this.live()) {
      const o = this.owners.get(t.id);
      if (o?.owner === me) out[t.id] = o.epoch;
    }
    return out;
  }

  async release(me: string): Promise<void> {
    for (const [id, o] of this.owners) if (o.owner === me) this.owners.set(id, { owner: null, epoch: o.epoch + 1 });
  }

  async liveCounts(): Promise<Record<string, number>> {
    const out: Record<string, number> = {};
    for (const t of await this.live()) {
      const owner = this.owners.get(t.id)?.owner;
      if (owner) out[owner] = (out[owner] ?? 0) + 1;
    }
    return out;
  }

  private tokens = new Map<string, { tableId: string; seat: number }>();

  async get(id: string): Promise<TableRecord | null> {
    const text = this.tables.get(id);
    return text ? (JSON.parse(text) as TableRecord) : null;
  }

  private matches = new Map<string, MatchRecord>();

  async createMatch(m: { matchId: string; tableId: string; rated: boolean; seats: MatchSeat[] }): Promise<void> {
    if (this.matches.has(m.matchId)) return;
    this.matches.set(m.matchId, { ...m, status: "playing", winner: null, ratingChanges: [] });
  }

  async getMatch(id: string): Promise<MatchRecord | null> {
    const m = this.matches.get(id);
    return m ? structuredClone(m) : null;
  }

  async save(table: TableRecord): Promise<void> {
    const m = this.matches.get(table.matchId) ?? null;
    const ratings = new Map([...this.users.values()].map((u) => [u.id, u.rating]));
    const done = finishing(table, m, ratings);
    if (done) {
      this.matches.set(done.matchId, done);
      for (const c of done.ratingChanges) {
        const u = this.users.get(c.userId);
        if (u) u.rating = c.after;
      }
    }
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

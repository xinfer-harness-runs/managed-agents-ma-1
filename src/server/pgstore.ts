import type pg from "pg";
import { migrate, openPool } from "./db.js";
import type { Email } from "./mail.js";
import {
  HOUR_MS,
  INVITE_EMAILS_PER_HOUR,
  MAX_CODE_TRIES,
  finishing,
  newUserId,
  type Acquired,
  type CopyBeat,
  type Location,
  type MatchRecord,
  type MatchSeat,
  type CodePurpose,
  type Invitation,
  type NewUser, type Store, type TableRecord, type User } from "./store.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function toUser(r: any): User {
  return {
    id: r.id,
    email: r.email,
    passwordHash: r.password_hash,
    displayName: r.display_name,
    rating: r.rating,
    confirmed: r.confirmed,
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function toMatch(r: any): MatchRecord {
  return {
    matchId: r.id,
    tableId: r.table_id,
    status: r.status,
    winner: r.winner,
    rated: r.rated,
    seats: r.seats,
    ratingChanges: r.rating_changes,
  };
}

const isLive = (t: TableRecord) => t.game.phase !== "matchOver";

const tokensOf = (t: TableRecord) => t.seats.map((s) => s.token).filter((x): x is string => !!x);

/** True when the copy named by the owner column has a heartbeat younger than the lease, in ms, in `$lease`. */
const ALIVE = (owner: string, lease: string) =>
  `EXISTS (SELECT 1 FROM copies c WHERE c.name = ${owner} AND c.heartbeat_at > now() - make_interval(secs => ${lease}::float8 / 1000))`;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const acquired = (rows: any[]): Acquired[] => rows.map((r) => ({ rec: r.data as TableRecord, epoch: Number(r.epoch) }));

/** Group 2's store: everything in Postgres, at DATABASE_URL (R14, R33). */
export class PgStore implements Store {
  private constructor(readonly pool: pg.Pool) {}

  static async open(url: string): Promise<PgStore> {
    const pool = openPool(url);
    try {
      await migrate(pool);
    } catch (err) {
      await pool.end();
      throw err;
    }
    return new PgStore(pool);
  }

  async close() {
    await this.pool.end();
  }

  async get(id: string): Promise<TableRecord | null> {
    const { rows } = await this.pool.query("SELECT data FROM tables WHERE id = $1", [id]);
    return rows[0] ? (rows[0].data as TableRecord) : null;
  }

  async save(t: TableRecord): Promise<void> {
    const tokens = t.seats.map((s) => s.token).filter((x): x is string => !!x);
    if (t.game.phase === "matchOver") return this.tx((c) => this.saveFinished(c, t, tokens));
    await this.pool.query(
      `INSERT INTO tables (id, data, tokens, live, started, updated_at) VALUES ($1, $2, $3, $4, $5, now())
       ON CONFLICT (id) DO UPDATE SET data = excluded.data, tokens = excluded.tokens, live = excluded.live,
         started = excluded.started, updated_at = now()`,
      [t.id, JSON.stringify(t), tokens, isLive(t), t.lobby?.started ?? true],
    );
  }

  /** Saves a table whose match is over, and finishes its match and ratings in the same transaction (R47). */
  private async saveFinished(c: pg.PoolClient, t: TableRecord, tokens: string[]) {
    await this.finishMatch(c, t);
    await c.query(
      `INSERT INTO tables (id, data, tokens, live, started, updated_at) VALUES ($1, $2, $3, false, true, now())
       ON CONFLICT (id) DO UPDATE SET data = excluded.data, tokens = excluded.tokens, live = false, updated_at = now()`,
      [t.id, JSON.stringify(t), tokens],
    );
  }

  /** Finishes the table's match and changes the ratings, once: only a match that still plays changes (R47). */
  private async finishMatch(c: pg.PoolClient, t: TableRecord) {
    const { rows } = await c.query("SELECT * FROM matches WHERE id = $1 FOR UPDATE", [t.matchId]);
    const m = rows[0] ? toMatch(rows[0]) : null;
    const ids = m?.rated ? m.seats.map((s) => s.userId!) : [];
    const users = ids.length
      ? (await c.query("SELECT id, rating FROM users WHERE id = ANY($1) ORDER BY id FOR UPDATE", [ids])).rows
      : [];
    const done = finishing(t, m, new Map(users.map((u) => [u.id as string, u.rating as number])));
    if (done) {
      for (const ch of done.ratingChanges) await c.query("UPDATE users SET rating = $2 WHERE id = $1", [ch.userId, ch.after]);
      await c.query(
        "UPDATE matches SET status = 'finished', winner = $2, rating_changes = $3, finished_at = now() WHERE id = $1",
        [done.matchId, done.winner, JSON.stringify(done.ratingChanges)],
      );
    }
  }

  async createMatch(m: { matchId: string; tableId: string; rated: boolean; seats: MatchSeat[] }): Promise<void> {
    await this.pool.query(
      `INSERT INTO matches (id, table_id, status, rated, seats) VALUES ($1, $2, 'playing', $3, $4)
       ON CONFLICT (id) DO NOTHING`,
      [m.matchId, m.tableId, m.rated, JSON.stringify(m.seats)],
    );
  }

  async getMatch(id: string): Promise<MatchRecord | null> {
    const { rows } = await this.pool.query("SELECT * FROM matches WHERE id = $1", [id]);
    return rows[0] ? toMatch(rows[0]) : null;
  }

  async findByToken(token: string): Promise<{ tableId: string; seat: number } | null> {
    const { rows } = await this.pool.query("SELECT id, data->'seats' AS seats FROM tables WHERE tokens @> ARRAY[$1]", [token]);
    if (!rows[0]) return null;
    const seat = (rows[0].seats as { token: string | null }[]).findIndex((s) => s.token === token);
    return { tableId: rows[0].id, seat };
  }

  async list(): Promise<TableRecord[]> {
    const { rows } = await this.pool.query("SELECT data FROM tables");
    return rows.map((r) => r.data as TableRecord);
  }

  async live(): Promise<TableRecord[]> {
    const { rows } = await this.pool.query("SELECT data FROM tables WHERE live");
    return rows.map((r) => r.data as TableRecord);
  }

  async createUser(u: NewUser): Promise<User | null> {
    const { rows } = await this.pool.query(
      `INSERT INTO users (id, email, password_hash, display_name, confirmed) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (email) DO UPDATE SET password_hash = excluded.password_hash, display_name = excluded.display_name,
         confirmed = excluded.confirmed
       WHERE NOT users.confirmed
       RETURNING *`,
      [newUserId(), u.email, u.passwordHash, u.displayName, u.confirmed],
    );
    return rows[0] ? toUser(rows[0]) : null;
  }

  async userByEmail(email: string): Promise<User | null> {
    const { rows } = await this.pool.query("SELECT * FROM users WHERE email = $1", [email]);
    return rows[0] ? toUser(rows[0]) : null;
  }

  async userById(id: string): Promise<User | null> {
    const { rows } = await this.pool.query("SELECT * FROM users WHERE id = $1", [id]);
    return rows[0] ? toUser(rows[0]) : null;
  }

  async confirmUser(id: string): Promise<void> {
    await this.pool.query("UPDATE users SET confirmed = true WHERE id = $1", [id]);
  }

  async setPassword(id: string, passwordHash: string): Promise<void> {
    await this.tx(async (c) => {
      await c.query("UPDATE users SET password_hash = $2 WHERE id = $1", [id, passwordHash]);
      await c.query("DELETE FROM sessions WHERE user_id = $1", [id]);
    });
  }

  async addSession(tokenHash: string, userId: string): Promise<void> {
    await this.pool.query("INSERT INTO sessions (token_hash, user_id) VALUES ($1, $2)", [tokenHash, userId]);
  }

  async sessionUser(tokenHash: string): Promise<string | null> {
    const { rows } = await this.pool.query("SELECT user_id FROM sessions WHERE token_hash = $1", [tokenHash]);
    return rows[0]?.user_id ?? null;
  }

  async putCode(email: string, purpose: CodePurpose, codeHash: string, expiresAt: number): Promise<void> {
    await this.pool.query(
      `INSERT INTO email_codes (email, purpose, code_hash, expires_at, tries, used) VALUES ($1, $2, $3, $4, 0, false)
       ON CONFLICT (email, purpose) DO UPDATE SET code_hash = excluded.code_hash, expires_at = excluded.expires_at,
         tries = 0, used = false`,
      [email, purpose, codeHash, new Date(expiresAt)],
    );
  }

  async useCode(email: string, purpose: CodePurpose, codeHash: string, now: number): Promise<boolean> {
    // One statement, so two tries at the same moment can't both use the code or both escape the count.
    const { rows } = await this.pool.query(
      `UPDATE email_codes SET
         used = (code_hash = $3),
         tries = tries + (CASE WHEN code_hash = $3 THEN 0 ELSE 1 END)
       WHERE email = $1 AND purpose = $2 AND NOT used AND expires_at > $4 AND tries < $5
       RETURNING used`,
      [email, purpose, codeHash, new Date(now), MAX_CODE_TRIES],
    );
    return rows[0]?.used === true;
  }

  async addInvitation(tableId: string, userId: string, creatorId: string, at: number): Promise<void> {
    await this.pool.query(
      `INSERT INTO invitations (table_id, user_id, creator_id, created_at) VALUES ($1, $2, $3, $4)
       ON CONFLICT (table_id, user_id) DO UPDATE SET created_at = excluded.created_at`,
      [tableId, userId, creatorId, new Date(at)],
    );
  }

  async invitationsFor(userId: string): Promise<Invitation[]> {
    const { rows } = await this.pool.query(
      `SELECT i.table_id, i.creator_id, u.display_name FROM invitations i
       JOIN tables t ON t.id = i.table_id
       JOIN users u ON u.id = i.creator_id
       WHERE i.user_id = $1 AND NOT t.started
       ORDER BY i.created_at DESC`,
      [userId],
    );
    return rows.map((r) => ({ tableId: r.table_id, creatorId: r.creator_id, creatorName: r.display_name }));
  }

  async takeInviteEmail(userId: string, now: number): Promise<boolean> {
    return this.tx(async (c) => {
      // One account's invitations take turns, so two at the same moment can't both slip under the limit.
      await c.query("SELECT pg_advisory_xact_lock(hashtext('invite:' || $1))", [userId]);
      const { rows } = await c.query(
        "SELECT count(*)::int AS n FROM invite_emails WHERE user_id = $1 AND sent_at > $2",
        [userId, new Date(now - HOUR_MS)],
      );
      if (rows[0].n >= INVITE_EMAILS_PER_HOUR) return false;
      await c.query("INSERT INTO invite_emails (user_id, sent_at) VALUES ($1, $2)", [userId, new Date(now)]);
      return true;
    });
  }

  async beat(c: CopyBeat): Promise<void> {
    await this.pool.query(
      `INSERT INTO copies (name, address, cpu, memory, tables, stopping, heartbeat_at) VALUES ($1, $2, $3, $4, $5, $6, now())
       ON CONFLICT (name) DO UPDATE SET address = excluded.address, cpu = excluded.cpu, memory = excluded.memory,
         tables = excluded.tables, stopping = excluded.stopping, heartbeat_at = now()`,
      [c.name, c.address, c.cpu, c.memory, c.tables, c.stopping],
    );
  }

  async copies(leaseMs: number): Promise<CopyBeat[]> {
    const { rows } = await this.pool.query(
      `SELECT name, address, cpu, memory, tables, stopping FROM copies
       WHERE heartbeat_at > now() - make_interval(secs => $1::float8 / 1000) ORDER BY name`,
      [leaseMs],
    );
    return rows as CopyBeat[];
  }

  async insertOwned(t: TableRecord, owner: string): Promise<number> {
    await this.pool.query(
      `INSERT INTO tables (id, data, tokens, live, started, owner, epoch, updated_at) VALUES ($1, $2, $3, $4, $5, $6, 1, now())`,
      [t.id, JSON.stringify(t), tokensOf(t), isLive(t), t.lobby?.started ?? true, owner],
    );
    return 1;
  }

  async saveOwned(t: TableRecord, owner: string, epoch: number): Promise<boolean> {
    return this.tx(async (c) => {
      const { rowCount } = await c.query(
        `UPDATE tables SET data = $2, tokens = $3, live = $4, started = $5, updated_at = now()
         WHERE id = $1 AND owner = $6 AND epoch = $7`,
        [t.id, JSON.stringify(t), tokensOf(t), isLive(t), t.lobby?.started ?? true, owner, epoch],
      );
      if (rowCount !== 1) return false;
      if (!isLive(t)) await this.finishMatch(c, t);
      return true;
    });
  }

  async locate(id: string, leaseMs: number): Promise<Location | null> {
    const { rows } = await this.pool.query(
      `SELECT t.owner, t.live, c.address, ${ALIVE("t.owner", "$2")} AS alive
       FROM tables t LEFT JOIN copies c ON c.name = t.owner WHERE t.id = $1`,
      [id, leaseMs],
    );
    if (!rows[0]) return null;
    return { owner: rows[0].owner, address: rows[0].address, alive: rows[0].alive, live: rows[0].live };
  }

  async acquire(id: string, me: string, leaseMs: number) {
    const { rows } = await this.pool.query(
      `UPDATE tables t SET owner = $2, epoch = t.epoch + 1
       WHERE t.id = $1 AND (t.owner IS NULL OR t.owner = $2 OR NOT ${ALIVE("t.owner", "$3")})
       RETURNING t.data, t.epoch`,
      [id, me, leaseMs],
    );
    if (rows[0]) return acquired(rows)[0];
    const where = await this.locate(id, leaseMs);
    return where?.owner ? { owner: where.owner, address: where.address } : null;
  }

  async claimOwn(me: string): Promise<Acquired[]> {
    const { rows } = await this.pool.query(
      "UPDATE tables SET owner = $1, epoch = epoch + 1 WHERE owner = $1 AND live RETURNING data, epoch",
      [me],
    );
    return acquired(rows);
  }

  async claimOrphans(me: string, leaseMs: number, max: number): Promise<Acquired[]> {
    const orphan = (t: string) => `${t}.live AND (${t}.owner IS NULL OR NOT ${ALIVE(t + ".owner", "$2")})`;
    const { rows } = await this.pool.query(
      `UPDATE tables t SET owner = $1, epoch = t.epoch + 1
       WHERE t.id IN (SELECT x.id FROM tables x WHERE ${orphan("x")} LIMIT $3 FOR UPDATE SKIP LOCKED) AND ${orphan("t")}
       RETURNING t.data, t.epoch`,
      [me, leaseMs, max],
    );
    return acquired(rows);
  }

  async owned(me: string): Promise<Record<string, number>> {
    const { rows } = await this.pool.query("SELECT id, epoch FROM tables WHERE owner = $1 AND live", [me]);
    return Object.fromEntries(rows.map((r) => [r.id, Number(r.epoch)]));
  }

  async release(me: string): Promise<void> {
    await this.pool.query("UPDATE tables SET owner = NULL, epoch = epoch + 1 WHERE owner = $1", [me]);
  }

  async liveCounts(): Promise<Record<string, number>> {
    const { rows } = await this.pool.query(
      "SELECT owner, count(*)::int AS n FROM tables WHERE live AND owner IS NOT NULL GROUP BY owner",
    );
    return Object.fromEntries(rows.map((r) => [r.owner, r.n]));
  }

  async keepTestEmail(e: Email): Promise<void> {
    await this.pool.query("INSERT INTO test_emails (to_address, subject, text) VALUES ($1, $2, $3)", [e.to, e.subject, e.text]);
  }

  async testEmails(to: string): Promise<Email[]> {
    const { rows } = await this.pool.query(
      "SELECT to_address, subject, text FROM test_emails WHERE lower(to_address) = $1 ORDER BY id",
      [to],
    );
    return rows.map((r) => ({ to: r.to_address, subject: r.subject, text: r.text }));
  }

  /** Runs work in one transaction. */
  private async tx<T>(work: (c: pg.PoolClient) => Promise<T>): Promise<T> {
    const c = await this.pool.connect();
    try {
      await c.query("BEGIN");
      const out = await work(c);
      await c.query("COMMIT");
      return out;
    } catch (err) {
      await c.query("ROLLBACK").catch(() => undefined);
      throw err;
    } finally {
      c.release();
    }
  }
}

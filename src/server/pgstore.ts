import type pg from "pg";
import { migrate, openPool } from "./db.js";
import type { TableRecord, TableStore } from "./store.js";

const isLive = (t: TableRecord) => t.game.phase !== "matchOver";

/** Group 2's store: everything in Postgres, at DATABASE_URL (R14, R33). */
export class PgStore implements TableStore {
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
    await this.pool.query(
      `INSERT INTO tables (id, data, tokens, live, updated_at) VALUES ($1, $2, $3, $4, now())
       ON CONFLICT (id) DO UPDATE SET data = excluded.data, tokens = excluded.tokens, live = excluded.live,
         updated_at = now()`,
      [t.id, JSON.stringify(t), tokens, isLive(t)],
    );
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
}

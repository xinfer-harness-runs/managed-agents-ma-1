import pg from "pg";

/** R49: the server holds at most 10 connections to Postgres. */
export const MAX_CONNECTIONS = 10;

/** The database's changes, in order. Each runs once, in its own transaction. */
export const MIGRATIONS: string[] = [
  `CREATE TABLE tables (
     id text PRIMARY KEY,
     data jsonb NOT NULL,
     tokens text[] NOT NULL DEFAULT '{}',
     live boolean NOT NULL DEFAULT true,
     updated_at timestamptz NOT NULL DEFAULT now()
   );
   CREATE INDEX tables_tokens ON tables USING gin (tokens);
   CREATE INDEX tables_live ON tables (live) WHERE live;`,
  `CREATE TABLE users (
     id text PRIMARY KEY,
     email text NOT NULL UNIQUE,
     password_hash text NOT NULL,
     display_name text NOT NULL,
     rating integer NOT NULL DEFAULT 1500,
     confirmed boolean NOT NULL,
     created_at timestamptz NOT NULL DEFAULT now()
   );
   CREATE TABLE sessions (
     token_hash text PRIMARY KEY,
     user_id text NOT NULL REFERENCES users (id) ON DELETE CASCADE,
     created_at timestamptz NOT NULL DEFAULT now()
   );
   CREATE INDEX sessions_user ON sessions (user_id);`,
  `CREATE TABLE email_codes (
     email text NOT NULL,
     purpose text NOT NULL,
     code_hash text NOT NULL,
     expires_at timestamptz NOT NULL,
     tries integer NOT NULL DEFAULT 0,
     used boolean NOT NULL DEFAULT false,
     PRIMARY KEY (email, purpose)
   );`,
  `ALTER TABLE tables ADD COLUMN started boolean NOT NULL DEFAULT true;
   CREATE TABLE invitations (
     table_id text NOT NULL,
     user_id text NOT NULL,
     creator_id text NOT NULL,
     created_at timestamptz NOT NULL,
     PRIMARY KEY (table_id, user_id)
   );
   CREATE INDEX invitations_user ON invitations (user_id, created_at DESC);
   CREATE TABLE invite_emails (
     id bigserial PRIMARY KEY,
     user_id text NOT NULL,
     sent_at timestamptz NOT NULL
   );
   CREATE INDEX invite_emails_user ON invite_emails (user_id, sent_at);`,
  `CREATE TABLE matches (
     id text PRIMARY KEY,
     table_id text NOT NULL,
     status text NOT NULL,
     winner integer,
     rated boolean NOT NULL,
     seats jsonb NOT NULL,
     rating_changes jsonb NOT NULL DEFAULT '[]',
     created_at timestamptz NOT NULL DEFAULT now(),
     finished_at timestamptz
   );`,
  `ALTER TABLE tables ADD COLUMN owner text, ADD COLUMN epoch bigint NOT NULL DEFAULT 0;
   CREATE INDEX tables_owner ON tables (owner) WHERE live;
   CREATE TABLE copies (
     name text PRIMARY KEY,
     address text NOT NULL,
     cpu double precision NOT NULL,
     memory double precision NOT NULL,
     tables integer NOT NULL,
     stopping boolean NOT NULL,
     heartbeat_at timestamptz NOT NULL
   );`,
  `CREATE TABLE test_emails (
     id bigserial PRIMARY KEY,
     to_address text NOT NULL,
     subject text NOT NULL,
     text text NOT NULL,
     sent_at timestamptz NOT NULL DEFAULT now()
   );
   CREATE INDEX test_emails_to ON test_emails (lower(to_address), id);`,
];

/** Any number at all; it names the lock held while the database is set up. */
const MIGRATION_LOCK = 4820193;

export function openPool(url: string): pg.Pool {
  const pool = new pg.Pool({ connectionString: url, max: MAX_CONNECTIONS });
  // An idle connection that breaks must not crash the server; the pool replaces it.
  pool.on("error", (err) => console.error("Postgres:", err.message));
  return pool;
}

/** Sets up the database, or brings it up to date, while holding a lock so this happens once. */
export async function migrate(pool: pg.Pool): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("SELECT pg_advisory_lock($1)", [MIGRATION_LOCK]);
    await client.query("CREATE TABLE IF NOT EXISTS schema_migrations (id integer PRIMARY KEY)");
    const done = new Set((await client.query("SELECT id FROM schema_migrations")).rows.map((r) => r.id as number));
    for (let i = 0; i < MIGRATIONS.length; i++) {
      if (done.has(i + 1)) continue;
      await client.query("BEGIN");
      try {
        await client.query(MIGRATIONS[i]);
        await client.query("INSERT INTO schema_migrations (id) VALUES ($1)", [i + 1]);
        await client.query("COMMIT");
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      }
    }
  } finally {
    await client.query("SELECT pg_advisory_unlock($1)", [MIGRATION_LOCK]).catch(() => undefined);
    client.release();
  }
}

import pg from "pg";
import { randomBytes } from "node:crypto";

/** The Postgres database the tests use, at DATABASE_URL. */
export function baseDatabaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("Set DATABASE_URL to a Postgres database to run the integration tests.");
  return url;
}

/** A new, empty schema in the test database, so each test server starts from nothing. */
export async function freshDatabaseUrl(): Promise<string> {
  const base = baseDatabaseUrl();
  const schema = "test_" + randomBytes(6).toString("hex");
  const client = new pg.Client(base);
  await client.connect();
  await client.query("CREATE SCHEMA " + schema);
  await client.end();
  const url = new URL(base);
  url.searchParams.set("options", "-c search_path=" + schema);
  return url.toString();
}

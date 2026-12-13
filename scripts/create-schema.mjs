// Creates the schema named by E2E_SCHEMA in the database at DATABASE_URL, so the browser tests' server starts from an
// empty database. Does nothing without them.
import pg from "pg";

const { DATABASE_URL, E2E_SCHEMA } = process.env;
if (DATABASE_URL && E2E_SCHEMA) {
  if (!/^[a-z0-9_]+$/.test(E2E_SCHEMA)) throw new Error("E2E_SCHEMA: letters, digits and _ only");
  const client = new pg.Client(DATABASE_URL);
  await client.connect();
  await client.query("CREATE SCHEMA IF NOT EXISTS " + E2E_SCHEMA);
  await client.end();
}

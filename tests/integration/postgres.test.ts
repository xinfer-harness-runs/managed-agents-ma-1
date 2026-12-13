import { describe, it, expect } from "vitest";
import pg from "pg";
import { startServer } from "../../src/server/app.js";
import { QUIET } from "./server.js";
import { migrate, openPool } from "../../src/server/db.js";
import { makeDeck } from "../../src/rules/cards.js";
import { SeatClient, createTable, post } from "./client.js";
import { freshDatabaseUrl } from "./db.js";

describe("Postgres at DATABASE_URL (R14, R33)", () => {
  it("sets up an empty database once, even when several set it up at the same moment", async () => {
    const url = await freshDatabaseUrl();
    const pools = [openPool(url), openPool(url), openPool(url)];
    await Promise.all(pools.map((p) => migrate(p)));
    await migrate(pools[0]);
    const { rows } = await pools[0].query("SELECT count(*)::int AS n, count(DISTINCT id)::int AS d FROM schema_migrations");
    expect(rows[0].n).toBe(rows[0].d);
    expect(rows[0].n).toBeGreaterThan(0);
    await Promise.all(pools.map((p) => p.end()));
  });

  it("keeps each table's game state there, saved with every accepted move", async () => {
    const url = await freshDatabaseUrl();
    const server = await startServer({ fixedLoad: QUIET, port: 0, testMode: true, databaseUrl: url });
    const t = await createTable(server.url, { seats: ["open", "bot", "bot", "bot"], deck: makeDeck(), firstLeader: 0 });
    const me = await SeatClient.connect(server.url, t.seatTokens[0]!);
    await me.nextState();
    await post(server.url, "/test/tables/" + t.tableId + "/start");
    await me.nextState((m) => m.phase === "play");
    me.send({ type: "play", cards: ["2S"] });
    const after = await me.nextState((m) => m.cardsLeft[0] === 26);
    const client = new pg.Client(url);
    await client.connect();
    const { rows } = await client.query("SELECT data FROM tables WHERE id = $1", [t.tableId]);
    await client.end();
    expect(rows[0].data.game.hands[0]).toHaveLength(26);
    expect(rows[0].data.version).toBeGreaterThanOrEqual(after.version);
    me.close();
    await server.close();
  });
});

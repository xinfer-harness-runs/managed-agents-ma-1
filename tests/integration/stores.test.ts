import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { MemoryStore, type TableRecord, type TableStore } from "../../src/server/store.js";
import { PgStore } from "../../src/server/pgstore.js";
import { newMatch } from "../../src/rules/game.js";
import { freshDatabaseUrl } from "./db.js";

function record(id: string, tokens: (string | null)[]): TableRecord {
  return {
    id,
    matchId: "m-" + id,
    seats: tokens.map((token) => ({ kind: token ? "open" : "bot", token, name: null })),
    settings: { clockSeconds: 30, botDelayMs: 800, test: true, aiModel: null },
    game: newMatch(),
    nextDeck: null,
    firstLeader: null,
    deadline: null,
    timeout: null,
    timeoutSeq: 0,
    version: 0,
  };
}

const kinds: [string, () => Promise<TableStore & { close?: () => Promise<void> }>][] = [
  ["memory", async () => new MemoryStore()],
  ["Postgres", async () => PgStore.open(await freshDatabaseUrl())],
];

describe.each(kinds)("the %s store keeps tables (R14)", (_name, make) => {
  let store: TableStore & { close?: () => Promise<void> };
  beforeAll(async () => (store = await make()));
  afterAll(async () => store.close?.());

  it("keeps tables and finds them by id and by seat token", async () => {
    await store.save(record("t1", ["a", null, null, "b"]));
    await store.save(record("t2", ["c", "d", "e", "f"]));
    expect((await store.get("t1"))!.matchId).toBe("m-t1");
    expect(await store.get("nope")).toBeNull();
    expect(await store.findByToken("b")).toEqual({ tableId: "t1", seat: 3 });
    expect(await store.findByToken("e")).toEqual({ tableId: "t2", seat: 2 });
    expect(await store.findByToken("zzz")).toBeNull();
    expect((await store.list()).map((t) => t.id).sort()).toEqual(["t1", "t2"]);
  });

  it("saves changes, and finds seat tokens added later", async () => {
    const t = (await store.get("t1"))!;
    t.game.levels = [9, 9];
    t.seats[1] = { kind: "user", token: "g", name: "Mei", userId: "u1" };
    t.version = 5;
    await store.save(t);
    const again = (await store.get("t1"))!;
    expect(again.game.levels).toEqual([9, 9]);
    expect(again.version).toBe(5);
    expect(await store.findByToken("g")).toEqual({ tableId: "t1", seat: 1 });
  });

  it("lists the live tables: those whose match isn't over", async () => {
    const over = record("t3", ["h", null, null, null]);
    over.game.phase = "matchOver";
    await store.save(over);
    expect((await store.live()).map((t) => t.id).sort()).toEqual(["t1", "t2"]);
  });
});

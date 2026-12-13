import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { MemoryStore, type Store, type TableRecord } from "../../src/server/store.js";
import { PgStore } from "../../src/server/pgstore.js";
import { newMatch } from "../../src/rules/game.js";
import { freshDatabaseUrl } from "./db.js";

function record(id: string, token: string): TableRecord {
  return {
    id,
    matchId: "m-" + id,
    seats: [token, null, null, null].map((t) => ({ kind: t ? "open" : "bot", token: t, name: null })),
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

type AnyStore = Store & { close?: () => Promise<void> };
const LEASE = 400;
const beat = (store: AnyStore, name: string, extra: Partial<{ cpu: number; memory: number; tables: number; stopping: boolean }> = {}) =>
  store.beat({ name, address: "http://" + name + ":3000", cpu: 0.1, memory: 0.2, tables: 0, stopping: false, ...extra });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe.each([
  ["memory", async () => new MemoryStore() as AnyStore],
  ["Postgres", async () => (await PgStore.open(await freshDatabaseUrl())) as AnyStore],
])("the %s store shares tables between copies (R50, R67, R68)", (_name, make) => {
  let store: AnyStore;
  beforeAll(async () => (store = await make()));
  afterAll(async () => store.close?.());

  it("a new table belongs to the copy that made it, at epoch 1, and only that epoch writes it", async () => {
    await beat(store, "a");
    await beat(store, "b");
    expect(await store.insertOwned(record("t1", "k1"), "a")).toBe(1);
    expect(await store.locate("t1", LEASE)).toEqual({ owner: "a", address: "http://a:3000", alive: true, live: true });
    const t = record("t1", "k1");
    t.version = 3;
    expect(await store.saveOwned(t, "a", 1)).toBe(true);
    expect(await store.saveOwned({ ...t, version: 4 }, "b", 1)).toBe(false);
    expect(await store.saveOwned({ ...t, version: 5 }, "a", 2)).toBe(false);
    expect((await store.get("t1"))!.version).toBe(3);
    expect(await store.locate("nope", LEASE)).toBeNull();
  });

  it("a table whose owner is alive can't be taken; once its heartbeat is old, one copy takes it with a new epoch", async () => {
    await beat(store, "a");
    expect(await store.acquire("t1", "b", LEASE)).toEqual({ owner: "a", address: "http://a:3000" });
    await sleep(LEASE + 100);
    await beat(store, "b");
    await beat(store, "c");
    const [x, y] = await Promise.all([store.acquire("t1", "b", LEASE), store.acquire("t1", "c", LEASE)]);
    const won = [x, y].filter((r) => r && "rec" in r);
    expect(won).toHaveLength(1);
    expect((won[0] as { epoch: number }).epoch).toBe(2);
    const owner = (await store.locate("t1", LEASE))!.owner;
    // The copy that lost the table can't write it any more.
    expect(await store.saveOwned(record("t1", "k1"), "a", 1)).toBe(false);
    expect(await store.saveOwned(record("t1", "k1"), owner!, 2)).toBe(true);
    // Its own owner takes it again at once, with a new epoch.
    const again = await store.acquire("t1", owner!, LEASE);
    expect(again && "epoch" in again && again.epoch).toBe(3);
  });

  it("lists the live tables a copy owns, releases them, and the orphans are shared out", async () => {
    await beat(store, "p");
    await beat(store, "q");
    for (const id of ["o1", "o2", "o3", "o4"]) await store.insertOwned(record(id, "tok-" + id), "p");
    const owned = await store.owned("p");
    expect(Object.keys(owned).sort()).toEqual(["o1", "o2", "o3", "o4"]);
    expect(owned.o1).toBe(1);
    await store.release("p");
    expect(await store.owned("p")).toEqual({});
    expect((await store.locate("o1", LEASE))!.owner).toBeNull();
    // q takes a share: the orphans over the live copies, rounded up.
    const firstShare = await store.claimOrphans("q", LEASE, 2);
    expect(firstShare.map((r) => r.epoch)).toEqual([3, 3]);
    const rest = await store.claimOrphans("q", LEASE, 10);
    expect(rest.length).toBeGreaterThanOrEqual(2);
    expect(Object.keys(await store.owned("q"))).toEqual(expect.arrayContaining(["o1", "o2", "o3", "o4"]));
  });

  it("a copy that starts again takes back its own tables with a new epoch", async () => {
    await beat(store, "r");
    await store.insertOwned(record("r1", "tok-r1"), "r");
    const back = await store.claimOwn("r");
    expect(back.map((b) => [b.rec.id, b.epoch])).toEqual([["r1", 2]]);
  });

  it("keeps each copy's heartbeat: its address, load and tables; the copies with an old one are left out", async () => {
    await beat(store, "s", { cpu: 0.9, memory: 0.3, tables: 7 });
    const copies = await store.copies(LEASE);
    expect(copies.find((c) => c.name === "s")).toMatchObject({ address: "http://s:3000", cpu: 0.9, memory: 0.3, tables: 7, stopping: false });
    expect(copies.find((c) => c.name === "a")).toBeUndefined();
    const counts = await store.liveCounts();
    expect(counts.q).toBeGreaterThanOrEqual(4);
  });
});

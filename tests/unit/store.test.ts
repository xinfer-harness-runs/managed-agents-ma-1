import { describe, it, expect } from "vitest";
import { MemoryStore } from "../../src/server/store.js";
import { newMatch } from "../../src/rules/game.js";
import type { TableRecord } from "../../src/server/store.js";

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

describe("the in-memory store (R14)", () => {
  it("keeps tables and finds them by id and by seat token", async () => {
    const store = new MemoryStore();
    await store.save(record("t1", ["a", null, null, "b"]));
    await store.save(record("t2", ["c", "d", "e", "f"]));
    expect((await store.get("t1"))!.matchId).toBe("m-t1");
    expect(await store.get("nope")).toBeNull();
    expect(await store.findByToken("b")).toEqual({ tableId: "t1", seat: 3 });
    expect(await store.findByToken("e")).toEqual({ tableId: "t2", seat: 2 });
    expect(await store.findByToken("zzz")).toBeNull();
    expect((await store.list()).map((t) => t.id).sort()).toEqual(["t1", "t2"]);
  });

  it("returns copies, so changes go through save", async () => {
    const store = new MemoryStore();
    await store.save(record("t1", ["a", null, null, null]));
    const t = (await store.get("t1"))!;
    t.game.levels = [9, 9];
    expect((await store.get("t1"))!.game.levels).toEqual([2, 2]);
    await store.save(t);
    expect((await store.get("t1"))!.game.levels).toEqual([9, 9]);
  });
});

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { MemoryStore, type Store, type TableRecord } from "../../src/server/store.js";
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

type AnyStore = Store & { close?: () => Promise<void> };

const kinds: [string, () => Promise<AnyStore>][] = [
  ["memory", async () => new MemoryStore()],
  ["Postgres", async () => PgStore.open(await freshDatabaseUrl())],
];

describe.each(kinds)("the %s store keeps tables (R14)", (_name, make) => {
  let store: AnyStore;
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

describe.each(kinds)("the %s store keeps accounts (R30, R33)", (_name, make) => {
  let store: AnyStore;
  beforeAll(async () => (store = await make()));
  afterAll(async () => store.close?.());

  const user = (email: string, confirmed = true) => ({ email, passwordHash: "h1", displayName: "Mei", confirmed });

  it("creates accounts at 1500, found by email and by id", async () => {
    const u = (await store.createUser(user("a@x.org")))!;
    expect(u).toMatchObject({ email: "a@x.org", displayName: "Mei", rating: 1500, confirmed: true });
    expect((await store.userByEmail("a@x.org"))!.id).toBe(u.id);
    expect((await store.userById(u.id))!.email).toBe("a@x.org");
    expect(await store.userByEmail("b@x.org")).toBeNull();
    expect(await store.userById("nobody")).toBeNull();
    expect(await store.createUser(user("a@x.org"))).toBeNull();
  });

  it("starts an unconfirmed account again with a new sign-up, and confirms it", async () => {
    const first = (await store.createUser(user("c@x.org", false)))!;
    const again = (await store.createUser({ ...user("c@x.org", false), passwordHash: "h2", displayName: "Lan" }))!;
    expect(again.id).toBe(first.id);
    expect(again).toMatchObject({ passwordHash: "h2", displayName: "Lan", confirmed: false });
    await store.confirmUser(first.id);
    expect((await store.userById(first.id))!.confirmed).toBe(true);
    expect(await store.createUser(user("c@x.org"))).toBeNull();
  });

  it("keeps sign-ins until the password changes", async () => {
    const u = (await store.createUser(user("d@x.org")))!;
    await store.addSession("s1", u.id);
    await store.addSession("s2", u.id);
    expect(await store.sessionUser("s1")).toBe(u.id);
    expect(await store.sessionUser("nope")).toBeNull();
    await store.setPassword(u.id, "h9");
    expect(await store.sessionUser("s1")).toBeNull();
    expect(await store.sessionUser("s2")).toBeNull();
    expect((await store.userById(u.id))!.passwordHash).toBe("h9");
  });
});

describe.each(kinds)("the %s store keeps email codes (R37)", (_name, make) => {
  let store: AnyStore;
  beforeAll(async () => (store = await make()));
  afterAll(async () => store.close?.());

  it("uses a code once, before it expires", async () => {
    await store.putCode("a@x.org", "signup", "c1", 1000);
    expect(await store.useCode("a@x.org", "reset", "c1", 500)).toBe(false);
    expect(await store.useCode("b@x.org", "signup", "c1", 500)).toBe(false);
    expect(await store.useCode("a@x.org", "signup", "c1", 500)).toBe(true);
    expect(await store.useCode("a@x.org", "signup", "c1", 500)).toBe(false);
    await store.putCode("a@x.org", "signup", "c2", 1000);
    expect(await store.useCode("a@x.org", "signup", "c2", 1000)).toBe(false);
  });

  it("ends a code after five wrong tries; a new code starts the count again", async () => {
    await store.putCode("c@x.org", "reset", "good", 10_000);
    for (let i = 0; i < 5; i++) expect(await store.useCode("c@x.org", "reset", "bad", 0)).toBe(false);
    expect(await store.useCode("c@x.org", "reset", "good", 0)).toBe(false);
    await store.putCode("c@x.org", "reset", "good2", 10_000);
    for (let i = 0; i < 4; i++) await store.useCode("c@x.org", "reset", "bad", 0);
    expect(await store.useCode("c@x.org", "reset", "good2", 0)).toBe(true);
  });
});

describe.each(kinds)("the %s store keeps invitations (R39, R44)", (_name, make) => {
  let store: AnyStore;
  beforeAll(async () => (store = await make()));
  afterAll(async () => store.close?.());

  it("lists the invitations to tables whose match hasn't started, newest first", async () => {
    const creator = (await store.createUser({ email: "boss@x.org", passwordHash: "h", displayName: "Boss", confirmed: true }))!;
    const lobby = (id: string, started: boolean) => ({
      ...record(id, ["k" + id, null, null, null]),
      lobby: { private: true, creatorId: creator.id, started, invited: ["g"] },
    });
    await store.save(lobby("L1", false));
    await store.save(lobby("L2", false));
    await store.save(lobby("L3", true));
    await store.addInvitation("L1", "g", creator.id, 1000);
    await store.addInvitation("L2", "g", creator.id, 2000);
    await store.addInvitation("L3", "g", creator.id, 3000);
    expect(await store.invitationsFor("g")).toEqual([
      { tableId: "L2", creatorId: creator.id, creatorName: "Boss" },
      { tableId: "L1", creatorId: creator.id, creatorName: "Boss" },
    ]);
    await store.addInvitation("L1", "g", creator.id, 4000);
    expect((await store.invitationsFor("g")).map((i) => i.tableId)).toEqual(["L1", "L2"]);
    expect(await store.invitationsFor("nobody")).toEqual([]);
  });

  it("counts at most 16 invitation emails in 60 minutes for each account", async () => {
    for (let i = 0; i < 16; i++) expect(await store.takeInviteEmail("u1", 1_000_000 + i)).toBe(true);
    expect(await store.takeInviteEmail("u1", 1_000_100)).toBe(false);
    expect(await store.takeInviteEmail("u2", 1_000_100)).toBe(true);
    expect(await store.takeInviteEmail("u1", 1_000_000 + 60 * 60 * 1000 + 1)).toBe(true);
  });
});

describe.each(kinds)("the %s store keeps matches and ratings (R33 to R35, R47)", (_name, make) => {
  let store: AnyStore;
  beforeAll(async () => (store = await make()));
  afterAll(async () => store.close?.());

  async function people(n: number) {
    return Promise.all(
      Array.from({ length: n }, async (_, i) =>
        (await store.createUser({ email: "m" + i + Math.random() + "@x.org", passwordHash: "h", displayName: "P", confirmed: true }))!,
      ),
    );
  }

  it("finishes a rated match once when its table's match is over, changing each rating once", async () => {
    const users = await people(4);
    const table = record("R1", ["r1", "r2", "r3", "r4"]);
    const seats = users.map((u) => ({ kind: "user" as const, userId: u.id }));
    await store.createMatch({ matchId: table.matchId, tableId: table.id, rated: true, seats });
    await store.createMatch({ matchId: table.matchId, tableId: table.id, rated: false, seats });
    await store.save(table);
    expect((await store.getMatch(table.matchId))!.status).toBe("playing");
    table.game.phase = "matchOver";
    table.game.winner = 1;
    await store.save(table);
    await store.save(table);
    const m = (await store.getMatch(table.matchId))!;
    expect(m).toMatchObject({ status: "finished", winner: 1, rated: true });
    expect(m.ratingChanges.map((c) => c.after)).toEqual([1484, 1516, 1484, 1516]);
    expect(await Promise.all(users.map(async (u) => (await store.userById(u.id))!.rating))).toEqual([1484, 1516, 1484, 1516]);
    expect((await store.live()).map((x) => x.id)).not.toContain("R1");
  });

  it("finishes an unrated match without changing ratings", async () => {
    const [u] = await people(1);
    const table = record("R2", ["s1", null, null, null]);
    await store.createMatch({
      matchId: table.matchId,
      tableId: table.id,
      rated: false,
      seats: [{ kind: "user", userId: u.id }, { kind: "bot", userId: null }, { kind: "bot", userId: null }, { kind: "model", userId: null }],
    });
    table.game.phase = "matchOver";
    table.game.winner = 0;
    await store.save(table);
    expect((await store.getMatch(table.matchId))!).toMatchObject({ status: "finished", winner: 0, ratingChanges: [] });
    expect((await store.userById(u.id))!.rating).toBe(1500);
    expect(await store.getMatch("nope")).toBeNull();
  });
});

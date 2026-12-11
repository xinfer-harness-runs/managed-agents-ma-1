import { describe, it, expect, afterAll, beforeAll } from "vitest";
import { start } from "./server.js";
import type { RunningServer } from "../../src/server/app.js";
import { makeDeck } from "../../src/rules/cards.js";

describe("the test setup interface (section 4.3)", () => {
  let server: RunningServer;
  beforeAll(async () => (server = await start()));
  afterAll(() => server.close());

  const post = (path: string, body: unknown) =>
    fetch(server.url + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

  it("creates a table with seat tokens for open seats and null for bots", async () => {
    const res = await post("/test/tables", { seats: ["open", "bot", "bot", "open"] });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.tableId).toEqual(expect.any(String));
    expect(body.matchId).toEqual(expect.any(String));
    expect(body.seatTokens).toHaveLength(4);
    expect(body.seatTokens[0]).toEqual(expect.any(String));
    expect(body.seatTokens[1]).toBeNull();
    expect(body.seatTokens[2]).toBeNull();
    expect(body.seatTokens[3]).toEqual(expect.any(String));
    expect(body.seatTokens[0]).not.toBe(body.seatTokens[3]);
  });

  it("gives each table its own id and match", async () => {
    const a = await (await post("/test/tables", { seats: ["open", "open", "open", "open"] })).json();
    const b = await (await post("/test/tables", { seats: ["open", "open", "open", "open"] })).json();
    expect(a.tableId).not.toBe(b.tableId);
    expect(a.matchId).not.toBe(b.matchId);
  });

  it("refuses a body without four valid seats, or with a bad deck or levels", async () => {
    expect((await post("/test/tables", {})).status).toBe(400);
    expect((await post("/test/tables", { seats: ["open", "bot"] })).status).toBe(400);
    expect((await post("/test/tables", { seats: ["open", "bot", "bot", "nobody"] })).status).toBe(400);
    expect((await post("/test/tables", { seats: ["open", "bot", "bot", "bot"], deck: ["3S"] })).status).toBe(400);
    expect((await post("/test/tables", { seats: ["open", "bot", "bot", "bot"], levels: ["1", "2"] })).status).toBe(400);
    expect((await post("/test/tables", { seats: ["open", "bot", "bot", "bot"], firstLeader: 7 })).status).toBe(400);
    const bad = await fetch(server.url + "/test/tables", { method: "POST", body: "not json" });
    expect(bad.status).toBe(400);
  });

  it("accepts every setting", async () => {
    const res = await post("/test/tables", {
      seats: ["open", "bot", "model", { userId: "u1" }],
      levels: ["A", "2"],
      levelTeam: 1,
      deck: makeDeck(),
      firstLeader: 2,
      clockSeconds: 5,
      botDelayMs: 10,
      aiModel: "fake",
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.seatTokens[2]).toBeNull();
    expect(body.seatTokens[3]).toEqual(expect.any(String));
  });

  it("sets the next deck and starts a hand; unknown tables answer 404", async () => {
    const { tableId } = await (await post("/test/tables", { seats: ["open", "open", "open", "open"] })).json();
    expect((await post("/test/tables/" + tableId + "/deck", { deck: makeDeck() })).status).toBe(200);
    expect((await post("/test/tables/" + tableId + "/deck", { deck: ["3S"] })).status).toBe(400);
    expect((await post("/test/tables/" + tableId + "/start", {})).status).toBe(200);
    expect((await post("/test/tables/" + tableId + "/start", {})).status).toBe(409);
    expect((await post("/test/tables/nope/start", {})).status).toBe(404);
    expect((await post("/test/tables/nope/deck", { deck: makeDeck() })).status).toBe(404);
  });
});

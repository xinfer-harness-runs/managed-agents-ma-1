import { describe, it, expect, afterAll, beforeAll } from "vitest";
import { start } from "./server.js";
import { SeatClient, post } from "./client.js";
import type { RunningServer } from "../../src/server/app.js";
import { TableService } from "../../src/server/tables.js";
import { MemoryStore } from "../../src/server/store.js";

describe("a table with three bots (R20)", () => {
  let server: RunningServer;
  beforeAll(async () => (server = await start({ testMode: false })));
  afterAll(() => server.close());

  it("starts with the person in seat 0, bots in seats 1 to 3, and deals at once", async () => {
    const res = await post(server.url, "/api/bot-tables", { displayName: "Mei" });
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body).toMatchObject({ tableId: expect.any(String), matchId: expect.any(String), seat: 0, seatToken: expect.any(String) });
    const me = await SeatClient.connect(server.url, body.seatToken);
    const m = await me.nextState();
    expect(m.seat).toBe(0);
    expect(m.hand).toHaveLength(27);
    expect(m.names[0]).toBe("Mei");
    expect(m.kinds).toEqual(["open", "bot", "bot", "bot"]);
    expect(m.clockSeconds).toBe(30);
    me.close();
  });

  it("keeps the display name short and gives a default", async () => {
    const res = await post(server.url, "/api/bot-tables", { displayName: "x".repeat(200) });
    const body = await res.json();
    const me = await SeatClient.connect(server.url, body.seatToken);
    expect((await me.nextState()).names[0]).toHaveLength(24);
    me.close();
    const plain = await (await post(server.url, "/api/bot-tables", {})).json();
    const c = await SeatClient.connect(server.url, plain.seatToken);
    expect((await c.nextState()).names[0]).toBe("You");
    c.close();
  });
});

describe("the next deal (R15)", () => {
  it("comes 5 seconds after a hand ends, on a table that isn't a test table", async () => {
    const tables = new TableService(new MemoryStore());
    const { tableId } = await tables.create({ seats: [{ kind: "bot" }, { kind: "bot" }, { kind: "bot" }, { kind: "bot" }], botDelayMs: 0 });
    let ended = 0;
    let state = await tables.peek(tableId);
    expect(state!.handNumber).toBe(1);
    for (let i = 0; i < 400; i++) {
      await new Promise((r) => setTimeout(r, 25));
      state = await tables.peek(tableId);
      if (!ended && state!.phase === "handOver") ended = Date.now();
      if (state!.handNumber === 2) break;
    }
    expect(state!.handNumber).toBe(2);
    expect(Date.now() - ended).toBeGreaterThan(4800);
    tables.close();
  }, 15000);
});

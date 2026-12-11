import { describe, it, expect, afterAll, beforeAll } from "vitest";
import { start } from "./server.js";
import { SeatClient, createTable, post } from "./client.js";
import type { RunningServer } from "../../src/server/app.js";

describe("built-in bots (R12)", () => {
  let server: RunningServer;
  beforeAll(async () => (server = await start()));
  afterAll(() => server.close());

  it("three bots play a whole hand with a seat that always passes or leads its lowest card", async () => {
    const t = await createTable(server.url, { seats: ["open", "bot", "bot", "bot"], botDelayMs: 0, firstLeader: 1 });
    const me = await SeatClient.connect(server.url, t.seatTokens[0]!);
    await me.nextState();
    await post(server.url, "/test/tables/" + t.tableId + "/start");
    for (;;) {
      const s = await me.nextState(() => true, 10000);
      if (s.phase === "handOver" || s.phase === "matchOver") {
        expect(s.finished).toHaveLength(4);
        expect(new Set(s.finished).size).toBe(4);
        break;
      }
      if (s.turn === 0 && s.version === me.latestState().version) {
        if (s.trick.top) me.send({ type: "pass" });
        else me.send({ type: "play", cards: [s.hand[0]] });
      }
    }
    me.close();
  });

  it("four bots play hands and the tribute by themselves; model seats play like bots", async () => {
    const t = await createTable(server.url, { seats: ["bot", "model", "bot", "bot"], botDelayMs: 0 });
    // Nobody is connected: watch the table through the test interface.
    await post(server.url, "/test/tables/" + t.tableId + "/start");
    const watcherTable = t.tableId;
    let phase = "";
    for (let i = 0; i < 200 && phase !== "handOver"; i++) {
      await new Promise((r) => setTimeout(r, 25));
      const res = await fetch(server.url + "/test/tables/" + watcherTable + "/state");
      phase = (await res.json()).phase;
    }
    expect(phase).toBe("handOver");
    await post(server.url, "/test/tables/" + t.tableId + "/start");
    let state: { phase: string; handNumber: number; tribute: unknown } = { phase: "", handNumber: 0, tribute: null };
    for (let i = 0; i < 200; i++) {
      await new Promise((r) => setTimeout(r, 25));
      state = await (await fetch(server.url + "/test/tables/" + watcherTable + "/state")).json();
      if (state.phase === "handOver" || state.phase === "matchOver") break;
    }
    expect(state.handNumber).toBe(2);
    expect(["handOver", "matchOver"]).toContain(state.phase);
  });

});

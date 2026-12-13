import { describe, it, expect, afterAll, beforeAll } from "vitest";
import { start } from "./server.js";
import { SeatClient, createTable, post } from "./client.js";
import type { RunningServer } from "../../src/server/app.js";

describe("many tables at once (R10)", () => {
  let server: RunningServer;
  beforeAll(async () => (server = await start()));
  afterAll(() => server.close());

  it("plays a dozen bot tables at the same time, each with its own state", async () => {
    const tables = await Promise.all(
      Array.from({ length: 12 }, () => createTable(server.url, { seats: ["bot", "bot", "bot", "bot"], botDelayMs: 0 })),
    );
    await Promise.all(tables.map((t) => post(server.url, "/test/tables/" + t.tableId + "/start")));
    const ends = await Promise.all(
      tables.map(async (t) => {
        for (let i = 0; i < 400; i++) {
          const s = await (await fetch(server.url + "/test/tables/" + t.tableId + "/state")).json();
          if (s.phase === "handOver" || s.phase === "matchOver") return s;
          await new Promise((r) => setTimeout(r, 25));
        }
        throw new Error("table " + t.tableId + " did not finish its hand");
      }),
    );
    for (const s of ends) expect(s.finished).toHaveLength(4);
    expect(new Set(ends.map((s) => s.tableId)).size).toBe(12);
  }, 30000);

  it("runs the turn clock of several tables at once through the seat protocol", async () => {
    const made = await Promise.all(
      [0.3, 0.5, 0.7].map((clockSeconds, i) =>
        createTable(server.url, { seats: ["open", "open", "open", "open"], clockSeconds, firstLeader: i }),
      ),
    );
    // One connection per seat token: a newer one would close the older (R70).
    const watchers = await Promise.all(made.map((t, i) => SeatClient.connect(server.url, t.seatTokens[(i + 2) % 4]!)));
    const followers = await Promise.all(made.map((t, i) => SeatClient.connect(server.url, t.seatTokens[i]!)));
    await Promise.all([...watchers, ...followers].map((w) => w.nextState()));
    await Promise.all(made.map((t) => post(server.url, "/test/tables/" + t.tableId + "/start")));
    const waits = await Promise.all(watchers.map((w) => w.nextState((m) => m.timeout !== null)));
    waits.forEach((m, i) => {
      expect(m.timeout).toEqual({ seat: i, action: "wait" });
      expect(m.tableId).toBe(made[i].tableId);
    });
    // Each leader plays; on each table the next seat's clock then passes for it.
    for (let i = 0; i < 3; i++) {
      const leader = followers[i];
      const st = await leader.nextState((m) => m.timeout !== null);
      leader.send({ type: "play", cards: [st.hand[0]] });
    }
    const passes = await Promise.all(watchers.map((w) => w.nextState((m) => m.timeout?.action === "pass")));
    passes.forEach((m, i) => expect(m.timeout).toEqual({ seat: (i + 1) % 4, action: "pass" }));
    [...watchers, ...followers].forEach((w) => w.close());
  });
});

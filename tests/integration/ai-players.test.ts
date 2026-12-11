import { describe, it, expect, afterAll, beforeAll } from "vitest";
import { start } from "./server.js";
import { SeatClient, createTable, post } from "./client.js";
import type { RunningServer } from "../../src/server/app.js";
import { TableService } from "../../src/server/tables.js";
import { MemoryStore } from "../../src/server/store.js";
import { makeModel, type ModelPlayer } from "../../src/server/ai.js";
import { api, signUp } from "./accounts.js";

/** Plays a hand with one open seat that leads its first card and otherwise passes, and returns every state it saw. */
async function playWithAis(server: RunningServer, aiModel: string) {
  const t = await createTable(server.url, { seats: ["open", "model", "model", "model"], botDelayMs: 0, firstLeader: 1, aiModel });
  const me = await SeatClient.connect(server.url, t.seatTokens[0]!);
  await me.nextState();
  await post(server.url, "/test/tables/" + t.tableId + "/start");
  for (;;) {
    const s = await me.nextState(() => true, 10000);
    if (s.phase === "handOver" || s.phase === "matchOver") break;
    if (s.turn === 0 && s.version === me.latestState().version) {
      if (s.trick.top) me.send({ type: "pass" });
      else me.send({ type: "play", cards: [s.hand[0]] });
    }
  }
  me.close();
  return me.messages;
}

/** True when every play of the AI seats was a single card. */
function onlySingles(msgs: { type: string; lastPlays: (null | "pass" | { cards: string[] })[] }[]) {
  return msgs
    .filter((m) => m.type === "state")
    .every((s) => [1, 2, 3].every((seat) => {
      const p = s.lastPlays[seat];
      return !p || p === "pass" || p.cards.length === 1;
    }));
}

describe("AI players with the fake models (R40 to R42)", () => {
  let server: RunningServer;
  beforeAll(async () => (server = await start()));
  afterAll(() => server.close());

  it("fake AI players play a whole hand through the seat protocol", async () => {
    const msgs = await playWithAis(server, "fake");
    const last = msgs.filter((m) => m.type === "state").at(-1);
    expect(last.finished).toHaveLength(4);
    // Some AI player made a play of more than one card: they play Hint's plays, not only singles.
    const plays = msgs.filter((m) => m.type === "state").flatMap((m) => m.lastPlays.slice(1)).filter((p) => p && p !== "pass");
    expect(plays.length).toBeGreaterThan(0);
    // An AI player never makes the table wait.
    expect(msgs.some((m) => m.type === "state" && m.timeout && m.timeout.seat !== 0)).toBe(false);
  });

  it("fake-illegal AI players get the clock's action at once: followers pass, leaders play their lowest single", async () => {
    const msgs = await playWithAis(server, "fake-illegal");
    const states = msgs.filter((m) => m.type === "state");
    expect(states.at(-1).finished).toHaveLength(4);
    expect(onlySingles(msgs)).toBe(true);
    // The other seats hear nothing of the refused answers.
    expect(msgs.some((m) => m.type === "error")).toBe(false);
  });

  it("uses AI_MODEL when the table names no model", async () => {
    const own = await start({ aiModel: "fake-illegal" });
    const msgs = await playWithAis(own, undefined as unknown as string);
    expect(msgs.filter((m) => m.type === "state").at(-1).finished).toHaveLength(4);
    expect(onlySingles(msgs)).toBe(true);
    await own.close();
  });
});

describe("an outside program (R43)", () => {
  it("signs in, takes a seat with its account's seat token and plays through the seat protocol", async () => {
    const server = await start({ testMode: false });
    const { token } = await signUp(server.url, { displayName: "Program" });
    const table = await (await api(server.url, "POST", "/api/bot-tables", token, {})).json();
    const program = await SeatClient.connect(server.url, table.seatToken);
    let moves = 0;
    while (moves < 2) {
      const s = await program.nextState(() => true, 10000);
      if (s.pending.includes(0) && s.version === program.latestState().version) {
        program.send(await makeModel("fake").decide(s, new AbortController().signal));
        // The server accepts it: the next state no longer waits on this seat for the same turn.
        await program.nextState((m) => m.version > s.version);
        moves++;
      }
    }
    expect(program.messages.some((m) => m.type === "error")).toBe(false);
    program.close();
    await server.close();
  }, 30000);
});

describe("an AI player whose answer comes later than the turn clock (R42)", () => {
  it("gets the clock's action, and a leader plays its lowest single, so the table never waits", async () => {
    const asked: string[] = [];
    const silent: ModelPlayer = {
      decide: (view, signal) =>
        new Promise((_resolve, reject) => {
          asked.push(view.phase);
          signal.addEventListener("abort", () => reject(new Error("aborted")));
        }),
    };
    const tables = new TableService(new MemoryStore(), { models: () => silent });
    const { tableId } = await tables.create({
      seats: [{ kind: "model" }, { kind: "model" }, { kind: "model" }, { kind: "model" }],
      clockSeconds: 0.3,
      botDelayMs: 0,
      firstLeader: 0,
      test: true,
    });
    await tables.start(tableId);
    let state = await tables.peek(tableId);
    for (let i = 0; i < 200 && state!.plays < 3; i++) {
      await new Promise((r) => setTimeout(r, 20));
      state = await tables.peek(tableId);
    }
    expect(state!.plays).toBeGreaterThanOrEqual(3);
    expect(asked.length).toBeGreaterThan(3);
    expect(state!.timeout?.action).not.toBe("wait");
    tables.close();
  });
});

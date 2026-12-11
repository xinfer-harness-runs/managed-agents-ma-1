import { describe, it, expect, afterAll, beforeAll } from "vitest";
import { startServer, type RunningServer } from "../../src/server/app.js";
import { start } from "./server.js";
import { SeatClient, createTable } from "./client.js";
import { api, signUp } from "./accounts.js";
import { freshDatabaseUrl } from "./db.js";

describe("room voice is a setting of a private table (R54, R59)", () => {
  let server: RunningServer;
  beforeAll(async () => (server = await start()));
  afterAll(() => server.close());

  const call = (method: string, path: string, token?: string, body?: unknown) => api(server.url, method, path, token, body);

  it("is on unless the creator turns it off, and the answer doesn't change", async () => {
    const mei = await signUp(server.url, { displayName: "Mei" });
    const on = await call("POST", "/api/tables", mei.token, { private: true });
    expect(on.status).toBe(201);
    const onBody = await on.json();
    expect(Object.keys(onBody).sort()).toEqual(["seat", "seatToken", "tableId"]);
    const off = await call("POST", "/api/tables", mei.token, { private: true, roomVoice: false });
    expect(off.status).toBe(201);
    const offBody = await off.json();
    expect(Object.keys(offBody).sort()).toEqual(["seat", "seatToken", "tableId"]);
    const explicit = await (await call("POST", "/api/tables", mei.token, { private: true, roomVoice: true })).json();

    const view = async (id: string) => (await call("GET", "/api/tables/" + id, mei.token)).json();
    expect((await view(onBody.tableId)).roomVoice).toBe(true);
    expect((await view(offBody.tableId)).roomVoice).toBe(false);
    expect((await view(explicit.tableId)).roomVoice).toBe(true);
  });

  it("refuses a roomVoice that isn't true or false", async () => {
    const mei = await signUp(server.url, { displayName: "Mei" });
    expect((await call("POST", "/api/tables", mei.token, { private: true, roomVoice: "no" })).status).toBe(400);
  });

  it("the state message says whether the table has room voice; tables with three bots and test tables have none", async () => {
    const mei = await signUp(server.url, { displayName: "Mei" });
    const on = await (await call("POST", "/api/tables", mei.token, { private: true })).json();
    const off = await (await call("POST", "/api/tables", mei.token, { private: true, roomVoice: false })).json();
    const bots = await (await call("POST", "/api/bot-tables", mei.token, {})).json();
    const test = await createTable(server.url, { seats: ["open", "bot", "bot", "bot"] });
    const roomVoiceOf = async (token: string) => {
      const c = await SeatClient.connect(server.url, token);
      const s = await c.nextState();
      c.close();
      return s.roomVoice;
    };
    expect(await roomVoiceOf(on.seatToken)).toBe(true);
    expect(await roomVoiceOf(off.seatToken)).toBe(false);
    expect(await roomVoiceOf(bots.seatToken)).toBe(false);
    expect(await roomVoiceOf(test.seatTokens[0]!)).toBe(false);
  });

  it("keeps the setting through a restart (R46)", async () => {
    const url = await freshDatabaseUrl();
    let s = await startServer({ port: 0, testMode: false, databaseUrl: url });
    const mei = await signUp(s.url, { displayName: "Mei" });
    const t = await (await api(s.url, "POST", "/api/tables", mei.token, { private: true })).json();
    const t2 = await (await api(s.url, "POST", "/api/tables", mei.token, { private: true, roomVoice: false })).json();
    await s.close();
    s = await startServer({ port: 0, testMode: false, databaseUrl: url });
    try {
      expect((await (await api(s.url, "GET", "/api/tables/" + t.tableId, mei.token)).json()).roomVoice).toBe(true);
      expect((await (await api(s.url, "GET", "/api/tables/" + t2.tableId, mei.token)).json()).roomVoice).toBe(false);
    } finally {
      await s.close();
    }
  });
});

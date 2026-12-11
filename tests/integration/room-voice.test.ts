import { describe, it, expect, afterAll, beforeAll } from "vitest";
import { startServer, type RunningServer } from "../../src/server/app.js";
import { start, QUIET } from "./server.js";
import WebSocket from "ws";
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
    let s = await startServer({ fixedLoad: QUIET, port: 0, testMode: false, databaseUrl: url });
    const mei = await signUp(s.url, { displayName: "Mei" });
    const t = await (await api(s.url, "POST", "/api/tables", mei.token, { private: true })).json();
    const t2 = await (await api(s.url, "POST", "/api/tables", mei.token, { private: true, roomVoice: false })).json();
    await s.close();
    s = await startServer({ fixedLoad: QUIET, port: 0, testMode: false, databaseUrl: url });
    try {
      expect((await (await api(s.url, "GET", "/api/tables/" + t.tableId, mei.token)).json()).roomVoice).toBe(true);
      expect((await (await api(s.url, "GET", "/api/tables/" + t2.tableId, mei.token)).json()).roomVoice).toBe(false);
    } finally {
      await s.close();
    }
  });
});

/** A page's voice connection: keeps the binary messages it gets. */
class VoiceClient {
  got: Buffer[] = [];
  closed: number | null = null;
  constructor(public ws: WebSocket) {
    ws.on("message", (data, isBinary) => {
      if (isBinary) this.got.push(data as Buffer);
    });
    ws.on("close", (code) => (this.closed = code));
  }
  static connect(baseUrl: string, token: string): Promise<VoiceClient> {
    const ws = new WebSocket(baseUrl.replace("http", "ws") + "/voice?token=" + encodeURIComponent(token));
    const c = new VoiceClient(ws);
    // The server says when the page has joined the room's voice; refused ones are closed instead.
    return new Promise((resolve, reject) => {
      ws.on("message", (data, isBinary) => {
        if (!isBinary && JSON.parse(String(data)).type === "voice") resolve(c);
      });
      ws.once("close", () => resolve(c));
      ws.once("error", reject);
    });
  }
  async closedWith(timeoutMs = 3000) {
    const deadline = Date.now() + timeoutMs;
    while (this.closed === null && Date.now() < deadline) await sleep(10);
    return this.closed;
  }
  async waitFor(n: number, timeoutMs = 3000) {
    const deadline = Date.now() + timeoutMs;
    while (this.got.length < n && Date.now() < deadline) await sleep(10);
    return this.got;
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("room voice travels through the server, on its one port (R56, R61, R62)", () => {
  let server: RunningServer;
  beforeAll(async () => (server = await start()));
  afterAll(() => server.close());
  const call = (method: string, path: string, token?: string, body?: unknown) => api(server.url, method, path, token, body);

  async function tableOfTwo(body: object = { private: true }) {
    const mei = await signUp(server.url, { displayName: "Mei" });
    const lan = await signUp(server.url, { displayName: "Lan" });
    const t = await (await call("POST", "/api/tables", mei.token, body)).json();
    await call("POST", "/api/tables/" + t.tableId + "/invite", mei.token, { email: lan.email });
    const joined = await (await call("POST", "/api/tables/" + t.tableId + "/join", lan.token)).json();
    return { mei, lan, tableId: t.tableId as string, meiToken: t.seatToken as string, lanToken: joined.seatToken as string };
  }

  it("each seated person hears the others, never themselves, before and after the match starts", async () => {
    const t = await tableOfTwo();
    const a = await VoiceClient.connect(server.url, t.meiToken);
    const b = await VoiceClient.connect(server.url, t.lanToken);
    a.ws.send(Buffer.from([1, 2, 3]));
    expect((await b.waitFor(1)).map((x) => [...x])).toEqual([[0, 1, 2, 3]]);
    b.ws.send(Buffer.from([9, 8]));
    expect((await a.waitFor(1)).map((x) => [...x])).toEqual([[1, 9, 8]]);
    await sleep(200);
    expect(a.got).toHaveLength(1);
    expect(b.got).toHaveLength(1);

    // Text on the voice connection is ignored.
    a.ws.send("hello");
    // The match starts with two bots; the voice goes on, and the seat protocol works as before.
    await call("POST", "/api/tables/" + t.tableId + "/seats/2/ai", t.mei.token, { kind: "bot" });
    await call("POST", "/api/tables/" + t.tableId + "/seats/3/ai", t.mei.token, { kind: "model" });
    expect((await call("POST", "/api/tables/" + t.tableId + "/start", t.mei.token)).status).toBe(200);
    const seat = await SeatClient.connect(server.url, t.meiToken);
    const state = await seat.nextState((m) => m.phase === "play");
    expect(state.hand).toHaveLength(27);
    a.ws.send(Buffer.from([4, 5]));
    expect((await b.waitFor(2)).map((x) => [...x])).toEqual([[0, 1, 2, 3], [0, 4, 5]]);
    seat.close();
    a.ws.close();
    b.ws.close();
  });

  it("a person who leaves the table's pages is no longer heard and hears nothing", async () => {
    const t = await tableOfTwo();
    const a = await VoiceClient.connect(server.url, t.meiToken);
    const b = await VoiceClient.connect(server.url, t.lanToken);
    b.ws.close();
    await b.closedWith();
    a.ws.send(Buffer.from([1]));
    await sleep(200);
    expect(b.got).toHaveLength(0);
    const b2 = await VoiceClient.connect(server.url, t.lanToken);
    a.ws.send(Buffer.from([2]));
    expect((await b2.waitFor(1)).map((x) => [...x])).toEqual([[0, 2]]);
    a.ws.close();
    b2.ws.close();
  });

  it("refuses tables without room voice, tables with three bots, test tables and unknown tokens", async () => {
    const t = await tableOfTwo({ private: true, roomVoice: false });
    expect(await (await VoiceClient.connect(server.url, t.meiToken)).closedWith()).toBe(4003);
    const bots = await (await call("POST", "/api/bot-tables", t.mei.token, {})).json();
    expect(await (await VoiceClient.connect(server.url, bots.seatToken)).closedWith()).toBe(4003);
    const test = await createTable(server.url, { seats: ["open", "open", "bot", "bot"] });
    expect(await (await VoiceClient.connect(server.url, test.seatTokens[0]!)).closedWith()).toBe(4003);
    expect(await (await VoiceClient.connect(server.url, "nope")).closedWith()).toBe(4004);
  });

  it("drops a packet larger than an Opus packet, and anything over 32 kbit/s from one page (R62)", async () => {
    const t = await tableOfTwo();
    const a = await VoiceClient.connect(server.url, t.meiToken);
    const b = await VoiceClient.connect(server.url, t.lanToken);
    a.ws.send(Buffer.alloc(2000, 7));
    // 20 packets of 300 bytes at once: 6000 bytes, more than one second's 4000.
    for (let i = 0; i < 20; i++) a.ws.send(Buffer.alloc(300, i));
    await sleep(300);
    expect(b.got.length).toBeGreaterThan(0);
    expect(b.got.every((x) => x.length === 301)).toBe(true);
    expect(b.got.length).toBeLessThanOrEqual(14);
    a.ws.close();
    b.ws.close();
  });
});

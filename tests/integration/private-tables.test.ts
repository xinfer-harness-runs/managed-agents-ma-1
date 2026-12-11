import { describe, it, expect, afterAll, beforeAll } from "vitest";
import { startServer, type RunningServer } from "../../src/server/app.js";
import { start, QUIET } from "./server.js";
import { SeatClient, post } from "./client.js";
import { api, newEmail, signUp, signIn } from "./accounts.js";
import { freshDatabaseUrl } from "./db.js";
import { fakeSiteverify } from "./fakes.js";

describe("private tables, invitations and joining (R31, R32, R44)", () => {
  let server: RunningServer;
  beforeAll(async () => (server = await start({ testMode: false })));
  afterAll(() => server.close());

  const call = (method: string, path: string, token?: string, body?: unknown) => api(server.url, method, path, token, body);

  async function privateTable(token: string) {
    const res = await call("POST", "/api/tables", token, { private: true });
    expect(res.status).toBe(201);
    return (await res.json()) as { tableId: string; seat: number; seatToken: string };
  }

  it("needs a sign-in for every table call", async () => {
    expect((await call("POST", "/api/tables", undefined, { private: true })).status).toBe(401);
    expect((await call("POST", "/api/tables/x/invite", undefined, { email: "a@b.c" })).status).toBe(401);
    expect((await call("POST", "/api/tables/x/join")).status).toBe(401);
    expect((await call("POST", "/api/tables/x/seats/1/ai", undefined, { kind: "bot" })).status).toBe(401);
    expect((await call("POST", "/api/tables/x/start")).status).toBe(401);
    expect((await call("GET", "/api/invitations")).status).toBe(401);
    expect((await call("GET", "/api/tables/x")).status).toBe(401);
  });

  it("the creator sits in seat 0, invites by email, and only invited people join", async () => {
    const creator = await signUp(server.url, { displayName: "Mei" });
    const guest = await signUp(server.url, { displayName: "Lan" });
    const stranger = await signUp(server.url, { displayName: "Zed" });
    const t = await privateTable(creator.token);
    expect(t.seat).toBe(0);
    expect(t.seatToken).toEqual(expect.any(String));

    expect((await call("POST", "/api/tables/" + t.tableId + "/join", guest.token)).status).toBe(403);
    expect((await call("POST", "/api/tables/" + t.tableId + "/invite", creator.token, { email: newEmail() })).status).toBe(404);
    expect((await call("POST", "/api/tables/" + t.tableId + "/invite", guest.token, { email: stranger.email })).status).toBe(403);
    expect((await call("POST", "/api/tables/nope/invite", creator.token, { email: guest.email })).status).toBe(404);
    expect((await call("POST", "/api/tables/" + t.tableId + "/invite", creator.token, { email: guest.email.toUpperCase() })).status).toBe(200);

    const list = await (await call("GET", "/api/invitations", guest.token)).json();
    expect(list).toEqual([{ tableId: t.tableId, creatorId: creator.userId, creatorName: "Mei" }]);
    expect(await (await call("GET", "/api/invitations", stranger.token)).json()).toEqual([]);

    const joined = await call("POST", "/api/tables/" + t.tableId + "/join", guest.token);
    expect(joined.status).toBe(200);
    const seat = await joined.json();
    expect(seat).toEqual({ seat: 1, seatToken: expect.any(String) });
    expect(await (await call("POST", "/api/tables/" + t.tableId + "/join", guest.token)).json()).toEqual(seat);
    expect(await (await call("POST", "/api/tables/" + t.tableId + "/join", creator.token)).json()).toEqual({ seat: 0, seatToken: t.seatToken });
    expect((await call("POST", "/api/tables/" + t.tableId + "/join", stranger.token)).status).toBe(403);
    expect((await call("POST", "/api/tables/nope/join", stranger.token)).status).toBe(404);

    const view = await (await call("GET", "/api/tables/" + t.tableId, guest.token)).json();
    expect(view).toMatchObject({
      tableId: t.tableId,
      private: true,
      creatorId: creator.userId,
      started: false,
      seats: [
        { kind: "user", userId: creator.userId, name: "Mei" },
        { kind: "user", userId: guest.userId, name: "Lan" },
        { kind: "empty", userId: null, name: null },
        { kind: "empty", userId: null, name: null },
      ],
      you: { seat: 1, seatToken: seat.seatToken, creator: false, invited: true },
    });
    expect((await call("GET", "/api/tables/" + t.tableId, stranger.token)).status).toBe(403);
    expect((await call("GET", "/api/tables/nope", stranger.token)).status).toBe(404);
  });

  it("the creator fills seats with a bot and an AI player and starts the match; every seat is dealt", async () => {
    const creator = await signUp(server.url, { displayName: "Mei" });
    const guest = await signUp(server.url, { displayName: "Lan" });
    const late = await signUp(server.url, { displayName: "Late" });
    const t = await privateTable(creator.token);
    await call("POST", "/api/tables/" + t.tableId + "/invite", creator.token, { email: guest.email });
    await call("POST", "/api/tables/" + t.tableId + "/invite", creator.token, { email: late.email });
    const g = await (await call("POST", "/api/tables/" + t.tableId + "/join", guest.token)).json();

    const ai = (seat: number, kind: string, token = creator.token) =>
      call("POST", "/api/tables/" + t.tableId + "/seats/" + seat + "/ai", token, { kind });
    expect((await ai(2, "model", guest.token)).status).toBe(403);
    expect((await ai(1, "bot")).status).toBe(409);
    expect((await ai(7, "bot")).status).toBe(400);
    expect((await ai(2, "dragon")).status).toBe(400);
    expect((await ai(2, "model")).status).toBe(200);
    expect((await ai(2, "bot")).status).toBe(409);

    expect((await call("POST", "/api/tables/" + t.tableId + "/start", creator.token)).status).toBe(409);
    expect((await ai(3, "bot")).status).toBe(200);
    expect((await call("POST", "/api/tables/" + t.tableId + "/start", guest.token)).status).toBe(403);
    expect((await call("POST", "/api/tables/" + t.tableId + "/join", late.token)).status).toBe(409);

    const mine = await SeatClient.connect(server.url, t.seatToken);
    const theirs = await SeatClient.connect(server.url, g.seatToken);
    expect((await mine.nextState()).phase).toBe("waiting");
    const started = await call("POST", "/api/tables/" + t.tableId + "/start", creator.token);
    expect(started.status).toBe(200);
    const { matchId } = await started.json();
    expect(matchId).toEqual(expect.any(String));
    const dealt = await theirs.nextState((m) => m.phase !== "waiting");
    expect(dealt.matchId).toBe(matchId);
    expect(dealt.hand).toHaveLength(27);
    expect(dealt.names).toEqual(["Mei", "Lan", null, null]);
    expect(dealt.kinds).toEqual(["open", "open", "model", "bot"]);
    expect((await call("POST", "/api/tables/" + t.tableId + "/start", creator.token)).status).toBe(409);
    expect(await (await call("GET", "/api/tables/" + t.tableId, guest.token)).json()).toMatchObject({ started: true, matchId });
    // A table leaves the invitations once its match starts.
    expect(await (await call("GET", "/api/invitations", late.token)).json()).toEqual([]);
    mine.close();
    theirs.close();
  });

  it("lists invitations newest first", async () => {
    const a = await signUp(server.url, { displayName: "A" });
    const b = await signUp(server.url, { displayName: "B" });
    const guest = await signUp(server.url);
    const t1 = await privateTable(a.token);
    const t2 = await privateTable(b.token);
    await call("POST", "/api/tables/" + t1.tableId + "/invite", a.token, { email: guest.email });
    await new Promise((r) => setTimeout(r, 20));
    await call("POST", "/api/tables/" + t2.tableId + "/invite", b.token, { email: guest.email });
    const list = await (await call("GET", "/api/invitations", guest.token)).json();
    expect(list.map((i: { tableId: string }) => i.tableId)).toEqual([t2.tableId, t1.tableId]);
  });

  it("anyone signed in joins a table that isn't private", async () => {
    const a = await signUp(server.url);
    const b = await signUp(server.url);
    const res = await call("POST", "/api/tables", a.token, { private: false });
    const t = await res.json();
    expect((await call("POST", "/api/tables/" + t.tableId + "/join", b.token)).status).toBe(200);
  });

  it("refuses a full table with 409", async () => {
    const a = await signUp(server.url);
    const b = await signUp(server.url);
    const t = await (await call("POST", "/api/tables", a.token, { private: false })).json();
    for (const seat of [1, 2, 3]) await call("POST", "/api/tables/" + t.tableId + "/seats/" + seat + "/ai", a.token, { kind: "bot" });
    expect((await call("POST", "/api/tables/" + t.tableId + "/join", b.token)).status).toBe(409);
  });
});

describe("invitation emails (R39)", () => {
  let server: RunningServer;
  let offset = 0;
  beforeAll(async () => {
    server = await startServer({ fixedLoad: QUIET,
      port: 0,
      testMode: true,
      databaseUrl: await freshDatabaseUrl(),
      email: { provider: "test" },
      clock: () => Date.now() + offset,
      publicUrl: "https://guandan.example",
    });
  });
  afterAll(() => server.close());

  const emails = async (to: string) => (await fetch(server.url + "/test/emails?to=" + encodeURIComponent(to))).json();

  /** Signs up with an email code, confirms and signs in. */
  async function person(displayName = "P") {
    const email = newEmail();
    await post(server.url, "/api/signup", { email, password: "password-1", displayName });
    const code = (await emails(email))[0].text.match(/\d{6}/)[0];
    await post(server.url, "/api/signup/confirm", { email, code });
    return { email, ...(await signIn(server.url, email, "password-1")) };
  }

  it("sends each invited person an email naming the inviter, with the table's address", async () => {
    const mei = await person("Mei");
    const lan = await person("Lan");
    const t = await (await api(server.url, "POST", "/api/tables", mei.token, { private: true })).json();
    expect((await api(server.url, "POST", "/api/tables/" + t.tableId + "/invite", mei.token, { email: lan.email })).status).toBe(200);
    const sent = await emails(lan.email);
    expect(sent).toHaveLength(2);
    expect(sent[1].text).toContain("Mei");
    expect(sent[1].text).toContain("https://guandan.example/tables/" + t.tableId);
  });

  it("sends at most 16 invitation emails in 60 minutes for one account; the 17th invites no one", async () => {
    const mei = await person("Mei");
    const other = await person("Other");
    const t = await (await api(server.url, "POST", "/api/tables", mei.token, { private: true })).json();
    const t2 = await (await api(server.url, "POST", "/api/tables", other.token, { private: true })).json();
    const guests = await Promise.all(Array.from({ length: 17 }, () => person()));
    for (const g of guests.slice(0, 16)) {
      expect((await api(server.url, "POST", "/api/tables/" + t.tableId + "/invite", mei.token, { email: g.email })).status).toBe(200);
    }
    const last = guests[16];
    const refused = await api(server.url, "POST", "/api/tables/" + t.tableId + "/invite", mei.token, { email: last.email });
    expect(refused.status).toBe(429);
    expect(await emails(last.email)).toHaveLength(1);
    expect(await (await api(server.url, "GET", "/api/invitations", last.token)).json()).toEqual([]);
    expect((await api(server.url, "POST", "/api/tables/" + t.tableId + "/join", last.token)).status).toBe(403);
    // Other accounts' invitations don't count.
    expect((await api(server.url, "POST", "/api/tables/" + t2.tableId + "/invite", other.token, { email: last.email })).status).toBe(200);
    // An hour later the account may send again.
    offset += 60 * 60 * 1000 + 1000;
    expect((await api(server.url, "POST", "/api/tables/" + t.tableId + "/invite", mei.token, { email: last.email })).status).toBe(200);
  }, 60000);
});

describe("invitations without an email provider", () => {
  it("send no email and have no limit", async () => {
    const server = await start();
    const mei = await signUp(server.url);
    const t = await (await api(server.url, "POST", "/api/tables", mei.token, { private: true })).json();
    const guest = await signUp(server.url);
    for (let i = 0; i < 17; i++) {
      expect((await api(server.url, "POST", "/api/tables/" + t.tableId + "/invite", mei.token, { email: guest.email })).status).toBe(200);
    }
    expect((await fetch(server.url + "/test/emails?to=" + guest.email)).status).toBe(404);
    await server.close();
  });
});

describe("invitations with Turnstile and an email provider (R39)", () => {
  it("check that the sender is a person before sending", async () => {
    const verify = await fakeSiteverify();
    const server = await startServer({ fixedLoad: QUIET,
      port: 0,
      testMode: true,
      databaseUrl: await freshDatabaseUrl(),
      email: { provider: "test" },
      turnstile: { siteKey: "site-key", secretKey: "secret-key", verifyUrl: verify.url },
    });
    const emailsTo = async (to: string) => (await fetch(server.url + "/test/emails?to=" + encodeURIComponent(to))).json();
    const make = async () => {
      const email = newEmail();
      await post(server.url, "/api/signup", { email, password: "password-1", displayName: "P", turnstileToken: "good-token" });
      const code = (await emailsTo(email))[0].text.match(/\d{6}/)[0];
      await post(server.url, "/api/signup/confirm", { email, code });
      const res = await post(server.url, "/api/signin", { email, password: "password-1", turnstileToken: "good-token" });
      return { email, ...(await res.json()) };
    };
    const mei = await make();
    const lan = await make();
    const t = await (await api(server.url, "POST", "/api/tables", mei.token, { private: true })).json();
    const invite = (body: object) => api(server.url, "POST", "/api/tables/" + t.tableId + "/invite", mei.token, body);
    expect((await invite({ email: lan.email })).status).toBe(403);
    expect((await invite({ email: lan.email, turnstileToken: "bad-token" })).status).toBe(403);
    expect(await emailsTo(lan.email)).toHaveLength(1);
    expect((await invite({ email: lan.email, turnstileToken: "good-token" })).status).toBe(200);
    expect(await emailsTo(lan.email)).toHaveLength(2);
    await server.close();
    await verify.close();
  });
});

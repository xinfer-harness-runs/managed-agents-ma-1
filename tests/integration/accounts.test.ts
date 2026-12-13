import { describe, it, expect, afterAll, beforeAll } from "vitest";
import { start } from "./server.js";
import { post, SeatClient } from "./client.js";
import { newEmail, signUp, api } from "./accounts.js";
import type { RunningServer } from "../../src/server/app.js";

describe("accounts with an email and a password (R30)", () => {
  let server: RunningServer;
  beforeAll(async () => (server = await start({ testMode: false })));
  afterAll(() => server.close());

  it("signs up and signs in", async () => {
    const email = newEmail();
    const res = await post(server.url, "/api/signup", { email, password: "secret-pw", displayName: "Mei" });
    expect(res.status).toBe(201);
    const { userId } = await res.json();
    expect(userId).toEqual(expect.any(String));
    const signin = await post(server.url, "/api/signin", { email, password: "secret-pw" });
    expect(signin.status).toBe(200);
    const body = await signin.json();
    expect(body).toEqual({ token: expect.any(String), userId });
    const me = await api(server.url, "GET", "/api/users/" + userId, body.token);
    expect(me.status).toBe(200);
    expect(await me.json()).toEqual({ userId, displayName: "Mei", rating: 1500 });
  });

  it("refuses a taken email, a short password and a sign-up without a display name or a real email", async () => {
    const email = newEmail();
    expect((await post(server.url, "/api/signup", { email, password: "12345678", displayName: "A" })).status).toBe(201);
    expect((await post(server.url, "/api/signup", { email, password: "12345678", displayName: "B" })).status).toBe(409);
    expect((await post(server.url, "/api/signup", { email: email.toUpperCase(), password: "12345678", displayName: "B" })).status).toBe(409);
    expect((await post(server.url, "/api/signup", { email: newEmail(), password: "1234567", displayName: "C" })).status).toBe(400);
    expect((await post(server.url, "/api/signup", { email: newEmail(), password: "12345678", displayName: "  " })).status).toBe(400);
    expect((await post(server.url, "/api/signup", { email: "not-an-email", password: "12345678", displayName: "D" })).status).toBe(400);
    expect((await post(server.url, "/api/signup", {})).status).toBe(400);
  });

  it("answers 401 to a wrong password or an unknown email", async () => {
    const { email } = await signUp(server.url);
    expect((await post(server.url, "/api/signin", { email, password: "wrong-password" })).status).toBe(401);
    expect((await post(server.url, "/api/signin", { email: newEmail(), password: "whatever1" })).status).toBe(401);
    expect((await post(server.url, "/api/signin", {})).status).toBe(401);
  });

  it("answers 401 to calls without a valid sign-in token", async () => {
    const { userId } = await signUp(server.url);
    expect((await api(server.url, "GET", "/api/users/" + userId)).status).toBe(401);
    expect((await api(server.url, "GET", "/api/users/" + userId, "made-up")).status).toBe(401);
    expect((await api(server.url, "POST", "/api/bot-tables", undefined, {})).status).toBe(401);
  });

  it("answers 404 for an unknown user", async () => {
    const { token } = await signUp(server.url);
    expect((await api(server.url, "GET", "/api/users/nobody", token)).status).toBe(404);
  });

  it("a signed-in person starts a table with three bots, under their display name", async () => {
    const { token } = await signUp(server.url, { displayName: "Lan" });
    const res = await api(server.url, "POST", "/api/bot-tables", token, {});
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body).toMatchObject({ tableId: expect.any(String), matchId: expect.any(String), seat: 0, seatToken: expect.any(String) });
    const me = await SeatClient.connect(server.url, body.seatToken);
    const m = await me.nextState();
    expect(m.hand).toHaveLength(27);
    expect(m.names[0]).toBe("Lan");
    expect(m.kinds).toEqual(["open", "bot", "bot", "bot"]);
    me.close();
  });

  it("20 people sign up at the same moment, then sign in at the same moment, each within 10 seconds (R45)", async () => {
    const people = Array.from({ length: 20 }, () => ({ email: newEmail(), password: "password-" + Math.random() }));
    const timed = async (f: () => Promise<Response>) => {
      const t0 = Date.now();
      const res = await f();
      return { status: res.status, ms: Date.now() - t0 };
    };
    const ups = await Promise.all(
      people.map((p, i) => timed(() => post(server.url, "/api/signup", { ...p, displayName: "P" + i }))),
    );
    for (const u of ups) {
      expect(u.status).toBe(201);
      expect(u.ms).toBeLessThan(10000);
    }
    const ins = await Promise.all(people.map((p) => timed(() => post(server.url, "/api/signin", p))));
    for (const u of ins) {
      expect(u.status).toBe(200);
      expect(u.ms).toBeLessThan(10000);
    }
  });
});

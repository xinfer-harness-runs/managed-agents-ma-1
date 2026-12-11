import { describe, it, expect, afterAll, beforeAll } from "vitest";
import { startServer, type RunningServer } from "../../src/server/app.js";
import { QUIET } from "./server.js";
import { post } from "./client.js";
import { api, newEmail, signIn } from "./accounts.js";
import { freshDatabaseUrl } from "./db.js";

type Email = { to: string; subject: string; text: string };

describe("email codes for sign-up and password reset (R37)", () => {
  let server: RunningServer;
  let offset = 0;
  beforeAll(async () => {
    server = await startServer({ fixedLoad: QUIET,
      port: 0,
      testMode: true,
      databaseUrl: await freshDatabaseUrl(),
      email: { provider: "test" },
      clock: () => Date.now() + offset,
    });
  });
  afterAll(() => server.close());

  async function emails(to: string): Promise<Email[]> {
    const res = await fetch(server.url + "/test/emails?to=" + encodeURIComponent(to));
    expect(res.status).toBe(200);
    return res.json();
  }

  /** The code in the newest email to an address: its only run of six digits. */
  async function lastCode(to: string): Promise<string> {
    const list = await emails(to);
    const runs = list[list.length - 1].text.match(/\d{6,}/g)!;
    expect(runs).toHaveLength(1);
    expect(runs[0]).toHaveLength(6);
    return runs[0];
  }

  const wrong = (code: string) => String((Number(code) + 1) % 1000000).padStart(6, "0");

  it("creates the account unconfirmed, sends a code, and confirms it with the code", async () => {
    const email = newEmail();
    expect((await post(server.url, "/api/signup", { email, password: "password-1", displayName: "Mei" })).status).toBe(201);
    const sent = await emails(email);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: email, subject: expect.any(String) });
    expect((await post(server.url, "/api/signin", { email, password: "password-1" })).status).toBe(403);
    expect((await post(server.url, "/api/signin", { email, password: "password-2" })).status).toBe(401);
    const code = await lastCode(email);
    expect((await post(server.url, "/api/signup/confirm", { email, code: wrong(code) })).status).toBe(400);
    expect((await post(server.url, "/api/signup/confirm", { email, code })).status).toBe(200);
    expect((await post(server.url, "/api/signin", { email, password: "password-1" })).status).toBe(200);
    // A code works once.
    expect((await post(server.url, "/api/signup/confirm", { email, code })).status).toBe(400);
    expect((await post(server.url, "/api/signup", { email, password: "password-3", displayName: "X" })).status).toBe(409);
  });

  it("ends a code after five wrong tries, even when the right one comes next", async () => {
    const email = newEmail();
    await post(server.url, "/api/signup", { email, password: "password-1", displayName: "Mei" });
    const code = await lastCode(email);
    for (let i = 0; i < 5; i++) expect((await post(server.url, "/api/signup/confirm", { email, code: wrong(code) })).status).toBe(400);
    expect((await post(server.url, "/api/signup/confirm", { email, code })).status).toBe(400);
    expect((await post(server.url, "/api/signin", { email, password: "password-1" })).status).toBe(403);
  });

  it("refuses a code older than 10 minutes", async () => {
    const email = newEmail();
    await post(server.url, "/api/signup", { email, password: "password-1", displayName: "Mei" });
    const code = await lastCode(email);
    offset += 10 * 60 * 1000 + 1000;
    expect((await post(server.url, "/api/signup/confirm", { email, code })).status).toBe(400);
  });

  it("starts an unconfirmed account again with a new sign-up: new password, display name and code", async () => {
    const email = newEmail();
    await post(server.url, "/api/signup", { email, password: "password-1", displayName: "Mei" });
    const first = await lastCode(email);
    expect((await post(server.url, "/api/signup", { email, password: "password-2", displayName: "Lan" })).status).toBe(201);
    const second = await lastCode(email);
    if (first !== second) expect((await post(server.url, "/api/signup/confirm", { email, code: first })).status).toBe(400);
    expect((await post(server.url, "/api/signup/confirm", { email, code: second })).status).toBe(200);
    expect((await post(server.url, "/api/signin", { email, password: "password-1" })).status).toBe(401);
    const { token, userId } = await signIn(server.url, email, "password-2");
    expect((await (await api(server.url, "GET", "/api/users/" + userId, token)).json()).displayName).toBe("Lan");
  });

  it("resets a password with a code; the old password and the old sign-in tokens stop working", async () => {
    const email = newEmail();
    await post(server.url, "/api/signup", { email, password: "password-1", displayName: "Mei" });
    await post(server.url, "/api/signup/confirm", { email, code: await lastCode(email) });
    const old = await signIn(server.url, email, "password-1");

    // The same answer whether or not the email belongs to an account; no email to a stranger.
    const stranger = newEmail();
    expect((await post(server.url, "/api/password/forgot", { email: stranger })).status).toBe(200);
    expect(await emails(stranger)).toEqual([]);
    expect((await post(server.url, "/api/password/forgot", { email })).status).toBe(200);
    const code = await lastCode(email);

    expect((await post(server.url, "/api/password/reset", { email, code: wrong(code), password: "password-9" })).status).toBe(400);
    expect((await post(server.url, "/api/password/reset", { email, code, password: "short" })).status).toBe(400);
    expect((await api(server.url, "GET", "/api/users/" + old.userId, old.token)).status).toBe(200);
    expect((await post(server.url, "/api/password/reset", { email, code, password: "password-9" })).status).toBe(200);

    expect((await post(server.url, "/api/signin", { email, password: "password-1" })).status).toBe(401);
    expect((await post(server.url, "/api/signin", { email, password: "password-9" })).status).toBe(200);
    expect((await api(server.url, "GET", "/api/users/" + old.userId, old.token)).status).toBe(401);
    expect((await post(server.url, "/api/password/reset", { email, code, password: "password-8" })).status).toBe(400);
  });

  it("says that email is set up, and Turnstile isn't", async () => {
    expect(await (await fetch(server.url + "/api/config")).json()).toEqual({ email: true, turnstileSiteKey: null });
  });
});

describe("without an email provider", () => {
  let server: RunningServer;
  beforeAll(async () => (server = await startServer({ fixedLoad: QUIET, port: 0, testMode: true, databaseUrl: await freshDatabaseUrl() })));
  afterAll(() => server.close());

  it("confirms accounts at once and has no password reset", async () => {
    const email = newEmail();
    expect((await post(server.url, "/api/signup", { email, password: "password-1", displayName: "Mei" })).status).toBe(201);
    expect((await post(server.url, "/api/signin", { email, password: "password-1" })).status).toBe(200);
    expect((await post(server.url, "/api/signup/confirm", { email, code: "123456" })).status).toBe(404);
    expect((await post(server.url, "/api/password/forgot", { email })).status).toBe(404);
    expect((await post(server.url, "/api/password/reset", { email, code: "123456", password: "password-2" })).status).toBe(404);
    expect((await fetch(server.url + "/test/emails?to=" + email)).status).toBe(404);
    expect(await (await fetch(server.url + "/api/config")).json()).toEqual({ email: false, turnstileSiteKey: null });
  });
});

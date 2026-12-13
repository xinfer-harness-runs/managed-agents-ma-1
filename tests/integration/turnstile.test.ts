import { describe, it, expect, afterAll, beforeAll } from "vitest";
import { startServer, type RunningServer } from "../../src/server/app.js";
import { QUIET } from "./server.js";
import { post } from "./client.js";
import { newEmail } from "./accounts.js";
import { freshDatabaseUrl } from "./db.js";
import { fakeSiteverify } from "./fakes.js";

describe("Cloudflare Turnstile (R38)", () => {
  let server: RunningServer;
  let verify: Awaited<ReturnType<typeof fakeSiteverify>>;
  beforeAll(async () => {
    verify = await fakeSiteverify();
    server = await startServer({ fixedLoad: QUIET,
      port: 0,
      testMode: true,
      databaseUrl: await freshDatabaseUrl(),
      email: { provider: "test" },
      turnstile: { siteKey: "site-key", secretKey: "secret-key", verifyUrl: verify.url },
    });
  });
  afterAll(async () => {
    await server.close();
    await verify.close();
  });

  it("gives the pages the site key", async () => {
    expect(await (await fetch(server.url + "/api/config")).json()).toEqual({ email: true, turnstileSiteKey: "site-key" });
  });

  it("answers 403 to sign-up, sign-in and the reset code request without a token Cloudflare accepts", async () => {
    const email = newEmail();
    for (const path of ["/api/signup", "/api/signin", "/api/password/forgot"]) {
      const body = { email, password: "password-1", displayName: "Mei" };
      expect((await post(server.url, path, body)).status).toBe(403);
      expect((await post(server.url, path, { ...body, turnstileToken: "bad-token" })).status).toBe(403);
    }
    // Checked before anything else: a short password still gets 403.
    expect((await post(server.url, "/api/signup", { email, password: "x", displayName: "Mei" })).status).toBe(403);
    const emails = await (await fetch(server.url + "/test/emails?to=" + email)).json();
    expect(emails).toEqual([]);
  });

  it("goes on with a token Cloudflare accepts, sending the secret key", async () => {
    const email = newEmail();
    const ok = await post(server.url, "/api/signup", { email, password: "password-1", displayName: "Mei", turnstileToken: "good-token" });
    expect(ok.status).toBe(201);
    expect(verify.calls.at(-1)).toMatchObject({ secret: "secret-key", response: "good-token" });
    expect((await post(server.url, "/api/signin", { email, password: "password-1", turnstileToken: "good-token" })).status).toBe(403);
    expect((await post(server.url, "/api/password/forgot", { email, turnstileToken: "good-token" })).status).toBe(200);
  });
});

describe("Turnstile when Cloudflare can't be reached", () => {
  it("answers 403", async () => {
    const server = await startServer({ fixedLoad: QUIET,
      port: 0,
      testMode: true,
      databaseUrl: await freshDatabaseUrl(),
      turnstile: { siteKey: "site-key", secretKey: "secret-key", verifyUrl: "http://127.0.0.1:1/siteverify" },
    });
    const res = await post(server.url, "/api/signup", { email: newEmail(), password: "password-1", displayName: "M", turnstileToken: "good-token" });
    expect(res.status).toBe(403);
    await server.close();
  });
});

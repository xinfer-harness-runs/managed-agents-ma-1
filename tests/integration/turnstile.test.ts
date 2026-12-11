import { describe, it, expect, afterAll, beforeAll } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { startServer, type RunningServer } from "../../src/server/app.js";
import { post } from "./client.js";
import { newEmail } from "./accounts.js";
import { freshDatabaseUrl } from "./db.js";

/** Stands in for Cloudflare's siteverify call: only "good-token" with the right secret passes. */
export async function fakeSiteverify() {
  const calls: Record<string, string>[] = [];
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const form = Object.fromEntries(new URLSearchParams(body));
    calls.push(form);
    const success = form.response === "good-token" && form.secret === "secret-key";
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ success }));
  });
  await new Promise<void>((r) => server.listen(0, r));
  return {
    url: "http://127.0.0.1:" + (server.address() as AddressInfo).port + "/siteverify",
    calls,
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}

describe("Cloudflare Turnstile (R38)", () => {
  let server: RunningServer;
  let verify: Awaited<ReturnType<typeof fakeSiteverify>>;
  beforeAll(async () => {
    verify = await fakeSiteverify();
    server = await startServer({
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
    const server = await startServer({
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

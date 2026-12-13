import { describe, it, expect, afterAll, beforeAll } from "vitest";
import os from "node:os";
import { start } from "./server.js";
import type { RunningServer } from "../../src/server/app.js";

describe("the server", () => {
  let server: RunningServer;
  beforeAll(async () => (server = await start({ testMode: false })));
  afterAll(() => server.close());

  it("answers GET /health with {ok:true}, the copy's name, its load and its tables (R63)", async () => {
    const res = await fetch(server.url + "/health");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Object.keys(body).sort()).toEqual(["copy", "cpu", "memory", "ok", "tables"]);
    expect(body).toMatchObject({ ok: true, copy: os.hostname(), tables: 0 });
    for (const share of [body.cpu, body.memory]) {
      expect(share).toBeGreaterThanOrEqual(0);
      expect(share).toBeLessThanOrEqual(1);
    }
  });

  it("counts the tables it runs (R63)", async () => {
    const res = await fetch(server.url + "/api/bot-tables", { method: "POST" });
    expect(res.status).toBe(401);
    const signup = { email: "h" + Date.now() + "@example.com", password: "password-1", displayName: "H" };
    await fetch(server.url + "/api/signup", { method: "POST", body: JSON.stringify(signup) });
    const { token } = await (await fetch(server.url + "/api/signin", { method: "POST", body: JSON.stringify(signup) })).json();
    const made = await fetch(server.url + "/api/bot-tables", { method: "POST", headers: { authorization: "Bearer " + token } });
    expect(made.status).toBe(201);
    expect((await (await fetch(server.url + "/health")).json()).tables).toBe(1);
  });

  it("answers 404 on every /test/ address when TEST_MODE isn't 1", async () => {
    for (const path of ["/test/tables", "/test/tables/t1/start", "/test/anything"]) {
      const res = await fetch(server.url + path, { method: "POST", body: "{}" });
      expect(res.status).toBe(404);
    }
    expect((await fetch(server.url + "/test/tables/t1")).status).toBe(404);
  });

  it("answers 404 for an unknown API address", async () => {
    expect((await fetch(server.url + "/api/nothing")).status).toBe(404);
  });
});

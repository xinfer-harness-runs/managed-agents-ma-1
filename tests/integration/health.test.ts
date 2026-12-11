import { describe, it, expect, afterAll, beforeAll } from "vitest";
import { start } from "./server.js";
import type { RunningServer } from "../../src/server/app.js";

describe("the server", () => {
  let server: RunningServer;
  beforeAll(async () => (server = await start({ testMode: false })));
  afterAll(() => server.close());

  it("answers GET /health with {ok:true}", async () => {
    const res = await fetch(server.url + "/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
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

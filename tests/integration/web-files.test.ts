import { describe, it, expect, afterAll, beforeAll } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { startServer, type RunningServer } from "../../src/server/app.js";

describe("serving the web app", () => {
  let server: RunningServer;
  let dir: string;
  beforeAll(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "web-"));
    await fs.mkdir(path.join(dir, "assets"));
    await fs.writeFile(path.join(dir, "index.html"), "<html>app</html>");
    await fs.writeFile(path.join(dir, "assets", "a.js"), "console.log(1)");
    server = await startServer({ port: 0, testMode: false, webDir: dir });
  });
  afterAll(() => server.close());

  it("serves the app's pages from index.html and its files by name", async () => {
    for (const p of ["/", "/about", "/play/t1?token=x"]) {
      const res = await fetch(server.url + p);
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toContain("text/html");
      expect(await res.text()).toBe("<html>app</html>");
    }
    const js = await fetch(server.url + "/assets/a.js");
    expect(js.headers.get("content-type")).toContain("javascript");
    expect(await js.text()).toBe("console.log(1)");
  });

  it("serves nothing outside its folder, and 404 for missing files", async () => {
    expect((await fetch(server.url + "/assets/missing.js")).status).toBe(404);
    for (const p of ["/%2e%2e/%2e%2e/etc/passwd", "/..%2f..%2fetc%2fhosts.txt", "/assets/..%2f..%2findex.html"]) {
      const text = await (await fetch(server.url + p)).text();
      expect(text).not.toContain("root:");
      expect(text).not.toContain("localhost");
    }
  });
});

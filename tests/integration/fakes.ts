import http from "node:http";
import type { AddressInfo } from "node:net";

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

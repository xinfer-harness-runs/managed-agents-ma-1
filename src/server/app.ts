import http from "node:http";
import type { AddressInfo } from "node:net";

export interface ServerOptions {
  port: number;
  testMode: boolean;
  /** Folder of the built web app; when missing, no pages are served. */
  webDir?: string;
}

export interface RunningServer {
  url: string;
  port: number;
  close(): Promise<void>;
}

export function sendJson(res: http.ServerResponse, status: number, body: unknown) {
  const text = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "content-length": Buffer.byteLength(text) });
  res.end(text);
}

export async function startServer(opts: ServerOptions): Promise<RunningServer> {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const path = url.pathname;
    if (path === "/health" && req.method === "GET") return sendJson(res, 200, { ok: true });
    if (path.startsWith("/test/") && !opts.testMode) return sendJson(res, 404, { error: "notFound" });
    sendJson(res, 404, { error: "notFound" });
  });
  await new Promise<void>((resolve) => server.listen(opts.port, resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    url: "http://localhost:" + port,
    port,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

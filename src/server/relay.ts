import http from "node:http";
import net from "node:net";
import type { Duplex } from "node:stream";

/** Marks a request or connection one copy passed on to another, so it isn't passed on again. */
export const HOP_HEADER = "x-guandan-hop";

/** How long a copy waits to reach another before it counts it as unreachable. */
const CONNECT_TIMEOUT_MS = 1500;

const HOP_BY_HOP = new Set(["connection", "keep-alive", "transfer-encoding", "upgrade", "proxy-connection", "te", "trailer"]);

/**
 * Passes an HTTP request on to another copy and its answer back. False, with nothing sent, when that copy can't be
 * reached or says it is stopping.
 */
export function forwardRequest(req: http.IncomingMessage, res: http.ServerResponse, address: string, body: Buffer): Promise<boolean> {
  const target = new URL(address);
  const headers: http.OutgoingHttpHeaders = {};
  for (const [k, v] of Object.entries(req.headers)) if (!HOP_BY_HOP.has(k)) headers[k] = v;
  headers[HOP_HEADER] = "1";
  headers["content-length"] = String(body.length);
  return new Promise((resolve) => {
    let answered = false;
    const out = http.request(
      { host: target.hostname, port: Number(target.port), method: req.method, path: req.url, headers, agent: false },
      (up) => {
        answered = true;
        if (up.statusCode === 503 && up.headers["x-guandan-stopping"]) {
          up.resume();
          return resolve(false);
        }
        const back: http.OutgoingHttpHeaders = {};
        for (const [k, v] of Object.entries(up.headers)) if (!HOP_BY_HOP.has(k)) back[k] = v;
        res.writeHead(up.statusCode ?? 502, back);
        up.pipe(res);
        up.on("end", () => resolve(true));
        up.on("error", () => {
          res.destroy();
          resolve(true);
        });
      },
    );
    const timer = setTimeout(() => out.destroy(new Error("timeout")), CONNECT_TIMEOUT_MS);
    out.on("socket", (s) => s.once("connect", () => clearTimeout(timer)));
    out.on("error", () => {
      clearTimeout(timer);
      if (!answered) resolve(false);
    });
    out.end(body);
  });
}

/**
 * Passes a WebSocket upgrade on to another copy and joins the two connections byte for byte, so the copy that runs
 * the table serves the seat (section 4.2). False, with the socket untouched, when that copy can't be reached.
 */
export function pipeUpgrade(req: http.IncomingMessage, socket: Duplex, head: Buffer, address: string): Promise<net.Socket | null> {
  const target = new URL(address);
  return new Promise((resolve) => {
    const up = net.connect({ host: target.hostname, port: Number(target.port) });
    const timer = setTimeout(() => {
      up.destroy();
      resolve(null);
    }, CONNECT_TIMEOUT_MS);
    up.once("error", () => {
      clearTimeout(timer);
      resolve(null);
    });
    up.once("connect", () => {
      clearTimeout(timer);
      let text = req.method + " " + req.url + " HTTP/1.1\r\n";
      for (let i = 0; i < req.rawHeaders.length; i += 2) {
        if (req.rawHeaders[i].toLowerCase() !== HOP_HEADER) text += req.rawHeaders[i] + ": " + req.rawHeaders[i + 1] + "\r\n";
      }
      up.write(text + HOP_HEADER + ": 1\r\n\r\n");
      if (head.length) up.write(head);
      up.on("error", () => socket.destroy());
      socket.on("error", () => up.destroy());
      up.on("close", () => socket.destroy());
      socket.on("close", () => up.destroy());
      up.pipe(socket);
      socket.pipe(up);
      up.setNoDelay(true);
      resolve(up);
    });
  });
}

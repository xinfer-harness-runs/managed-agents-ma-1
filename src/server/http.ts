import type http from "node:http";

/** An answer other than success, thrown by a route and sent as `{"error","message"}`. */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export const badRequest = (message: string) => new HttpError(400, "badRequest", message);

export function sendJson(res: http.ServerResponse, status: number, body: unknown) {
  const text = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "content-length": Buffer.byteLength(text) });
  res.end(text);
}

const bodies = new WeakMap<http.IncomingMessage, Promise<Buffer>>();

/** The request's body, read once: a request passed on to another copy may still be read here. */
export function readRaw(req: http.IncomingMessage): Promise<Buffer> {
  let body = bodies.get(req);
  if (!body) {
    body = (async () => {
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of req) {
        size += (chunk as Buffer).length;
        if (size > 1_000_000) throw new HttpError(413, "tooLarge", "The body is too large.");
        chunks.push(chunk as Buffer);
      }
      return Buffer.concat(chunks);
    })();
    bodies.set(req, body);
  }
  return body;
}

/** The request's JSON body, as an object; an empty body reads as {}. */
export async function readJson(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  const text = (await readRaw(req)).toString("utf8");
  if (!text.trim()) return {};
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw badRequest("The body isn't JSON.");
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) throw badRequest("The body isn't an object.");
  return body as Record<string, unknown>;
}

/** The sign-in token of `Authorization: Bearer <token>`, or null. */
export function bearer(req: http.IncomingMessage): string | null {
  const m = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization ?? "");
  return m ? m[1] : null;
}

import WebSocket from "ws";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Msg = any;

/** A seat connected through the seat protocol, keeping every message it gets. */
export class SeatClient {
  messages: Msg[] = [];
  closed: { code: number } | null = null;
  private cursor = 0;
  private wake: (() => void)[] = [];

  private constructor(public ws: WebSocket) {
    ws.on("message", (data) => {
      this.messages.push(JSON.parse(String(data)));
      this.notify();
    });
    ws.on("close", (code) => {
      this.closed = { code };
      this.notify();
    });
  }

  private notify() {
    const w = this.wake;
    this.wake = [];
    w.forEach((f) => f());
  }

  static connect(baseUrl: string, token: string, extra = ""): Promise<SeatClient> {
    const ws = new WebSocket(baseUrl.replace("http", "ws") + "/ws?token=" + encodeURIComponent(token) + extra);
    const client = new SeatClient(ws);
    return new Promise((resolve, reject) => {
      ws.once("open", () => resolve(client));
      ws.once("error", reject);
    });
  }

  send(msg: unknown) {
    this.ws.send(typeof msg === "string" ? msg : JSON.stringify(msg));
  }

  /** The first message after the ones already taken that matches. */
  async next(pred: (m: Msg) => boolean = () => true, timeoutMs = 5000): Promise<Msg> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      while (this.cursor < this.messages.length) {
        const m = this.messages[this.cursor++];
        if (pred(m)) return m;
      }
      const left = deadline - Date.now();
      if (left <= 0) throw new Error("no matching message in " + timeoutMs + " ms");
      await new Promise<void>((resolve) => {
        const t = setTimeout(resolve, left);
        this.wake.push(() => {
          clearTimeout(t);
          resolve();
        });
      });
    }
  }

  nextState(pred: (m: Msg) => boolean = () => true, timeoutMs = 5000) {
    return this.next((m) => m.type === "state" && pred(m), timeoutMs);
  }

  nextError(timeoutMs = 5000) {
    return this.next((m) => m.type === "error", timeoutMs);
  }

  /** Skips to the newest message. */
  drain() {
    this.cursor = this.messages.length;
  }

  latestState(): Msg {
    return [...this.messages].reverse().find((m) => m.type === "state");
  }

  async waitClosed(timeoutMs = 5000) {
    const deadline = Date.now() + timeoutMs;
    while (!this.closed && Date.now() < deadline) await new Promise((r) => setTimeout(r, 10));
    return this.closed;
  }

  close() {
    this.ws.close();
  }
}

export function post(baseUrl: string, path: string, body: unknown = {}) {
  return fetch(baseUrl + path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

export async function createTable(baseUrl: string, body: unknown) {
  const res = await post(baseUrl, "/test/tables", body);
  if (res.status !== 200) throw new Error("create table: " + res.status + " " + (await res.text()));
  return (await res.json()) as { tableId: string; matchId: string; seatTokens: (string | null)[] };
}

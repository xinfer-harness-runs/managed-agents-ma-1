import { botAction, type BotView } from "../rules/strategy.js";
import type { Conn } from "./tables.js";

/**
 * A built-in bot: a seat connection inside the server. It reads the same state messages a WebSocket gets and sends
 * the same messages back (R11, R12).
 */
export class BotConn implements Conn {
  private timer: NodeJS.Timeout | null = null;
  private latest: BotView | null = null;

  constructor(
    private delayMs: number,
    private deliver: (conn: BotConn, raw: string) => void,
  ) {}

  send(text: string) {
    const msg = JSON.parse(text);
    if (msg.type === "state") {
      this.latest = msg;
      this.schedule(() => botAction(msg));
    } else if (msg.type === "error" && this.latest) {
      // A move the server refused: fall back to the simplest legal move, so the hand never stops.
      const view = this.latest;
      this.schedule(() => {
        if (view.phase !== "play" || !view.pending.includes(view.seat)) return botAction(view);
        return view.trick?.top ? { type: "pass" } : { type: "play", cards: [view.hand[0]] };
      });
    }
  }

  private schedule(decide: () => unknown) {
    this.stop();
    const action = decide();
    if (!action) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.deliver(this, JSON.stringify(action));
    }, this.delayMs);
  }

  stop() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  close() {
    this.stop();
  }
}

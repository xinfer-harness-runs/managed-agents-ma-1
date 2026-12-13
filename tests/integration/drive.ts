import { cardValue } from "../../src/rules/order.js";
import { parseRank } from "../../src/rules/cards.js";
import type { SeatClient, Msg } from "./client.js";

/** Sends a message for a seat and waits for the state it causes: the first newer than `after`. */
export async function actAndWait(c: SeatClient, msg: unknown, after: number = c.latestState()?.version ?? 0): Promise<Msg> {
  c.drain();
  c.send(msg);
  const m = await c.next((x) => (x.type === "state" && x.version > after) || x.type === "error");
  if (m.type === "error") throw new Error(m.code + ": " + m.message);
  return m;
}

/** Plays the hand out with open seats: a leader plays its lowest single, followers pass. */
export async function playHandOut(seats: SeatClient[]): Promise<Msg> {
  let s = seats[0].latestState();
  while (s.phase === "play") {
    const c = seats[s.turn];
    const version = s.version;
    const mine = c.latestState().version >= version ? c.latestState() : await c.nextState((x) => x.version >= version);
    if (mine.trick.top === null) {
      const level = parseRank(mine.handLevel)!;
      const lowest = [...mine.hand].sort((a: string, b: string) => cardValue(a, level) - cardValue(b, level))[0];
      s = await actAndWait(c, { type: "play", cards: [lowest] }, version);
    } else {
      s = await actAndWait(c, { type: "pass" }, version);
    }
  }
  return s;
}

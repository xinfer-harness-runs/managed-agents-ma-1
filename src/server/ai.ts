import { parseRank } from "../rules/cards.js";
import { classify, type Reading } from "../rules/combos.js";
import { followReading } from "../rules/compare.js";
import { allowedReturn, allowedTribute, type Action } from "../rules/game.js";
import { cardValue, sortHand } from "../rules/order.js";
import { candidatePlays, hint } from "../rules/strategy.js";
import type { stateFor } from "./view.js";
import type { Conn } from "./tables.js";

/** The state message an AI player reads (section 4.2, with the server's extra fields). */
export type SeatView = ReturnType<typeof stateFor>;

/**
 * One interface for every model that plays a seat (R40). `decide` answers with a message of the seat protocol, or
 * anything else, which counts as illegal. It stops when `signal` aborts.
 */
export interface ModelPlayer {
  decide(view: SeatView, signal: AbortSignal): Promise<unknown>;
}

const levelOf = (v: SeatView) => parseRank(v.handLevel ?? "2") ?? 2;
const lowest = (cards: string[], level: number) =>
  cards.reduce((a, b) => (cardValue(b, level) < cardValue(a, level) ? b : a));

/** `fake`: the play Hint would select, or a pass when following and Hint selects nothing (R41). */
export class FakeModel implements ModelPlayer {
  async decide(view: SeatView): Promise<Action | null> {
    const level = levelOf(view);
    if (view.phase === "tribute") return { type: "tribute", card: allowedTribute(view.hand, level)[0] };
    if (view.phase === "returnTribute") return { type: "returnTribute", card: allowedReturn(view.hand, level)[0] };
    const play = hint(view.hand, level, (view.topReading as Reading | null) ?? null);
    return play ? { type: "play", cards: play } : { type: "pass" };
  }
}

/** `fake-illegal`: always an answer the server refuses (R41). */
export class FakeIllegalModel implements ModelPlayer {
  async decide(view: SeatView): Promise<Action> {
    const level = levelOf(view);
    const hand = sortHand(view.hand, level);
    if (view.phase === "tribute") {
      const wrong = hand.find((c) => !allowedTribute(hand, level).includes(c));
      if (wrong) return { type: "tribute", card: wrong };
    }
    if (view.phase === "returnTribute") {
      const wrong = hand.find((c) => !allowedReturn(hand, level).includes(c));
      if (wrong) return { type: "returnTribute", card: wrong };
    }
    // Two cards that make no combination, or else no cards at all: neither is ever a legal play.
    for (let i = 0; i < hand.length; i++) {
      for (let j = i + 1; j < hand.length; j++) if (!classify([hand[i], hand[j]], level)) return { type: "play", cards: [hand[i], hand[j]] };
    }
    return { type: "play", cards: [] };
  }
}

/** The legal plays of a turn in the play phase, lowest first, as messages. */
function options(view: SeatView): Action[] {
  const level = levelOf(view);
  const top = (view.topReading as Reading | null) ?? null;
  const seen = new Set<string>();
  const out: { action: Action; value: number }[] = [];
  for (const cards of candidatePlays(view.hand, level)) {
    const reading = top ? followReading(cards, top, level) : classify(cards, level);
    const key = [...cards].sort().join(",");
    if (!reading || seen.has(key)) continue;
    seen.add(key);
    out.push({ action: { type: "play", cards }, value: reading.value + (reading.type === "single" ? 0 : 0.5) });
  }
  out.sort((a, b) => a.value - b.value);
  const plays = out.slice(0, 40).map((o) => o.action);
  return top ? [{ type: "pass" }, ...plays] : plays;
}

const SYSTEM = [
  "You play Guandan (掼蛋), a climbing card game for four players in two teams, with two decks of 108 cards.",
  "Seats 0 and 2 are one team, seats 1 and 3 the other; play goes 0, 1, 2, 3. Partners sit opposite.",
  "Order from low to high: 2 3 4 5 6 7 8 9 10 J Q K A, then the level card, then the small joker (SJ), then the big joker (BJ).",
  "The two hearts of the level rank are wild and can stand for any card but a joker.",
  "Combinations: single, pair, triple, full house, straight (5), three consecutive pairs, two consecutive triples,",
  "bombs of 4 to 10 cards of one rank, straight flushes and the four jokers. Bombs beat other combinations.",
  "A follower plays the same combination ranked higher, or a bomb, or passes. The leader can't pass.",
  "Your team wants to get rid of its cards first. Don't beat your partner without need; keep bombs for when they matter.",
  'Answer with exactly one JSON object and nothing else: {"type":"play","cards":[...]} or {"type":"pass"},',
  'or in the tribute phases {"type":"tribute","card":"..."} or {"type":"returnTribute","card":"..."}.',
  "Cards are written as rank then suit (S, H, C, D), such as 10H or QS; jokers are SJ and BJ.",
].join("\n");

/** The user message for a turn: the state and, in the play phase, the legal options. */
export function describeTurn(view: SeatView): string {
  const level = levelOf(view);
  const lines = [
    "You are seat " + view.seat + ". Your partner is seat " + ((view.seat + 2) % 4) + ".",
    "Hand level: " + view.handLevel + ". Team levels: " + JSON.stringify(view.levels) + ".",
    "Your hand: " + sortHand(view.hand, level).join(" "),
    "Cards left per seat: " + JSON.stringify(view.cardsLeft) + ".",
    "Last actions this trick, by seat: " + JSON.stringify(view.lastPlays) + ".",
  ];
  if (view.phase === "tribute") {
    lines.push("Give a tribute card: your highest card, not a wild heart. Allowed: " + allowedTribute(view.hand, level).join(" "));
  } else if (view.phase === "returnTribute") {
    lines.push("Return a card to the giver: a 2 to 10. Allowed: " + allowedReturn(view.hand, level).join(" "));
  } else {
    const top = view.trick.top;
    lines.push(top ? "To beat: seat " + top.seat + " played " + top.cards.join(" ") + "." : "You lead this trick: play any combination.");
    lines.push("Legal answers, lowest first:");
    for (const o of options(view)) lines.push(JSON.stringify(o));
  }
  lines.push("Your answer, one JSON object:");
  return lines.join("\n");
}

/** The first JSON object in a model's text that looks like a seat message, or null. */
export function parseAnswer(text: string): unknown {
  for (let start = text.indexOf("{"); start >= 0; start = text.indexOf("{", start + 1)) {
    for (let end = text.indexOf("}", start); end >= 0; end = text.indexOf("}", end + 1)) {
      try {
        const obj = JSON.parse(text.slice(start, end + 1));
        if (obj && typeof obj === "object" && typeof obj.type === "string") return obj;
      } catch {
        // Not this span.
      }
    }
  }
  return null;
}

export interface AnthropicOptions {
  apiKey: string | undefined;
  fetch?: typeof fetch;
  baseUrl?: string;
}

/** The adapter for Anthropic's Messages API (R40). */
export class AnthropicModel implements ModelPlayer {
  constructor(
    private model: string,
    private opts: AnthropicOptions,
  ) {}

  async decide(view: SeatView, signal: AbortSignal): Promise<unknown> {
    if (!this.opts.apiKey) throw new Error("ANTHROPIC_API_KEY isn't set.");
    const doFetch = this.opts.fetch ?? fetch;
    const res = await doFetch((this.opts.baseUrl ?? "https://api.anthropic.com") + "/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": this.opts.apiKey, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({
        model: this.model,
        max_tokens: 300,
        system: SYSTEM,
        messages: [{ role: "user", content: describeTurn(view) }],
      }),
      signal,
    });
    if (!res.ok) throw new Error("Anthropic's Messages API answered " + res.status);
    const data = (await res.json()) as { content?: { type: string; text?: string }[] };
    const text = (data.content ?? []).filter((b) => b.type === "text").map((b) => b.text ?? "").join("");
    return parseAnswer(text);
  }
}

/** The model an `AI_MODEL` name stands for: the two fakes, or a model of Anthropic's Messages API. */
export function makeModel(name: string, anthropic: AnthropicOptions = { apiKey: undefined }): ModelPlayer {
  if (name === "fake") return new FakeModel();
  if (name === "fake-illegal") return new FakeIllegalModel();
  return new AnthropicModel(name, anthropic);
}

/**
 * The clock's action for an AI player whose answer is illegal or late (R42), except that a leader plays its lowest
 * single card, so the table never waits. Null when the seat has nothing to do.
 */
export function fallbackAction(view: SeatView): Action | null {
  if (!view.pending.includes(view.seat) || view.hand.length === 0) return null;
  const level = levelOf(view);
  if (view.phase === "tribute") return { type: "tribute", card: allowedTribute(view.hand, level)[0] };
  if (view.phase === "returnTribute") return { type: "returnTribute", card: lowest(allowedReturn(view.hand, level), level) };
  if (view.phase !== "play") return null;
  return view.trick.top ? { type: "pass" } : { type: "play", cards: [lowest(view.hand, level)] };
}

const isMessage = (a: unknown): a is Action =>
  !!a && typeof a === "object" && ["play", "pass", "tribute", "returnTribute"].includes((a as { type?: string }).type ?? "");

/**
 * An AI player: a seat connection inside the server, like a built-in bot (R11). It asks its model on each of its
 * turns, and sends the fallback when the answer is late or the server refuses it (R42).
 */
export class AiConn implements Conn {
  private turn: AbortController | null = null;
  private timer: NodeJS.Timeout | null = null;
  private latest: SeatView | null = null;
  /** The state version of the model's last answer, until the fallback for it was sent. */
  private answered: number | null = null;

  constructor(
    private model: ModelPlayer,
    private delayMs: number,
    private deliver: (conn: AiConn, raw: string) => void,
  ) {}

  send(text: string) {
    const msg = JSON.parse(text);
    if (msg.type === "state") {
      this.latest = msg;
      this.stop();
      if (fallbackAction(msg)) this.think(msg);
    } else if (msg.type === "error" && this.latest && this.answered === this.latest.version) {
      // The server refused the model's answer: the clock's action instead, once.
      this.answered = null;
      const action = fallbackAction(this.latest);
      if (action) this.deliver(this, JSON.stringify(action));
    }
  }

  private think(view: SeatView) {
    const turn = new AbortController();
    this.turn = turn;
    const started = Date.now();
    const msLeft = view.clockMsLeft ?? view.clockSeconds * 1000;
    // Answer well before the clock runs out, so a leader never makes the table wait.
    const budget = Math.max(0, msLeft * 0.8 - 200);
    const late = new Promise<null>((resolve) => {
      this.timer = setTimeout(() => resolve(null), budget);
    });
    const answer = this.model.decide(view, turn.signal).catch(() => null);
    void Promise.race([answer, late]).then((a) => {
      if (this.turn !== turn) return;
      if (this.timer) clearTimeout(this.timer);
      const wait = Math.max(0, Math.min(this.delayMs, budget) - (Date.now() - started));
      this.timer = setTimeout(() => {
        if (this.turn !== turn) return;
        this.turn = null;
        turn.abort();
        if (isMessage(a)) {
          this.answered = view.version;
          this.deliver(this, JSON.stringify(a));
        } else {
          this.answered = null;
          this.deliver(this, JSON.stringify(fallbackAction(view)));
        }
      }, wait);
    });
  }

  stop() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.turn?.abort();
    this.turn = null;
  }

  close() {
    this.stop();
  }
}

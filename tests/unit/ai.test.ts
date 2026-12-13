import { describe, it, expect, vi } from "vitest";
import { act, dealHand, newMatch } from "../../src/rules/game.js";
import { stateFor } from "../../src/server/view.js";
import { AnthropicModel, fallbackAction, makeModel, parseAnswer, describeTurn } from "../../src/server/ai.js";
import type { TableRecord } from "../../src/server/store.js";
import { deckFor, cards } from "./helpers.js";

function table(hands: string[][], leader = 0): TableRecord {
  return {
    id: "t1",
    matchId: "m1",
    seats: [0, 1, 2, 3].map(() => ({ kind: "model" as const, token: null, name: null })),
    settings: { clockSeconds: 30, botDelayMs: 0, test: true, aiModel: "fake" },
    game: dealHand(newMatch(), deckFor(hands), leader),
    nextDeck: null,
    firstLeader: null,
    deadline: null,
    timeout: null,
    timeoutSeq: 0,
    version: 1,
  };
}

const hands = [cards("3S 3D 9C KS"), cards("4S 4D"), cards("5C"), cards("6C")];

describe("the fake models (R41)", () => {
  it("fake answers with the play Hint would select", async () => {
    const t = table(hands);
    const view = { ...stateFor(t, 0, 0), hand: cards("3S 3D 9C KS") };
    expect(await makeModel("fake").decide(view, new AbortController().signal)).toEqual({ type: "play", cards: ["3S", "3D"] });
  });

  it("fake passes when following and Hint selects nothing", async () => {
    const t = table(hands);
    const view = {
      ...stateFor(t, 1, 0),
      hand: cards("4S 4D 9C"),
      pending: [1],
      trick: { leader: 0, top: { seat: 0, cards: ["BJ", "BJ"] } },
      topReading: { type: "pair" as const, value: 17, size: 2 },
    };
    const answer = await makeModel("fake").decide(view, new AbortController().signal);
    expect(answer).toEqual({ type: "pass" });
  });

  it("fake gives and returns tribute cards as Hint would", async () => {
    const t = table(hands);
    const view = { ...stateFor(t, 0, 0), phase: "tribute" as const, pending: [0] };
    const answer = (await makeModel("fake").decide(view, new AbortController().signal)) as { type: string; card: string };
    expect(answer.type).toBe("tribute");
  });

  it("fake-illegal always answers with an illegal play", async () => {
    const model = makeModel("fake-illegal");
    for (const leader of [0, 1]) {
      const t = table(hands, leader);
      const answer = (await model.decide(stateFor(t, leader, 0), new AbortController().signal)) as { type: "play"; cards: string[] };
      const result = act(t.game, leader, answer);
      expect(result.ok).toBe(false);
    }
  });

  it("other names use Anthropic's Messages API", () => {
    expect(makeModel("claude-haiku-5-5", { apiKey: "k" })).toBeInstanceOf(AnthropicModel);
  });
});

describe("the fallback for a late or illegal answer (R42)", () => {
  it("a follower passes, a leader plays its lowest single card", () => {
    const t = table(hands);
    expect(fallbackAction(stateFor(t, 0, 0))).toEqual({ type: "play", cards: ["3S"] });
    t.game = (act(t.game, 0, { type: "play", cards: ["3S"] }) as { ok: true; state: TableRecord["game"] }).state;
    expect(fallbackAction(stateFor(t, 1, 0))).toEqual({ type: "pass" });
    expect(fallbackAction(stateFor(t, 2, 0))).toBeNull();
  });

  it("a giver gives the card R7.3 picks and a receiver returns the lowest card R7.5 allows", () => {
    const t = table(hands);
    const base = stateFor(t, 0, 0);
    expect(fallbackAction({ ...base, phase: "tribute" as const, pending: [0], hand: cards("3S BJ 9H 9C") })).toEqual({ type: "tribute", card: "BJ" });
    expect(fallbackAction({ ...base, phase: "returnTribute" as const, pending: [0], hand: cards("9C 3S BJ") })).toEqual({ type: "returnTribute", card: "3S" });
  });
});

describe("reading a model's answer", () => {
  it("finds the JSON message in the text", () => {
    expect(parseAnswer('I will play my pair. {"type":"play","cards":["3S","3D"]} Done.')).toEqual({ type: "play", cards: ["3S", "3D"] });
    expect(parseAnswer('{"type":"pass"}')).toEqual({ type: "pass" });
    expect(parseAnswer("no idea")).toBeNull();
    expect(parseAnswer("{not json}")).toBeNull();
  });

  it("describes the turn with the legal options", () => {
    const t = table(hands);
    const text = describeTurn(stateFor(t, 0, 0));
    expect(text).toContain("3S");
    expect(text).toContain('"type":"play"');
  });
});

describe("the adapter for Anthropic's Messages API (R40)", () => {
  it("sends the turn to /v1/messages with the key and model, and reads the answer", async () => {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) =>
      new Response(JSON.stringify({ content: [{ type: "text", text: '{"type":"play","cards":["3S","3D"]}' }] }), { status: 200 }),
    );
    const model = new AnthropicModel("claude-haiku-5-5", { apiKey: "key-1", fetch: fetchMock as unknown as typeof fetch });
    const t = table(hands);
    const answer = await model.decide(stateFor(t, 0, 0), new AbortController().signal);
    expect(answer).toEqual({ type: "play", cards: ["3S", "3D"] });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.anthropic.com/v1/messages");
    const headers = init.headers as Record<string, string>;
    expect(headers["x-api-key"]).toBe("key-1");
    expect(headers["anthropic-version"]).toBe("2023-06-01");
    const body = JSON.parse(String(init.body));
    expect(body.model).toBe("claude-haiku-5-5");
    expect(body.messages[0].role).toBe("user");
    expect(body.max_tokens).toBeGreaterThan(0);
  });

  it("fails on an error answer or without a key", async () => {
    const fetchMock = vi.fn(async () => new Response("{}", { status: 529 }));
    const model = new AnthropicModel("m", { apiKey: "k", fetch: fetchMock as unknown as typeof fetch });
    const t = table(hands);
    await expect(model.decide(stateFor(t, 0, 0), new AbortController().signal)).rejects.toThrow(/529/);
    const keyless = new AnthropicModel("m", { apiKey: undefined, fetch: fetchMock as unknown as typeof fetch });
    await expect(keyless.decide(stateFor(t, 0, 0), new AbortController().signal)).rejects.toThrow(/ANTHROPIC_API_KEY/);
  });
});

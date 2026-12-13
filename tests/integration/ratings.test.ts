import { describe, it, expect, afterAll, beforeAll } from "vitest";
import { start } from "./server.js";
import { SeatClient, createTable, post } from "./client.js";
import { api, signUp } from "./accounts.js";
import { playHandOut } from "./drive.js";
import type { RunningServer } from "../../src/server/app.js";

describe("matches and ratings in Postgres (R33 to R35)", () => {
  let server: RunningServer;
  beforeAll(async () => (server = await start()));
  afterAll(() => server.close());

  it("a match of four accounts is rated: the winners go up by d and the losers down by d", async () => {
    const people = await Promise.all([0, 1, 2, 3].map((i) => signUp(server.url, { displayName: "P" + i })));
    const t = await createTable(server.url, {
      seats: people.map((p) => ({ userId: p.userId })),
      levels: ["A", "A"],
      firstLeader: 0,
    });
    const token = people[0].token;
    const before = await (await api(server.url, "GET", "/api/matches/" + t.matchId, token)).json();
    expect(before).toEqual({
      matchId: t.matchId,
      tableId: t.tableId,
      status: "playing",
      winner: null,
      rated: true,
      seats: people.map((p) => ({ kind: "user", userId: p.userId })),
      ratingChanges: [],
    });

    const seats = await Promise.all(t.seatTokens.map((tok) => SeatClient.connect(server.url, tok!)));
    await Promise.all(seats.map((s) => s.nextState()));
    await post(server.url, "/test/tables/" + t.tableId + "/start");
    await Promise.all(seats.map((s) => s.nextState((m) => m.phase === "play")));
    // Seat 0 leads every trick to its last card, then its partner does: team 0 finishes 1st and 2nd at A and wins.
    const end = await playHandOut(seats);
    expect(end.phase).toBe("matchOver");
    expect(end.winner).toBe(0);

    let match = await (await api(server.url, "GET", "/api/matches/" + t.matchId, token)).json();
    for (let i = 0; i < 50 && match.status !== "finished"; i++) {
      await new Promise((r) => setTimeout(r, 20));
      match = await (await api(server.url, "GET", "/api/matches/" + t.matchId, token)).json();
    }
    expect(match).toMatchObject({ status: "finished", winner: 0, rated: true });
    expect(match.ratingChanges).toEqual([
      { userId: people[0].userId, before: 1500, after: 1516 },
      { userId: people[1].userId, before: 1500, after: 1484 },
      { userId: people[2].userId, before: 1500, after: 1516 },
      { userId: people[3].userId, before: 1500, after: 1484 },
    ]);
    const ratings = await Promise.all(
      people.map(async (p) => (await (await api(server.url, "GET", "/api/users/" + p.userId, token)).json()).rating),
    );
    expect(ratings).toEqual([1516, 1484, 1516, 1484]);
    seats.forEach((s) => s.close());
  });

  it("a match with a built-in bot or an AI player is unrated", async () => {
    const a = await signUp(server.url);
    const b = await signUp(server.url);
    const t = await createTable(server.url, { seats: [{ userId: a.userId }, "bot", { userId: b.userId }, "model"] });
    const m = await (await api(server.url, "GET", "/api/matches/" + t.matchId, a.token)).json();
    expect(m.rated).toBe(false);
    expect(m.seats).toEqual([
      { kind: "user", userId: a.userId },
      { kind: "bot", userId: null },
      { kind: "user", userId: b.userId },
      { kind: "model", userId: null },
    ]);
  });

  it("a private table's match is rated when four accounts sit there, and unrated with an AI player", async () => {
    const people = await Promise.all([0, 1, 2, 3].map(() => signUp(server.url)));
    const [creator] = people;
    const make = async () => (await (await api(server.url, "POST", "/api/tables", creator.token, { private: true })).json()).tableId;
    const rated = await make();
    for (const p of people.slice(1)) {
      await api(server.url, "POST", "/api/tables/" + rated + "/invite", creator.token, { email: p.email });
      await api(server.url, "POST", "/api/tables/" + rated + "/join", p.token);
    }
    const { matchId } = await (await api(server.url, "POST", "/api/tables/" + rated + "/start", creator.token)).json();
    const m = await (await api(server.url, "GET", "/api/matches/" + matchId, people[2].token)).json();
    expect(m).toMatchObject({ matchId, tableId: rated, status: "playing", rated: true });

    const unrated = await make();
    for (const seat of [1, 2]) await api(server.url, "POST", "/api/tables/" + unrated + "/seats/" + seat + "/ai", creator.token, { kind: "bot" });
    await api(server.url, "POST", "/api/tables/" + unrated + "/seats/3/ai", creator.token, { kind: "model" });
    const second = await (await api(server.url, "POST", "/api/tables/" + unrated + "/start", creator.token)).json();
    expect((await (await api(server.url, "GET", "/api/matches/" + second.matchId, creator.token)).json()).rated).toBe(false);
  });

  it("answers 404 for an unknown match and 401 without a sign-in", async () => {
    const a = await signUp(server.url);
    expect((await api(server.url, "GET", "/api/matches/nope", a.token)).status).toBe(404);
    expect((await api(server.url, "GET", "/api/matches/nope")).status).toBe(401);
  });
});

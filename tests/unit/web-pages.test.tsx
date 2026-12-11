// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, act, cleanup, within } from "@testing-library/react";
import { App } from "../../src/web/App.js";
import { LangProvider } from "../../src/web/lang.js";
import { nav } from "../../src/web/lib/nav.js";
import { setAuth } from "../../src/web/lib/auth.js";
import type { StateMsg } from "../../src/web/lib/types.js";

class FakeSocket {
  static all: FakeSocket[] = [];
  static OPEN = 1;
  readyState = 0;
  sent: unknown[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  onclose: ((ev: { code: number }) => void) | null = null;
  constructor(public url: string) {
    FakeSocket.all.push(this);
  }
  send(text: string) {
    this.sent.push(JSON.parse(text));
  }
  close() {
    this.readyState = 3;
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  deliver(msg: unknown) {
    act(() => this.onmessage?.({ data: JSON.stringify(msg) }));
  }
}

function state(over: Partial<StateMsg> = {}): StateMsg {
  return {
    type: "state", tableId: "t1", matchId: "m1", seat: 0, hand: ["3S", "3D", "9H", "QS", "SJ", "BJ"], phase: "play",
    pending: [0], turn: 0, levels: ["2", "5"], handLevel: "2", trick: { leader: 0, top: null },
    lastPlays: [null, null, null, null], finished: [], cardsLeft: [6, 27, 27, 27], winner: null, lastFinished: null,
    tribute: null, timeout: null, handNumber: 1, plays: 0, clockSeconds: 30, clockMsLeft: 30000, timeoutSeq: 0,
    version: 1, names: ["Mei", null, null, null], kinds: ["open", "bot", "bot", "bot"], topReading: null,
    ...over,
  };
}

function show(path: string) {
  window.history.pushState({}, "", path);
  return render(
    <LangProvider>
      <App />
    </LangProvider>,
  );
}

beforeEach(() => {
  FakeSocket.all = [];
  vi.stubGlobal("WebSocket", FakeSocket);
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const pressed = (name: string) => screen.getByRole("button", { name }).getAttribute("aria-pressed");

/** Signs this browser in, with a server that knows the account and has no invitations. */
function signedIn(over: Record<string, () => Response> = {}) {
  setAuth({ token: "tok", userId: "u1" });
  const fetchMock = vi.fn(async (path: string, init: RequestInit = {}) => {
    const key = (init.method ?? "GET") + " " + path;
    if (over[key]) return over[key]();
    if (key === "GET /api/users/u1") return new Response(JSON.stringify({ userId: "u1", displayName: "Mei", rating: 1500 }));
    return new Response("[]");
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("the home page (R20)", () => {
  it("starts a table with three bots for a signed-in person and opens the table page", async () => {
    const go = vi.spyOn(nav, "go").mockImplementation(() => {});
    const fetchMock = signedIn({
      "POST /api/bot-tables": () => new Response(JSON.stringify({ tableId: "t9", seatToken: "s/1" }), { status: 201 }),
    });
    show("/");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Start a table with three bots" })));
    expect(fetchMock).toHaveBeenCalledWith("/api/bot-tables", expect.objectContaining({ method: "POST" }));
    expect(go).toHaveBeenCalledWith("/play/t9?token=s%2F1");
    expect(screen.getByRole("link", { name: "About" }).getAttribute("href")).toBe("/about");
  });

  it("says so when the table can't be started", async () => {
    signedIn({ "POST /api/bot-tables": () => new Response("{}", { status: 500 }) });
    show("/");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Start a table with three bots" })));
    expect(screen.getByText("Could not start a table. Try again.")).toBeTruthy();
  });
});

describe("the language button (R28)", () => {
  it("switches the page and remembers the choice", () => {
    show("/about");
    expect(screen.getByRole("heading", { name: "About Guandan" })).toBeTruthy();
    expect(document.documentElement.lang).toBe("en");
    fireEvent.click(screen.getByRole("button", { name: "中文" }));
    expect(screen.getByRole("heading", { name: "关于掼蛋" })).toBeTruthy();
    expect(document.documentElement.lang).toBe("zh-CN");
    expect(localStorage.getItem("guandan.lang")).toBe("zh");
    cleanup();
    signedIn();
    show("/");
    expect(screen.getByRole("button", { name: "和三个机器人开一桌" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "English" }));
    expect(screen.getByRole("button", { name: "Start a table with three bots" })).toBeTruthy();
  });
});

describe("the table page", () => {
  function openTable(first: Partial<StateMsg> = {}) {
    show("/play/t1?token=tok");
    expect(screen.getByText("Connecting…")).toBeTruthy();
    const ws = FakeSocket.all[0];
    expect(ws.url).toContain("/ws?token=tok");
    act(() => ws.open());
    ws.deliver(state(first));
    return ws;
  }

  it("shows the hand, the seats, the levels, the turn and the time left (R21)", () => {
    openTable();
    const hand = screen.getByRole("region", { name: "your hand" });
    expect(within(hand).getAllByRole("button")).toHaveLength(6);
    for (const name of ["you", "partner", "next opponent", "previous opponent"]) expect(screen.getByRole("region", { name })).toBeTruthy();
    expect(screen.getByRole("status", { name: "levels" }).textContent).toBe("Your team: 2. Other team: 5.");
    expect(screen.getByRole("status", { name: "turn" }).textContent).toBe("Your turn");
    expect(screen.getByRole("timer", { name: "time left" }).textContent).toBe("30");
    expect(screen.getByRole("region", { name: "you" }).textContent).toContain("6 cards");
    expect(screen.getByRole("region", { name: "partner" }).textContent).toContain("27 cards");
  });

  it("selects cards and plays them; Hint selects a legal play", () => {
    const ws = openTable();
    fireEvent.click(screen.getByRole("button", { name: "3 of spades" }));
    expect(pressed("3 of spades")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "3 of spades" }));
    expect(pressed("3 of spades")).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: "Hint" }));
    expect(pressed("3 of spades")).toBe("true");
    expect(pressed("3 of diamonds")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    expect(ws.sent).toEqual([{ type: "play", cards: ["3S", "3D"] }]);
    expect((screen.getByRole("button", { name: "Pass" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("follows: passes, shows the other seats' plays, and says when Hint finds nothing", () => {
    const ws = openTable({
      trick: { leader: 3, top: { seat: 3, cards: ["BJ", "BJ"] } },
      lastPlays: [null, "pass", null, { cards: ["BJ", "BJ"] }],
      topReading: { type: "pair", value: 17, size: 2 },
    });
    expect(screen.getByRole("region", { name: "previous opponent" }).textContent).toContain("big joker");
    expect(screen.getByRole("region", { name: "next opponent" }).textContent).toContain("Pass");
    fireEvent.click(screen.getByRole("button", { name: "Hint" }));
    expect(screen.getByText("No play beats the cards on the table.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Pass" }));
    expect(ws.sent).toEqual([{ type: "pass" }]);
    ws.deliver({ type: "error", code: "illegal", message: "That play doesn't beat the play on the table." });
    expect(screen.getByText("That play doesn't beat the play on the table.")).toBeTruthy();
  });

  it("gives a tribute card with Play, and disables the cards that may not go (R22)", () => {
    const ws = openTable({
      phase: "tribute", pending: [0], turn: null, handNumber: 2, lastFinished: [2, 1, 3, 0],
      tribute: { givers: [0], refused: false, exchanges: [] },
    });
    const status = screen.getByRole("status", { name: "tribute" });
    expect(status.textContent).toBe("You give a card to partner. Give your highest card.");
    expect((screen.getByRole("button", { name: "3 of spades" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole("region", { name: "you" }).textContent).toContain("4th");
    fireEvent.click(screen.getByRole("button", { name: "Hint" }));
    expect(pressed("big joker")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    expect(ws.sent).toEqual([{ type: "tribute", card: "BJ" }]);

    ws.deliver(state({
      phase: "returnTribute", pending: [2], turn: null, handNumber: 2, lastFinished: [2, 1, 3, 0], version: 2,
      hand: ["3S", "3D", "9H", "QS", "SJ"], cardsLeft: [5, 27, 28, 27],
      tribute: { givers: [0], refused: false, exchanges: [{ from: 0, to: 2, card: "BJ", returned: null }] },
    }));
    expect(screen.getByRole("region", { name: "you" }).textContent).toContain("big joker");
    expect(screen.getByRole("status", { name: "turn" }).textContent).toBe("Tribute");
  });

  it("returns a card with Play and marks the card received (R22)", () => {
    const ws = openTable({
      phase: "returnTribute", pending: [0], turn: null, handNumber: 2, lastFinished: [0, 1, 2, 3],
      tribute: { givers: [3], refused: false, exchanges: [{ from: 3, to: 0, card: "BJ", returned: null }] },
    });
    expect(screen.getByRole("button", { name: "big joker" }).className).toContain("received");
    expect((screen.getByRole("button", { name: "queen of spades" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "9 of hearts" }));
    fireEvent.click(screen.getByRole("button", { name: "3 of spades" }));
    expect(pressed("9 of hearts")).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    expect(ws.sent).toEqual([{ type: "returnTribute", card: "3S" }]);
    // The status stays after the hand ends.
    ws.deliver(state({ phase: "handOver", pending: [], turn: null, handNumber: 2, finished: [1, 3, 0, 2], version: 3 }));
    expect(screen.getByRole("status", { name: "tribute" }).textContent).toContain("Previous opponent gave you the big joker.");
    expect(screen.getByRole("status", { name: "turn" }).textContent).toBe("Hand over");
  });

  it("shows the warning when time runs out, and keeps it while the table waits for a leader (R21)", () => {
    vi.useFakeTimers({ toFake: ["setInterval", "setTimeout", "Date"] });
    const ws = openTable({ timeout: { seat: 0, action: "wait" }, timeoutSeq: 1, clockMsLeft: 0 });
    expect(screen.getByRole("alert").textContent).toBe("Time is up: the table is waiting for you to lead.");
    expect(screen.getByRole("timer", { name: "time left" }).textContent).toBe("0");
    act(() => vi.advanceTimersByTime(65000));
    expect(screen.getByRole("alert").textContent).toBe("Time is up: the table is waiting for you to lead.");
    ws.deliver(state({ turn: 1, pending: [1], timeout: { seat: 1, action: "pass" }, timeoutSeq: 2, version: 3 }));
    expect(screen.getByRole("alert").textContent).toBe("Time is up: next opponent passed.");
    act(() => vi.advanceTimersByTime(5000));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says when the match is over", () => {
    openTable({ phase: "matchOver", pending: [], turn: null, winner: 0, finished: [0, 2, 1, 3] });
    expect(screen.getByRole("status", { name: "turn" }).textContent).toBe("Match over");
    expect(screen.getByText("Your team won the match.")).toBeTruthy();
  });

  it("reconnects after the connection closes, and gives up on an unknown table", () => {
    vi.useFakeTimers({ toFake: ["setInterval", "setTimeout", "Date"] });
    const ws = openTable();
    act(() => ws.onclose?.({ code: 1006 }));
    act(() => vi.advanceTimersByTime(1100));
    expect(FakeSocket.all).toHaveLength(2);
    act(() => FakeSocket.all[1].onclose?.({ code: 4004 }));
    expect(screen.getByText("This table can't be found. Start a new one from the home page.")).toBeTruthy();
  });

  it("waits longer after each failed try, with a random part, but never more than 5 seconds (R46, R67)", () => {
    vi.useFakeTimers({ toFake: ["setInterval", "setTimeout", "Date"] });
    vi.spyOn(Math, "random").mockReturnValue(0.99);
    openTable();
    for (let i = 1; i <= 8; i++) {
      act(() => FakeSocket.all[i - 1].onclose?.({ code: 1006 }));
      act(() => vi.advanceTimersByTime(5000));
      expect(FakeSocket.all).toHaveLength(i + 1);
    }
  });

  it("stops at a seat taken by a newer connection, and says so (R70)", () => {
    vi.useFakeTimers({ toFake: ["setInterval", "setTimeout", "Date"] });
    const ws = openTable();
    act(() => ws.onclose?.({ code: 4001 }));
    act(() => vi.advanceTimersByTime(30000));
    expect(FakeSocket.all).toHaveLength(1);
    expect(screen.getByText("This seat is open in another window.")).toBeTruthy();
  });

  it("pings, and reconnects when it hears nothing for 40 seconds (R67, R72)", () => {
    vi.useFakeTimers({ toFake: ["setInterval", "setTimeout", "Date"] });
    const ws = openTable();
    act(() => vi.advanceTimersByTime(15500));
    expect(ws.sent).toContainEqual({ type: "ping" });
    ws.deliver({ type: "pong" });
    act(() => vi.advanceTimersByTime(30000));
    expect(ws.readyState).toBe(1);
    act(() => vi.advanceTimersByTime(11000));
    expect(ws.readyState).toBe(3);
    act(() => ws.onclose?.({ code: 1006 }));
    act(() => vi.advanceTimersByTime(5000));
    expect(FakeSocket.all).toHaveLength(2);
  });
});

// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, act, cleanup } from "@testing-library/react";
import { App } from "../../src/web/App.js";
import { LangProvider } from "../../src/web/lang.js";
import { nav } from "../../src/web/lib/nav.js";
import { setAuth } from "../../src/web/lib/auth.js";
import { voice } from "../../src/web/lib/voice.js";
import { installFakeVoice, removeFakeVoice, env } from "./fake-voice.js";

type Handler = (body: Record<string, unknown>) => [number, unknown];

/** A stand-in for the server's HTTP interface; keeps the calls in order. */
function fakeServer(routes: Record<string, Handler>) {
  const calls: { key: string; body: Record<string, unknown> }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string, init: RequestInit = {}) => {
      const key = (init.method ?? "GET") + " " + path;
      const body = init.body ? JSON.parse(String(init.body)) : {};
      calls.push({ key, body });
      if (key === "GET /api/config") return new Response(JSON.stringify({ email: false, turnstileSiteKey: null }));
      if (key === "GET /api/users/u1") return new Response(JSON.stringify({ userId: "u1", displayName: "Mei", rating: 1500 }));
      if (key === "GET /api/invitations") return new Response("[]");
      const handler = routes[key];
      if (!handler) return new Response(JSON.stringify({ error: "notFound" }), { status: 404 });
      const [status, data] = handler(body);
      return new Response(JSON.stringify(data), { status });
    }),
  );
  return calls;
}

function show(path: string) {
  window.history.pushState({}, "", path);
  return render(
    <LangProvider>
      <App />
    </LangProvider>,
  );
}

const settle = () =>
  act(async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
    await new Promise((r) => setTimeout(r, 0));
  });

let go: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  setAuth({ token: "tok", userId: "u1" });
  go = vi.spyOn(nav, "go").mockImplementation(() => {});
});
afterEach(() => {
  voice.stop();
  cleanup();
  removeFakeVoice();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const box = () => screen.getByRole("checkbox", { name: "Room voice" }) as HTMLInputElement;
const alertText = () => screen.getByRole("alert").textContent ?? "";

describe("creating a private table with room voice (R54, R55)", () => {
  it("the box is checked at first; the microphone is asked for before the table is made", async () => {
    installFakeVoice();
    const calls = fakeServer({ "POST /api/tables": () => [201, { tableId: "t2", seat: 0, seatToken: "s2" }] });
    show("/");
    await settle();
    expect(box().checked).toBe(true);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Create private table" })));
    await settle();
    expect(env.getUserMedia).toHaveBeenCalledTimes(1);
    expect(calls.find((c) => c.key === "POST /api/tables")!.body).toEqual({ private: true, roomVoice: true });
    expect(go).toHaveBeenCalledWith("/tables/t2");
    expect(voice.snapshot()).toMatchObject({ tableId: "t2", status: "on", muted: false, volume: 100 });
    expect(env.sockets[0].url).toContain("/voice?token=s2");
  });

  it("a person who refuses the microphone gets no table, an alert, and can try again", async () => {
    installFakeVoice({ deny: true });
    const calls = fakeServer({ "POST /api/tables": () => [201, { tableId: "t2", seat: 0, seatToken: "s2" }] });
    show("/");
    await settle();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Create private table" })));
    await settle();
    expect(alertText()).toMatch(/^Room voice needs the microphone/);
    expect(calls.some((c) => c.key === "POST /api/tables")).toBe(false);
    expect(go).not.toHaveBeenCalled();
    env.deny = false;
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Create private table" })));
    await settle();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(go).toHaveBeenCalledWith("/tables/t2");
  });

  it("a browser that can't send voice says so in the same alert", async () => {
    installFakeVoice({ noEncoder: true });
    fakeServer({});
    show("/");
    await settle();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Create private table" })));
    await settle();
    expect(alertText()).toMatch(/^Room voice needs the microphone/);
    expect(alertText()).toContain("browser");
  });

  it("without room voice, the microphone is never asked for", async () => {
    installFakeVoice();
    const calls = fakeServer({ "POST /api/tables": () => [201, { tableId: "t3", seat: 0, seatToken: "s3" }] });
    show("/");
    await settle();
    fireEvent.click(box());
    expect(box().checked).toBe(false);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Create private table" })));
    await settle();
    expect(env.getUserMedia).not.toHaveBeenCalled();
    expect(calls.find((c) => c.key === "POST /api/tables")!.body).toEqual({ private: true, roomVoice: false });
    expect(go).toHaveBeenCalledWith("/tables/t3");
  });

  it("gives the microphone up when the table can't be made", async () => {
    installFakeVoice();
    fakeServer({ "POST /api/tables": () => [500, { error: "internal" }] });
    show("/");
    await settle();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Create private table" })));
    await settle();
    expect(env.streams[0].tracks[0].stopped).toBe(true);
    expect(go).not.toHaveBeenCalled();
  });

  it("reads in Chinese (R28)", async () => {
    localStorage.setItem("guandan.lang", "zh");
    installFakeVoice({ deny: true });
    fakeServer({});
    show("/");
    await settle();
    expect((screen.getByRole("checkbox", { name: "房间语音" }) as HTMLInputElement).checked).toBe(true);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "创建私人牌桌" })));
    await settle();
    expect(alertText()).toMatch(/^房间语音需要麦克风/);
  });
});

const seats = (...s: [string, string | null][]) => s.map(([kind, name]) => ({ kind, userId: name ? "id-" + name : null, name }));

function lobby(over: Record<string, unknown> = {}) {
  return {
    tableId: "t1", matchId: "m1", private: true, started: false, roomVoice: true,
    seats: seats(["user", "Mei"], ["empty", null], ["empty", null], ["empty", null]),
    you: { seat: null as number | null, seatToken: null as string | null, creator: false, invited: true },
    ...over,
  };
}

describe("joining a table with room voice (R55, R57, R58)", () => {
  it("asks for the microphone before it takes the seat; a refusal takes no seat", async () => {
    installFakeVoice({ deny: true });
    let view = lobby();
    const calls = fakeServer({
      "GET /api/tables/t1": () => [200, view],
      "POST /api/tables/t1/join": () => {
        view = lobby({ seats: seats(["user", "Mei"], ["user", "Lan"], ["empty", null], ["empty", null]), you: { seat: 1, seatToken: "s1", creator: false, invited: true } });
        return [200, { seat: 1, seatToken: "s1" }];
      },
    });
    show("/tables/t1");
    await settle();
    expect(screen.queryByRole("button", { name: "Mute" })).toBeNull();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Join" })));
    await settle();
    expect(alertText()).toMatch(/^Room voice needs the microphone/);
    expect(calls.some((c) => c.key === "POST /api/tables/t1/join")).toBe(false);

    env.deny = false;
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Join" })));
    await settle();
    expect(calls.some((c) => c.key === "POST /api/tables/t1/join")).toBe(true);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(voice.snapshot()).toMatchObject({ tableId: "t1", status: "on" });
    expect(env.getUserMedia).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("button", { name: "Mute" }).getAttribute("aria-pressed")).toBe("false");
    const slider = screen.getByRole("slider", { name: "Room volume" }) as HTMLInputElement;
    expect([slider.min, slider.max, slider.step, slider.value]).toEqual(["0", "100", "1", "100"]);
  });

  it("Mute is pressed while the microphone is off; the slider sets the room volume", async () => {
    installFakeVoice();
    fakeServer({ "GET /api/tables/t1": () => [200, lobby({ you: { seat: 0, seatToken: "s0", creator: true, invited: false } })] });
    show("/tables/t1");
    await settle();
    // A seated person whose page has no voice yet (after a reload) gets it at once.
    expect(voice.snapshot()).toMatchObject({ tableId: "t1", status: "on" });
    const mute = screen.getByRole("button", { name: "Mute" });
    fireEvent.click(mute);
    expect(mute.getAttribute("aria-pressed")).toBe("true");
    expect(env.streams[0].tracks[0].enabled).toBe(false);
    fireEvent.click(mute);
    expect(mute.getAttribute("aria-pressed")).toBe("false");
    fireEvent.change(screen.getByRole("slider", { name: "Room volume" }), { target: { value: "50" } });
    expect(voice.snapshot().volume).toBe(50);
    expect(env.contexts[0].gains[0].gain.value).toBe(0.5);
  });

  it("a seated person whose browser refuses after a reload sees the alert and can try again", async () => {
    installFakeVoice({ deny: true });
    fakeServer({ "GET /api/tables/t1": () => [200, lobby({ you: { seat: 0, seatToken: "s0", creator: true, invited: false } })] });
    show("/tables/t1");
    await settle();
    expect(alertText()).toMatch(/^Room voice needs the microphone/);
    env.deny = false;
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Try again" })));
    await settle();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(voice.snapshot().status).toBe("on");
  });

  it("a table without room voice never asks for the microphone and has no voice controls", async () => {
    installFakeVoice();
    const calls = fakeServer({
      "GET /api/tables/t1": () => [200, lobby({ roomVoice: false })],
      "POST /api/tables/t1/join": () => [200, { seat: 1, seatToken: "s1" }],
    });
    show("/tables/t1");
    await settle();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Join" })));
    await settle();
    expect(calls.some((c) => c.key === "POST /api/tables/t1/join")).toBe(true);
    expect(env.getUserMedia).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Mute" })).toBeNull();
    expect(screen.queryByRole("slider")).toBeNull();
  });

  it("reads in Chinese (R28)", async () => {
    localStorage.setItem("guandan.lang", "zh");
    installFakeVoice();
    fakeServer({ "GET /api/tables/t1": () => [200, lobby({ you: { seat: 0, seatToken: "s0", creator: true, invited: false } })] });
    show("/tables/t1");
    await settle();
    expect(screen.getByRole("button", { name: "静音" })).toBeTruthy();
    expect(screen.getByRole("slider", { name: "房间音量" })).toBeTruthy();
  });
});

describe("room voice on the table page (R56 to R58, R60)", () => {
  class SeatSocket {
    static all: SeatSocket[] = [];
    static OPEN = 1;
    readyState = 0;
    onmessage: ((ev: { data: string }) => void) | null = null;
    onclose: ((ev: { code: number }) => void) | null = null;
    onopen: (() => void) | null = null;
    binaryType = "blob";
    constructor(public url: string) {
      SeatSocket.all.push(this);
    }
    send() {}
    close() {
      this.readyState = 3;
    }
  }

  /** The seat protocol's socket gets a state; the voice socket is the fake of fake-voice.ts. */
  function openTable(roomVoice: boolean) {
    const FakeVoiceSocket = globalThis.WebSocket;
    vi.stubGlobal(
      "WebSocket",
      new Proxy(FakeVoiceSocket, {
        construct(target, args: [string]) {
          return args[0].includes("/voice") ? new target(...args) : new SeatSocket(args[0]);
        },
      }),
    );
    show("/play/t1?token=s0");
    const ws = SeatSocket.all[SeatSocket.all.length - 1];
    act(() =>
      ws.onmessage?.({
        data: JSON.stringify({
          type: "state", tableId: "t1", matchId: "m1", seat: 0, hand: ["3S"], phase: "play", pending: [0], turn: 0,
          levels: ["2", "2"], handLevel: "2", trick: { leader: 0, top: null }, lastPlays: [null, null, null, null],
          finished: [], cardsLeft: [1, 27, 27, 27], winner: null, lastFinished: null, tribute: null, timeout: null,
          handNumber: 1, plays: 0, clockSeconds: 30, clockMsLeft: 30000, timeoutSeq: 0, version: 1,
          names: ["Mei", "Lan", null, null], kinds: ["open", "open", "bot", "model"], topReading: null, roomVoice,
        }),
      }),
    );
  }

  beforeEach(() => {
    SeatSocket.all = [];
  });

  it("muting and the volume carry over from the private table's page, on the same session", async () => {
    installFakeVoice();
    expect(await voice.prepare()).toBe("ok");
    await voice.attach("t1", "s0", { fresh: true });
    voice.setMuted(true);
    voice.setVolume(40);
    openTable(true);
    await settle();
    expect(env.getUserMedia).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Mute" }).getAttribute("aria-pressed")).toBe("true");
    expect((screen.getByRole("slider", { name: "Room volume" }) as HTMLInputElement).value).toBe("40");
    fireEvent.click(screen.getByRole("button", { name: "Mute" }));
    expect(voice.snapshot().muted).toBe(false);
  });

  it("a table without room voice has no controls and asks for nothing", async () => {
    installFakeVoice();
    openTable(false);
    await settle();
    expect(screen.queryByRole("button", { name: "Mute" })).toBeNull();
    expect(screen.queryByRole("slider")).toBeNull();
    expect(env.getUserMedia).not.toHaveBeenCalled();
  });

  it("after a reload of the table page, the voice starts again with the same choices", async () => {
    installFakeVoice();
    sessionStorage.setItem("guandan.voice.t1", JSON.stringify({ muted: true, volume: 20 }));
    openTable(true);
    await settle();
    expect(env.getUserMedia).toHaveBeenCalledTimes(1);
    expect(voice.snapshot()).toMatchObject({ tableId: "t1", status: "on", muted: true, volume: 20 });
    expect(screen.getByRole("button", { name: "Mute" }).getAttribute("aria-pressed")).toBe("true");
  });
});

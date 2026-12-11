// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, act, cleanup, within } from "@testing-library/react";
import { App } from "../../src/web/App.js";
import { LangProvider } from "../../src/web/lang.js";
import { nav } from "../../src/web/lib/nav.js";
import { getAuth, setAuth } from "../../src/web/lib/auth.js";

type Handler = (body: Record<string, unknown>, headers: Record<string, string>) => [number, unknown];

/** A stand-in for the server: answers each "METHOD /path" with its handler, and keeps the calls. */
function fakeServer(routes: Record<string, Handler>, config = { email: false, turnstileSiteKey: null as string | null }) {
  const calls: { key: string; body: Record<string, unknown>; headers: Record<string, string> }[] = [];
  const fetchMock = vi.fn(async (path: string, init: RequestInit = {}) => {
    const key = (init.method ?? "GET") + " " + path;
    const body = init.body ? JSON.parse(String(init.body)) : {};
    const headers = (init.headers ?? {}) as Record<string, string>;
    calls.push({ key, body, headers });
    if (key === "GET /api/config") return new Response(JSON.stringify(config), { status: 200 });
    const handler = routes[key];
    if (!handler) return new Response(JSON.stringify({ error: "notFound" }), { status: 404 });
    const [status, data] = handler(body, headers);
    return new Response(JSON.stringify(data), { status });
  });
  vi.stubGlobal("fetch", fetchMock);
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

const settle = () => act(async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
  await new Promise((r) => setTimeout(r, 0));
});

const type = (name: string, value: string) => fireEvent.change(screen.getByRole("textbox", { name }), { target: { value } });

let go: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  localStorage.clear();
  go = vi.spyOn(nav, "go").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
  delete window.turnstile;
});

describe("the sign-up page (R36, R37)", () => {
  it("signs up without an email provider, then signs in and goes home", async () => {
    const calls = fakeServer({
      "POST /api/signup": () => [201, { userId: "u1" }],
      "POST /api/signin": () => [200, { token: "tok", userId: "u1" }],
    });
    show("/signup");
    await settle();
    expect(screen.queryByRole("button", { name: "Sign in" })).toBeNull();
    expect(screen.getByRole("link", { name: "Sign in" }).getAttribute("href")).toBe("/signin");
    type("Email", "mei@example.com");
    type("Password", "password-1");
    type("Display name", "Mei");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Sign up" })));
    await settle();
    expect(calls.find((c) => c.key === "POST /api/signup")!.body).toEqual({ email: "mei@example.com", password: "password-1", displayName: "Mei" });
    expect(getAuth()).toEqual({ token: "tok", userId: "u1" });
    expect(go).toHaveBeenCalledWith("/");
  });

  it("with an email provider, asks for the code and confirms it", async () => {
    const calls = fakeServer(
      {
        "POST /api/signup": () => [201, { userId: "u1" }],
        "POST /api/signup/confirm": (b) => (b.code === "123456" ? [200, { ok: true }] : [400, { error: "badCode" }]),
        "POST /api/signin": () => [200, { token: "tok", userId: "u1" }],
      },
      { email: true, turnstileSiteKey: null },
    );
    show("/signup");
    await settle();
    type("Email", "mei@example.com");
    type("Password", "password-1");
    type("Display name", "Mei");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Sign up" })));
    await settle();
    type("Code", "000000");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Confirm" })));
    await settle();
    expect(screen.getByText("The code is wrong, too old or already used.")).toBeTruthy();
    type("Code", "123456");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Confirm" })));
    await settle();
    expect(calls.filter((c) => c.key === "POST /api/signup/confirm")).toHaveLength(2);
    expect(go).toHaveBeenCalledWith("/");
  });

  it("says when the email is taken, and shows the page in Chinese", async () => {
    fakeServer({ "POST /api/signup": () => [409, { error: "taken" }] });
    show("/signup");
    await settle();
    type("Email", "mei@example.com");
    type("Password", "password-1");
    type("Display name", "Mei");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Sign up" })));
    await settle();
    expect(screen.getByText("An account with this email exists already.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "中文" }));
    for (const name of ["邮箱", "密码", "昵称"]) expect(screen.getByRole("textbox", { name })).toBeTruthy();
    expect(screen.getByRole("button", { name: "注册" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "登录" })).toBeTruthy();
    expect(screen.getByText("这个邮箱已经注册过了。")).toBeTruthy();
  });

  it("with Turnstile, shows the widget and sends its token", async () => {
    const rendered: Record<string, unknown>[] = [];
    window.turnstile = {
      render: (_el, opts) => {
        rendered.push(opts);
        return "w" + rendered.length;
      },
      remove: () => {},
    };
    const calls = fakeServer({ "POST /api/signup": () => [201, { userId: "u1" }] }, { email: false, turnstileSiteKey: "site-1" });
    show("/signup");
    await settle();
    expect(rendered[0].sitekey).toBe("site-1");
    const button = screen.getByRole("button", { name: "Sign up" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    act(() => (rendered[0].callback as (t: string) => void)("human-token"));
    type("Email", "mei@example.com");
    type("Password", "password-1");
    type("Display name", "Mei");
    await act(async () => fireEvent.click(button));
    await settle();
    expect(calls.find((c) => c.key === "POST /api/signup")!.body.turnstileToken).toBe("human-token");
    // With Turnstile, signing in needs a new check: the page says the account is ready.
    expect(screen.getByText("Your account is ready. Sign in to play.")).toBeTruthy();
  });
});

describe("the sign-in page (R36)", () => {
  it("signs in and goes to the page it came from", async () => {
    fakeServer(
      { "POST /api/signin": (b) => (b.password === "password-1" ? [200, { token: "tok", userId: "u1" }] : [401, { error: "badSignIn" }]) },
      { email: true, turnstileSiteKey: null },
    );
    show("/signin?next=/tables/t9");
    await settle();
    expect(screen.queryByRole("textbox", { name: "Display name" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Sign up" })).toBeNull();
    expect(screen.getByRole("link", { name: "Sign up" }).getAttribute("href")).toBe("/signup");
    expect(screen.getByRole("link", { name: "Forgot password?" }).getAttribute("href")).toBe("/forgot-password");
    type("Email", "mei@example.com");
    type("Password", "wrong-one");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Sign in" })));
    await settle();
    expect(screen.getByText("The email or the password is wrong.")).toBeTruthy();
    type("Password", "password-1");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Sign in" })));
    await settle();
    expect(go).toHaveBeenCalledWith("/tables/t9");
  });

  it("has no link to reset a password without an email provider, and never goes to another site", async () => {
    fakeServer({ "POST /api/signin": () => [200, { token: "tok", userId: "u1" }] });
    show("/signin?next=//evil.example");
    await settle();
    expect(screen.queryByRole("link", { name: "Forgot password?" })).toBeNull();
    type("Email", "mei@example.com");
    type("Password", "password-1");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Sign in" })));
    await settle();
    expect(go).toHaveBeenCalledWith("/");
  });
});

describe("the password reset page (R36, R37)", () => {
  it("sends a code, then resets the password with it", async () => {
    const calls = fakeServer(
      {
        "POST /api/password/forgot": () => [200, { ok: true }],
        "POST /api/password/reset": () => [200, { ok: true }],
      },
      { email: true, turnstileSiteKey: null },
    );
    show("/forgot-password");
    await settle();
    type("Email", "mei@example.com");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Send code" })));
    await settle();
    type("Code", "123456");
    type("New password", "password-9");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Reset password" })));
    await settle();
    expect(calls.find((c) => c.key === "POST /api/password/reset")!.body).toEqual({ email: "mei@example.com", code: "123456", password: "password-9" });
    expect(screen.getByText("Your password is reset. Sign in with the new password.")).toBeTruthy();
  });

  it("shows no form without an email provider", async () => {
    fakeServer({});
    show("/forgot-password");
    await settle();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("button", { name: "Send code" })).toBeNull();
    expect(screen.getByText("Password reset isn't available on this server.")).toBeTruthy();
  });
});

describe("the home page (R31, R44)", () => {
  it("signed out, has the links Sign in, Sign up and About", async () => {
    fakeServer({});
    show("/");
    await settle();
    expect(screen.getByRole("link", { name: "Sign in" }).getAttribute("href")).toBe("/signin");
    expect(screen.getByRole("link", { name: "Sign up" }).getAttribute("href")).toBe("/signup");
    expect(screen.getByRole("link", { name: "About" }).getAttribute("href")).toBe("/about");
    expect(screen.queryByRole("button", { name: "Start a table with three bots" })).toBeNull();
  });

  it("signed in, starts a table with three bots or a private table, and lists invitations as they come", async () => {
    vi.useFakeTimers({ toFake: ["setInterval"] });
    setAuth({ token: "tok", userId: "u1" });
    let invitations = [{ tableId: "t5", creatorId: "u2", creatorName: "Lan" }];
    const calls = fakeServer({
      "GET /api/users/u1": () => [200, { userId: "u1", displayName: "Mei", rating: 1516 }],
      "GET /api/invitations": () => [200, invitations],
      "POST /api/bot-tables": () => [201, { tableId: "t1", seat: 0, seatToken: "s1" }],
      "POST /api/tables": () => [201, { tableId: "t2", seat: 0, seatToken: "s2" }],
    });
    show("/");
    await settle();
    expect(screen.getByText("Mei")).toBeTruthy();
    const list = screen.getByRole("list", { name: "Invitations" });
    expect(within(list).getByRole("link").getAttribute("href")).toBe("/tables/t5");
    expect(within(list).getByRole("link").textContent).toContain("Lan");
    invitations = [];
    await act(async () => vi.advanceTimersByTime(5000));
    await settle();
    expect(within(screen.getByRole("list", { name: "Invitations" })).queryAllByRole("listitem")).toHaveLength(0);
    expect(calls.every((c) => c.key === "GET /api/config" || c.headers.authorization === "Bearer tok")).toBe(true);

    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Start a table with three bots" })));
    await settle();
    expect(go).toHaveBeenCalledWith("/play/t1?token=s1");
    cleanup();
    show("/");
    await settle();
    // Room voice is on unless unchecked (R54); without it, no microphone is asked for.
    fireEvent.click(screen.getByRole("checkbox", { name: "Room voice" }));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Create private table" })));
    await settle();
    expect(go).toHaveBeenCalledWith("/tables/t2");
    expect(calls.find((c) => c.key === "POST /api/tables")!.body).toEqual({ private: true, roomVoice: false });
  });

  it("signs out, and forgets a sign-in the server no longer accepts", async () => {
    setAuth({ token: "old", userId: "u1" });
    fakeServer({ "GET /api/users/u1": () => [401, { error: "unauthorized" }], "GET /api/invitations": () => [401, {}] });
    show("/");
    await settle();
    expect(screen.getByRole("link", { name: "Sign in" })).toBeTruthy();
    expect(getAuth()).toBeNull();
    cleanup();
    setAuth({ token: "tok", userId: "u1" });
    fakeServer({ "GET /api/users/u1": () => [200, { displayName: "Mei", rating: 1500 }], "GET /api/invitations": () => [200, []] });
    show("/");
    await settle();
    expect(screen.getByText("No invitations yet.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(getAuth()).toBeNull();
    expect(screen.getByRole("link", { name: "Sign up" })).toBeTruthy();
  });

  it("says so when a table can't be started", async () => {
    setAuth({ token: "tok", userId: "u1" });
    fakeServer({
      "GET /api/users/u1": () => [200, { displayName: "Mei", rating: 1500 }],
      "GET /api/invitations": () => [200, []],
      "POST /api/bot-tables": () => [500, { error: "internal" }],
    });
    show("/");
    await settle();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Start a table with three bots" })));
    await settle();
    expect(screen.getByText("Could not start a table. Try again.")).toBeTruthy();
  });
});

describe("the private table's page (R31, R32, R39)", () => {
  const seats = (...s: [string, string | null][]) => s.map(([kind, name]) => ({ kind, userId: name ? "id-" + name : null, name }));

  it("lets the creator invite, add an AI player and start; then moves to the table page", async () => {
    vi.useFakeTimers({ toFake: ["setInterval"] });
    setAuth({ token: "tok", userId: "u1" });
    let view = {
      tableId: "t1", private: true, started: false,
      seats: seats(["user", "Mei"], ["empty", null], ["empty", null], ["empty", null]),
      you: { seat: 0, seatToken: "s0", creator: true, invited: false },
    };
    const calls = fakeServer({
      "GET /api/tables/t1": () => [200, view],
      "POST /api/tables/t1/invite": (b) => (b.email === "lan@example.com" ? [200, { ok: true }] : [404, { error: "noAccount" }]),
      "POST /api/tables/t1/seats/1/ai": (b) => {
        view = { ...view, seats: seats(["user", "Mei"], [b.kind as string, null], ["empty", null], ["empty", null]) };
        return [200, { ok: true }];
      },
      "POST /api/tables/t1/start": () => {
        view = { ...view, started: true };
        return [200, { matchId: "m1" }];
      },
    });
    show("/tables/t1");
    await settle();
    const list = screen.getByRole("list", { name: "seats" });
    expect(within(list).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Mei (you)", "empty", "empty", "empty"]);
    expect((screen.getByRole("button", { name: "Start match" }) as HTMLButtonElement).disabled).toBe(true);

    type("Invite by email", "nobody@example.com");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Invite" })));
    await settle();
    expect(screen.getByText("No account has this email.")).toBeTruthy();
    type("Invite by email", "lan@example.com");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Invite" })));
    await settle();
    expect(screen.getByText("Invitation sent.")).toBeTruthy();

    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Add AI player" })));
    await settle();
    expect(calls.find((c) => c.key === "POST /api/tables/t1/seats/1/ai")!.body).toEqual({ kind: "model" });
    expect(within(screen.getByRole("list", { name: "seats" })).getAllByRole("listitem")[1].textContent).toBe("AI player");

    view = { ...view, seats: seats(["user", "Mei"], ["model", null], ["bot", null], ["user", "Lan"]) };
    // The page asks for the table again by itself.
    await act(async () => vi.advanceTimersByTime(2000));
    await settle();
    expect(within(screen.getByRole("list", { name: "seats" })).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      "Mei (you)", "AI player", "bot", "Lan",
    ]);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Start match" })));
    await settle();
    expect(go).toHaveBeenCalledWith("/play/t1?token=s0");
  });

  it("lets an invited player join, in Chinese too", async () => {
    setAuth({ token: "tok", userId: "u2" });
    localStorage.setItem("guandan.lang", "zh");
    let view = {
      tableId: "t1", private: true, started: false,
      seats: seats(["user", "Mei"], ["empty", null], ["model", null], ["empty", null]),
      you: { seat: null as number | null, seatToken: null as string | null, creator: false, invited: true },
    };
    fakeServer({
      "GET /api/tables/t1": () => [200, view],
      "POST /api/tables/t1/join": () => {
        view = { ...view, seats: seats(["user", "Mei"], ["user", "Lan"], ["model", null], ["empty", null]), you: { seat: 1, seatToken: "s1", creator: false, invited: true } };
        return [200, { seat: 1, seatToken: "s1" }];
      },
    });
    show("/tables/t1");
    await settle();
    const list = screen.getByRole("list", { name: "座位" });
    expect(within(list).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Mei", "空位", "AI玩家", "空位"]);
    expect(screen.queryByRole("button", { name: "开始比赛" })).toBeNull();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "加入" })));
    await settle();
    expect(screen.queryByRole("button", { name: "加入" })).toBeNull();
    expect(screen.getByText("等待创建者开始比赛。")).toBeTruthy();
  });

  it("asks a signed-out visitor to sign in, and tells a stranger they aren't invited", async () => {
    fakeServer({ "GET /api/tables/t1": () => [403, { error: "notInvited" }] });
    show("/tables/t1");
    await settle();
    expect(screen.getByRole("link", { name: "Sign in" }).getAttribute("href")).toBe("/signin?next=%2Ftables%2Ft1");
    cleanup();
    setAuth({ token: "tok", userId: "u3" });
    show("/tables/t1");
    await settle();
    expect(screen.getByText("You aren't invited to this table.")).toBeTruthy();
  });

  it("with an email provider and Turnstile, the creator's invitations carry a new token each", async () => {
    setAuth({ token: "tok", userId: "u1" });
    const rendered: Record<string, unknown>[] = [];
    window.turnstile = { render: (_el, opts) => (rendered.push(opts), "w"), remove: () => {} };
    const view = {
      tableId: "t1", private: true, started: false,
      seats: seats(["user", "Mei"], ["empty", null], ["empty", null], ["empty", null]),
      you: { seat: 0, seatToken: "s0", creator: true, invited: false },
    };
    const calls = fakeServer(
      { "GET /api/tables/t1": () => [200, view], "POST /api/tables/t1/invite": () => [200, { ok: true }] },
      { email: true, turnstileSiteKey: "site-1" },
    );
    show("/tables/t1");
    await settle();
    expect(rendered).toHaveLength(1);
    act(() => (rendered[0].callback as (t: string) => void)("tok-1"));
    type("Invite by email", "lan@example.com");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Invite" })));
    await settle();
    expect(calls.find((c) => c.key === "POST /api/tables/t1/invite")!.body).toEqual({ email: "lan@example.com", turnstileToken: "tok-1" });
    expect(rendered).toHaveLength(2);
  });
});

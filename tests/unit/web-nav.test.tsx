// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, act, cleanup } from "@testing-library/react";
import { App } from "../../src/web/App.js";
import { LangProvider } from "../../src/web/lang.js";
import { nav } from "../../src/web/lib/nav.js";
import { voice } from "../../src/web/lib/voice.js";

function show(path: string) {
  window.history.pushState({}, "", path);
  return render(
    <LangProvider>
      <App />
    </LangProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("moving between the product's pages", () => {
  it("changes the page without loading it again, so the room's voice and sound go on (R56, R60)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("[]")));
    show("/");
    act(() => nav.go("/about"));
    expect(window.location.pathname).toBe("/about");
    // jsdom can't load pages: the new page shows only when the app changes it itself.
    expect(screen.getByRole("heading", { name: "About Guandan" })).toBeTruthy();
    // The browser's back button shows the page before.
    await act(async () => {
      window.history.back();
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(window.location.pathname).toBe("/");
    expect(screen.queryByRole("heading", { name: "About Guandan" })).toBeNull();
  });

  it("the room's voice stops when the person leaves the table's pages, and goes on from one to the other", () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("[]")));
    vi.stubGlobal("WebSocket", class { close() {} });
    const stop = vi.spyOn(voice, "stop");
    vi.spyOn(voice, "tableId", "get").mockReturnValue("t1");
    show("/tables/t1");
    act(() => nav.go("/play/t1?token=s1"));
    expect(stop).not.toHaveBeenCalled();
    act(() => nav.go("/"));
    expect(stop).toHaveBeenCalled();
  });
});

import { useEffect, useRef } from "react";

interface TurnstileApi {
  render(el: HTMLElement, opts: Record<string, unknown>): string;
  remove(id: string): void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const SCRIPT = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
let loading: Promise<void> | null = null;

function loadScript(): Promise<void> {
  if (window.turnstile) return Promise.resolve();
  loading ??= new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = SCRIPT;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => {
      loading = null;
      reject(new Error("Turnstile didn't load"));
    };
    document.head.appendChild(s);
  });
  return loading;
}

/**
 * Cloudflare Turnstile's widget, the check that the visitor is a person (R38). It hands its token up; give the widget
 * a new `key` after each use, since a token works once.
 */
export function Turnstile({ siteKey, onToken }: { siteKey: string; onToken: (token: string | null) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const handler = useRef(onToken);
  handler.current = onToken;
  useEffect(() => {
    let id: string | undefined;
    let live = true;
    loadScript()
      .then(() => {
        if (!live || !box.current || !window.turnstile) return;
        id = window.turnstile.render(box.current, {
          sitekey: siteKey,
          callback: (token: string) => handler.current(token),
          "expired-callback": () => handler.current(null),
          "error-callback": () => handler.current(null),
        });
      })
      .catch(() => handler.current(null));
    return () => {
      live = false;
      if (id !== undefined) window.turnstile?.remove(id);
    };
  }, [siteKey]);
  return <div ref={box} className="turnstile" />;
}

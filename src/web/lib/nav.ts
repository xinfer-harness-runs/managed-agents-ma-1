const EVENT = "guandan:navigate";

/** Page navigation, kept apart so tests can watch it. */
export const nav = {
  /**
   * Goes to another page of the product without loading it again, so the room's voice, its microphone and its
   * sound go on from the private table's page to the table page (R56, R60).
   */
  go(url: string) {
    window.history.pushState({}, "", url);
    window.dispatchEvent(new Event(EVENT));
  },
};

/** Calls `fn` whenever the page's address changes: through nav.go, or the browser's back and forward buttons. */
export function onNavigate(fn: () => void): () => void {
  window.addEventListener(EVENT, fn);
  window.addEventListener("popstate", fn);
  return () => {
    window.removeEventListener(EVENT, fn);
    window.removeEventListener("popstate", fn);
  };
}

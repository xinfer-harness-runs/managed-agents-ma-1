import { useEffect, useState } from "react";
import { useLang } from "./lang.js";
import { t, type Key } from "./lib/i18n.js";
import { api, clearAuth, getAuth } from "./lib/auth.js";
import { errorKey } from "./lib/errors.js";
import { nav } from "./lib/nav.js";
import { voice } from "./lib/voice.js";
import { MicAlert, micProblemKey } from "./VoiceControls.js";

interface Invitation {
  tableId: string;
  creatorId: string;
  creatorName: string;
}

/** R44: the list of invitations is asked for again this often. */
export const INVITATIONS_POLL_MS = 5000;

function SignedOut() {
  const { lang } = useLang();
  return (
    <main className="page home">
      <h1>{t(lang, "title")}</h1>
      <p>{t(lang, "tagline")}</p>
      <p>{t(lang, "signedOutHome")}</p>
      <nav className="links">
        <a href="/signin">{t(lang, "signIn")}</a>
        <a href="/signup">{t(lang, "signUp")}</a>
        <a href="/about">{t(lang, "about")}</a>
      </nav>
    </main>
  );
}

/** The home page (R20, R31, R44): signed out, links to sign in and up; signed in, tables and invitations. */
export function Home() {
  const { lang } = useLang();
  const [auth, setAuthState] = useState(getAuth);
  const [me, setMe] = useState<{ displayName: string; rating: number } | null>(null);
  const [invitations, setInvitations] = useState<Invitation[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Key | null>(null);
  const [roomVoice, setRoomVoice] = useState(true);
  const [micProblem, setMicProblem] = useState<Key | null>(null);

  useEffect(() => {
    if (!auth) return;
    let live = true;
    const signedOut = () => live && setAuthState(null);
    api("GET", "/api/users/" + encodeURIComponent(auth.userId)).then((r) => {
      if (r.status === 401) signedOut();
      else if (r.status === 200 && live) setMe(r.data);
    });
    const load = () =>
      api("GET", "/api/invitations").then((r) => {
        if (r.status === 401) signedOut();
        else if (r.status === 200 && live) setInvitations(r.data);
      });
    void load();
    const id = setInterval(load, INVITATIONS_POLL_MS);
    return () => {
      live = false;
      clearInterval(id);
    };
  }, [auth]);

  if (!auth) return <SignedOut />;

  type Created = { tableId: string; seatToken: string };
  async function start(path: string, body: unknown, to: (data: Created) => string, created?: (data: Created) => void) {
    setBusy(true);
    setError(null);
    const r = await api("POST", path, body);
    if (r.status === 201) {
      created?.(r.data);
      return nav.go(to(r.data));
    }
    voice.release();
    if (r.status === 401) return setAuthState(null);
    setError(r.status === 0 ? "startFailed" : errorKey(r) === "errGeneric" ? "startFailed" : errorKey(r));
    setBusy(false);
  }

  const playUrl = (d: { tableId: string; seatToken: string }) =>
    "/play/" + encodeURIComponent(d.tableId) + "?token=" + encodeURIComponent(d.seatToken);
  const lobbyUrl = (d: { tableId: string }) => "/tables/" + encodeURIComponent(d.tableId);

  /** R55: with room voice, the microphone first; a refusal makes no table. */
  async function createPrivate() {
    setMicProblem(null);
    if (roomVoice) {
      const mic = await voice.prepare();
      if (mic !== "ok") return setMicProblem(micProblemKey(mic));
    }
    await start("/api/tables", { private: true, roomVoice }, lobbyUrl, (d) => {
      if (roomVoice) void voice.attach(d.tableId, d.seatToken, { fresh: true });
    });
  }

  function signOut() {
    clearAuth();
    setAuthState(null);
  }

  return (
    <main className="page home">
      <h1>{t(lang, "title")}</h1>
      <p className="account">
        {me && (
          <>
            {t(lang, "signedInAs")} <strong>{me.displayName}</strong> · {t(lang, "rating")} {me.rating}
          </>
        )}{" "}
        <button type="button" className="link-button" onClick={signOut}>
          {t(lang, "signOut")}
        </button>
      </p>
      <div className="actions">
        <button type="button" disabled={busy} onClick={() => start("/api/bot-tables", {}, playUrl)}>
          {t(lang, "startTable")}
        </button>
        <button type="button" disabled={busy} onClick={createPrivate}>
          {t(lang, "createPrivate")}
        </button>
        <label className="check">
          <input type="checkbox" checked={roomVoice} onChange={(e) => setRoomVoice(e.target.checked)} />
          {t(lang, "roomVoice")}
        </label>
      </div>
      {micProblem && <MicAlert problem={micProblem} />}
      {busy && <p>{t(lang, "starting")}</p>}
      {error && <p className="error">{t(lang, error)}</p>}
      <section className="invitations">
        <h2 id="invitations-heading">{t(lang, "invitations")}</h2>
        <ul aria-label={t(lang, "invitations")}>
          {(invitations ?? []).map((i) => (
            <li key={i.tableId}>
              <a href={lobbyUrl(i)}>
                {t(lang, "invitedBy")}: {i.creatorName}
              </a>
            </li>
          ))}
        </ul>
        {invitations && invitations.length === 0 && <p className="note">{t(lang, "noInvitations")}</p>}
      </section>
      <p>
        <a href="/about">{t(lang, "about")}</a>
      </p>
    </main>
  );
}

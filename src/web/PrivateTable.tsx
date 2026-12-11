import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useLang } from "./lang.js";
import { t, type Key } from "./lib/i18n.js";
import { api, getAuth } from "./lib/auth.js";
import { errorKey } from "./lib/errors.js";
import { useConfig } from "./lib/config.js";
import { nav } from "./lib/nav.js";
import { Turnstile } from "./Turnstile.js";
import { voice } from "./lib/voice.js";
import { MicAlert, VoiceControls, micProblemKey } from "./VoiceControls.js";

interface SeatView {
  kind: "user" | "bot" | "model" | "empty";
  userId: string | null;
  name: string | null;
}

interface TableView {
  tableId: string;
  private: boolean;
  started: boolean;
  roomVoice?: boolean;
  seats: SeatView[];
  you: { seat: number | null; seatToken: string | null; creator: boolean; invited: boolean };
}

/** The private table's page is asked for again this often, so it follows joins and the start. */
export const TABLE_POLL_MS = 2000;

/** The page /tables/<id>: a private table before its match starts (R31, R32, R39). */
export function PrivateTable({ tableId }: { tableId: string }) {
  const { lang } = useLang();
  const config = useConfig();
  const auth = getAuth();
  const [view, setView] = useState<TableView | null>(null);
  const [problem, setProblem] = useState<Key | null>(null);
  const [message, setMessage] = useState<Key | null>(null);
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [human, setHuman] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const [micProblem, setMicProblem] = useState<Key | null>(null);

  const load = useCallback(async () => {
    const r = await api("GET", "/api/tables/" + encodeURIComponent(tableId));
    if (r.status === 200) {
      setView(r.data);
      setProblem(null);
    } else if (r.status === 401) {
      setProblem("signInFirst");
    } else if (r.status === 403 || r.status === 404) {
      setProblem(errorKey(r));
    }
  }, [tableId]);

  useEffect(() => {
    if (!auth) return;
    void load();
    const id = setInterval(load, TABLE_POLL_MS);
    return () => clearInterval(id);
  }, [load]);

  // When the match starts, each player's page moves to the table page.
  useEffect(() => {
    if (view?.started && view.you.seatToken) {
      nav.go("/play/" + encodeURIComponent(tableId) + "?token=" + encodeURIComponent(view.you.seatToken));
    }
  }, [view?.started, view?.you.seatToken]);

  if (!auth || problem === "signInFirst") {
    return (
      <main className="page lobby">
        <p>{t(lang, "signInFirst")}</p>
        <a href={"/signin?next=" + encodeURIComponent("/tables/" + tableId)}>{t(lang, "signIn")}</a>
      </main>
    );
  }
  if (problem) {
    return (
      <main className="page lobby">
        <p>{t(lang, problem)}</p>
        <a href="/">{t(lang, "home")}</a>
      </main>
    );
  }
  if (!view) {
    return (
      <main className="page lobby">
        <p>{t(lang, "connecting")}</p>
      </main>
    );
  }

  async function act(method: string, path: string, body?: unknown, done?: Key) {
    setBusy(true);
    setMessage(null);
    const r = await api(method, "/api/tables/" + encodeURIComponent(tableId) + path, body);
    setMessage(r.status === 200 ? (done ?? null) : errorKey(r));
    await load();
    setBusy(false);
    return r.status === 200;
  }

  /** R55: at a table with room voice, the microphone first; a refusal takes no seat. */
  async function join() {
    setMicProblem(null);
    const withVoice = !!view!.roomVoice;
    if (withVoice) {
      const mic = await voice.prepare();
      if (mic !== "ok") return setMicProblem(micProblemKey(mic));
    }
    setBusy(true);
    setMessage(null);
    const r = await api("POST", "/api/tables/" + encodeURIComponent(tableId) + "/join");
    if (r.status === 200 && withVoice) void voice.attach(tableId, r.data.seatToken, { fresh: true });
    else voice.release();
    if (r.status !== 200) setMessage(errorKey(r));
    await load();
    setBusy(false);
  }

  const humanCheck = config?.email && config.turnstileSiteKey ? config.turnstileSiteKey : null;

  async function invite(e: FormEvent) {
    e.preventDefault();
    const ok = await act("POST", "/invite", { email, turnstileToken: human ?? undefined }, "inviteSent");
    if (ok) setEmail("");
    setHuman(null);
    setRound((r) => r + 1);
  }

  const emptySeat = view.seats.findIndex((s) => s.kind === "empty");
  const full = emptySeat < 0;
  const seatText = (s: SeatView, i: number) => {
    const name = s.kind === "user" ? s.name ?? "" : t(lang, s.kind === "model" ? "aiPlayer" : s.kind === "bot" ? "bot" : "empty");
    return name + (view.you.seat === i ? " (" + t(lang, "you") + ")" : "");
  };

  return (
    <main className="page lobby">
      <h1>{t(lang, view.private ? "privateTable" : "publicTable")}</h1>
      <ol className="seat-list" aria-label={t(lang, "seats")}>
        {view.seats.map((s, i) => (
          <li key={i} className={"seat-item " + s.kind}>
            {seatText(s, i)}
          </li>
        ))}
      </ol>

      {view.you.creator && !view.started && (
        <>
          <form className="form invite" onSubmit={invite}>
            <label>
              {t(lang, "inviteByEmail")}
              <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
            </label>
            {humanCheck && <Turnstile key={round} siteKey={humanCheck} onToken={setHuman} />}
            <button type="submit" disabled={busy || (!!humanCheck && !human)}>
              {t(lang, "invite")}
            </button>
          </form>
          <div className="actions">
            <button type="button" disabled={busy || full} onClick={() => act("POST", "/seats/" + emptySeat + "/ai", { kind: "model" })}>
              {t(lang, "addAi")}
            </button>
            <button type="button" disabled={busy || full} onClick={() => act("POST", "/seats/" + emptySeat + "/ai", { kind: "bot" })}>
              {t(lang, "addBot")}
            </button>
            <button type="button" disabled={busy || !full} onClick={() => act("POST", "/start")}>
              {t(lang, "startMatch")}
            </button>
          </div>
        </>
      )}

      {!view.you.creator && view.you.seat === null && !view.started && (
        <div className="actions">
          <button type="button" disabled={busy || full} onClick={join}>
            {t(lang, "join")}
          </button>
        </div>
      )}
      {micProblem && <MicAlert problem={micProblem} />}
      {view.roomVoice && view.you.seatToken && <VoiceControls tableId={tableId} token={view.you.seatToken} />}

      {!view.you.creator && view.you.seat !== null && !view.started && <p>{t(lang, "waitingForCreator")}</p>}
      {view.started && <p>{t(lang, "matchStarted")}</p>}
      {message && <p className={message === "inviteSent" ? "note" : "error"}>{t(lang, message)}</p>}
      <p>
        <a href="/">{t(lang, "home")}</a>
      </p>
    </main>
  );
}

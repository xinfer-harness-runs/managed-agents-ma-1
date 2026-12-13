import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { parseRank } from "../rules/cards.js";
import { sortHand } from "../rules/order.js";
import { hint } from "../rules/strategy.js";
import type { Reading } from "../rules/combos.js";
import { CardFace } from "./Card.js";
import { useLang } from "./lang.js";
import { cardName, cardsLeftText, levelsText, placeText, roleName, t, type Lang } from "./lib/i18n.js";
import { roleOf, seatOf, type Role } from "./lib/seats.js";
import { allowedCards, places, receivedCard, tableCards, tributeStatus, turnText, warningText } from "./lib/table.js";
import type { StateMsg, TimeoutInfo } from "./lib/types.js";
import { VoiceControls } from "./VoiceControls.js";

const ROLES: Role[] = ["partner", "previousOpponent", "nextOpponent", "you"];

/** The page asks the server every 15 seconds whether the connection still works. */
const PING_MS = 15_000;
/** A connection that brought nothing for this long is dead, as when its server froze: the page reconnects. */
const SILENT_MS = 40_000;
/** The longest wait before reconnecting, so a page is back soon after its table goes on elsewhere (R67). */
const MAX_WAIT_MS = 5000;

/** The seat connection: the page plays through the seat protocol like every seat (R11). */
function useSeat(token: string) {
  const [state, setState] = useState<StateMsg | null>(null);
  const [receivedAt, setReceivedAt] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [lost, setLost] = useState(false);
  const [replaced, setReplaced] = useState(false);
  const wsRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    let stopped = false;
    let tries = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let heardAt = Date.now();
    // Pings, and a connection that hears nothing, not even the answer to a ping, is closed and opened again.
    const watch = setInterval(() => {
      const ws = wsRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN) return;
      if (Date.now() - heardAt > SILENT_MS) return ws.close();
      if (Date.now() - pingedAt < PING_MS) return;
      pingedAt = Date.now();
      ws.send(JSON.stringify({ type: "ping" }));
    }, 1000);
    let pingedAt = Date.now();
    function open() {
      const scheme = location.protocol === "https:" ? "wss" : "ws";
      const ws = new WebSocket(scheme + "://" + location.host + "/ws?token=" + encodeURIComponent(token));
      wsRef.current = ws;
      heardAt = Date.now();
      ws.onopen = () => {
        tries = 0;
        heardAt = Date.now();
      };
      ws.onmessage = (ev) => {
        heardAt = Date.now();
        const msg = JSON.parse(String(ev.data));
        if (msg.type === "state") {
          setState(msg);
          setReceivedAt(Date.now());
          setLost(false);
        } else if (msg.type === "error") {
          setError(msg.message);
        }
      };
      ws.onclose = (ev) => {
        if (stopped || ws !== wsRef.current) return;
        if (ev.code === 4004) return setLost(true);
        // A newer connection took the seat (R70): this page stops, so two pages don't take it from each other.
        if (ev.code === 4001) return setReplaced(true);
        // Reconnect after a growing, random wait.
        tries += 1;
        const wait = Math.min(MAX_WAIT_MS, 250 * 2 ** tries) * (0.5 + Math.random() / 2);
        timer = setTimeout(open, wait);
      };
    }
    open();
    return () => {
      stopped = true;
      clearTimeout(timer);
      clearInterval(watch);
      wsRef.current?.close();
    };
  }, [token]);

  const send = useCallback((msg: unknown) => {
    setError(null);
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
  }, []);

  return { state, receivedAt, error, lost, replaced, send };
}

let audio: AudioContext | null = null;
/** A short warning sound. */
function beep() {
  try {
    audio ??= new AudioContext();
    void audio.resume();
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.frequency.value = 880;
    gain.gain.value = 0.15;
    osc.connect(gain).connect(audio.destination);
    osc.start();
    osc.stop(audio.currentTime + 0.35);
  } catch {
    // No sound where audio isn't available.
  }
}

function useNow(ms: number) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

/** Keys that tell two copies of a card apart: "9H#0", "9H#1". */
function keyed(cards: string[]): { code: string; key: string }[] {
  const seen = new Map<string, number>();
  return cards.map((code) => {
    const n = seen.get(code) ?? 0;
    seen.set(code, n + 1);
    return { code, key: code + "#" + n };
  });
}

export function TablePage({ tableId }: { tableId: string }) {
  const { lang } = useLang();
  const token = new URLSearchParams(location.search).get("token") ?? "";
  const { state, receivedAt, error, lost, replaced, send } = useSeat(token);
  const [selected, setSelected] = useState<string[]>([]);
  const [hintNone, setHintNone] = useState(false);
  const now = useNow(250);

  // The time-is-up warning (R21).
  const lastSeq = useRef<number | null>(null);
  const [warning, setWarning] = useState<{ timeout: TimeoutInfo; at: number } | null>(null);
  useEffect(() => {
    if (!state) return;
    if (state.timeout && state.timeoutSeq !== lastSeq.current) {
      setWarning({ timeout: state.timeout, at: Date.now() });
      if (state.timeout.seat === state.seat) beep();
    }
    lastSeq.current = state.timeoutSeq;
  }, [state]);
  const waitingOnMe = state?.timeout?.action === "wait" && state.timeout.seat === state.seat;
  useEffect(() => {
    if (!waitingOnMe || !state) return;
    const id = setInterval(beep, state.clockSeconds * 1000);
    return () => clearInterval(id);
  }, [waitingOnMe, state?.clockSeconds]);
  const leaderWait =
    warning?.timeout.action === "wait" &&
    state?.timeout?.action === "wait" &&
    state.timeout.seat === warning.timeout.seat;
  const showWarning = warning && state && (leaderWait || now - warning.at < 4000);

  // The status "tribute" stays from the deal until the next deal (R22).
  const [tributeSource, setTributeSource] = useState<StateMsg | null>(null);
  useEffect(() => {
    if (!state) return;
    if (state.tribute) setTributeSource(state);
    else if (tributeSource && state.handNumber !== tributeSource.handNumber && state.phase !== "handOver" && state.phase !== "matchOver") {
      setTributeSource(null);
    }
  }, [state]);

  const level = parseRank(state?.handLevel ?? "2") ?? 2;
  const hand = useMemo(() => keyed(sortHand(state?.hand ?? [], level)), [state?.hand, level]);

  // Selected cards that left the hand are no longer selected.
  useEffect(() => {
    const keys = new Set(hand.map((c) => c.key));
    setSelected((sel) => (sel.every((k) => keys.has(k)) ? sel : sel.filter((k) => keys.has(k))));
  }, [hand]);

  if (lost || replaced || !token) {
    return (
      <main className="page">
        <p>{t(lang, replaced ? "replaced" : "noTable")}</p>
        <a href="/">{t(lang, "home")}</a>
      </main>
    );
  }
  if (!state) {
    return (
      <main className="page">
        <p>{t(lang, "connecting")}</p>
      </main>
    );
  }

  const me = state.seat;
  const myTurn = state.pending.includes(me);
  const allowed = allowedCards(state);
  const received = receivedCard(state);
  const receivedKey = received ? hand.find((c) => c.code === received)?.key : undefined;
  const placeOf = places(state);
  const onTable = tableCards(state);
  const timed = state.pending.length > 0 && ["play", "tribute", "returnTribute"].includes(state.phase);
  const secondsLeft =
    timed && state.clockMsLeft !== null
      ? Math.max(0, Math.ceil((state.clockMsLeft - Math.max(0, now - receivedAt)) / 1000))
      : null;
  const selectedCodes = selected.map((k) => k.split("#")[0]);
  const mine = me % 2;
  const tributeFrom = state.tribute ? state : tributeSource;
  const tributeText = tributeFrom ? tributeStatus(tributeFrom, lang) : null;

  function toggle(key: string) {
    setHintNone(false);
    if (allowed) return setSelected((sel) => (sel[0] === key ? [] : [key]));
    setSelected((sel) => (sel.includes(key) ? sel.filter((k) => k !== key) : [...sel, key]));
  }

  function play() {
    if (state!.phase === "tribute") send({ type: "tribute", card: selectedCodes[0] });
    else if (state!.phase === "returnTribute") send({ type: "returnTribute", card: selectedCodes[0] });
    else send({ type: "play", cards: selectedCodes });
  }

  function doHint() {
    setHintNone(false);
    let codes: string[] | null;
    if (allowed) codes = allowed.length ? [allowed[0]] : null;
    else codes = hint(state!.hand, level, (state!.topReading as Reading | null) ?? null);
    if (!codes) {
      setSelected([]);
      setHintNone(true);
      return;
    }
    const keys: string[] = [];
    for (const code of codes) {
      const c = hand.find((h) => h.code === code && !keys.includes(h.key));
      if (c) keys.push(c.key);
    }
    setSelected(keys);
  }

  const canPlay = myTurn && selected.length > 0 && (state.phase === "play" || selected.length === 1);
  const canPass = myTurn && state.phase === "play" && state.trick.top !== null;

  return (
    <main className="table-page" data-version={state.version}>
      <header className="topbar">
        <a className="brand" href="/">
          {t(lang, "title")}
        </a>
        <div role="status" aria-label={t(lang, "turnLabel")} className={"turn" + (myTurn ? " mine" : "")}>
          {turnText(state, lang)}
        </div>
        <div role="timer" aria-label={t(lang, "timeLeft")} className="timer">
          {secondsLeft ?? ""}
        </div>
        <div role="status" aria-label={t(lang, "levelsLabel")} className="levels">
          {levelsText(state.levels[mine], state.levels[1 - mine], lang)}
        </div>
      </header>

      {showWarning && (
        <div role="alert" className="warning">
          {warningText(warning!.timeout, state, lang)}
        </div>
      )}

      <div className="board">
        {ROLES.map((role) => {
          const seat = seatOf(role, me);
          return (
            <SeatRegion
              key={role}
              role={role}
              lang={lang}
              state={state}
              seat={seat}
              place={placeOf[seat]}
              table={onTable[seat]}
            />
          );
        })}
        <div className="center">
          {tributeText && (
            <div role="status" aria-label={t(lang, "tributeLabel")} className="tribute-status">
              {tributeText}
            </div>
          )}
          {state.phase === "matchOver" && state.winner !== null && (
            <p className="result">{t(lang, state.winner === mine ? "youWon" : "youLost")}</p>
          )}
          {error && <p className="error">{error}</p>}
          {hintNone && <p className="note">{t(lang, "hintNone")}</p>}
        </div>
      </div>

      <div className="controls">
        <button type="button" onClick={play} disabled={!canPlay}>
          {t(lang, "play")}
        </button>
        <button type="button" onClick={() => send({ type: "pass" })} disabled={!canPass}>
          {t(lang, "pass")}
        </button>
        <button type="button" onClick={doHint} disabled={!myTurn}>
          {t(lang, "hint")}
        </button>
      </div>

      <section className="hand" aria-label={t(lang, "yourHand")}>
        {hand.map(({ code, key }) => {
          const isSelected = selected.includes(key);
          const notAllowed = allowed !== null && !allowed.includes(code);
          return (
            <button
              type="button"
              key={key}
              className={"card" + (isSelected ? " selected" : "") + (key === receivedKey ? " received" : "")}
              aria-label={cardName(code, lang)}
              aria-pressed={isSelected}
              disabled={notAllowed}
              onClick={() => toggle(key)}
            >
              <CardFace code={code} />
            </button>
          );
        })}
      </section>
      {state.roomVoice && <VoiceControls tableId={tableId} token={token} />}
    </main>
  );
}

function SeatRegion(props: {
  role: Role;
  lang: Lang;
  state: StateMsg;
  seat: number;
  place: number | null;
  table: { gave?: string; returned?: string };
}) {
  const { role, lang, state, seat, place, table } = props;
  const name = roleName(role, lang);
  const last = state.lastPlays[seat];
  const kind = state.kinds[seat];
  const who = kind === "bot" ? t(lang, "bot") : kind === "model" ? t(lang, "aiPlayer") : state.names[seat];
  const label = role === "you" ? state.names[seat] || name : name + (who ? " · " + who : "");
  const active = state.pending.includes(seat);
  return (
    <section aria-label={name} className={"seat seat-" + role + (active ? " active" : "")}>
      <div className="seat-name">{label}</div>
      <div className="seat-info">
        <span className="count">{cardsLeftText(state.cardsLeft[seat], lang)}</span>
        {place !== null && <span className="place">{placeText(place, lang)}</span>}
      </div>
      <div className="seat-play">
        {last === "pass" && <span className="pass">{t(lang, "pass")}</span>}
        {last && last !== "pass" && <Played cards={sortHand(last.cards, parseRank(state.handLevel ?? "2") ?? 2)} lang={lang} />}
        {!last && table.gave && <TableCard label={t(lang, "gave")} code={table.gave} lang={lang} />}
        {!last && table.returned && <TableCard label={t(lang, "returned")} code={table.returned} lang={lang} />}
      </div>
    </section>
  );
}

function TableCard({ label, code, lang }: { label: string; code: string; lang: Lang }) {
  return (
    <span className="table-card">
      <span className="table-card-label">{label}</span>
      <Played cards={[code]} lang={lang} />
    </span>
  );
}

/** A seat's played cards, overlapped like a fan in rows of five, each corner in sight (R21). */
function Played({ cards, lang }: { cards: string[]; lang: Lang }) {
  return (
    <span className="played">
      {cards.map((code, i) => (
        <span key={i} className="pcard" style={{ left: (i % 5) * 17 + "px", top: Math.floor(i / 5) * 28 + "px" }}>
          <span className="sr-only">{cardName(code, lang)}</span>
          <CardFace code={code} />
        </span>
      ))}
    </span>
  );
}

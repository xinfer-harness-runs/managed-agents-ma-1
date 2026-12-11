import { rankCode } from "../rules/cards.js";
import { pendingSeats } from "../rules/game.js";
import { hasRoomVoice, type TableRecord } from "./store.js";

/** The state message a seat gets (section 4.2), with a few extra fields for the web table. */
export function stateFor(rec: TableRecord, seat: number, now: number) {
  const g = rec.game;
  const inHand = g.phase === "tribute" || g.phase === "returnTribute" || g.phase === "play";
  const pending = pendingSeats(g);
  const top = g.trick.top;
  return {
    type: "state",
    tableId: rec.id,
    matchId: rec.matchId,
    seat,
    hand: [...g.hands[seat]],
    phase: g.phase,
    pending,
    turn: g.phase === "play" ? g.turn : null,
    levels: g.levels.map(rankCode),
    handLevel: g.handLevel === null ? null : rankCode(g.handLevel),
    trick: { leader: g.phase === "waiting" ? null : g.trick.leader, top: top ? { seat: top.seat, cards: [...top.cards] } : null },
    lastPlays: g.lastPlays.map((p) => (p && p !== "pass" ? { cards: [...p.cards] } : p)),
    finished: [...g.finished],
    cardsLeft: g.hands.map((h) => h.length),
    winner: g.winner,
    lastFinished: inHand && g.lastFinished ? [...g.lastFinished] : null,
    tribute:
      inHand && g.tribute
        ? {
            givers: [...g.tribute.givers],
            refused: g.tribute.refused,
            exchanges: g.tribute.exchanges.map((e) => ({ ...e })),
          }
        : null,
    timeout: rec.timeout ? { ...rec.timeout } : null,
    // Extra fields for the web table.
    version: rec.version,
    topReading: top ? { ...top.reading } : null,
    handNumber: g.handNumber,
    plays: g.plays,
    clockSeconds: rec.settings.clockSeconds,
    clockMsLeft:
      rec.deadline === null || pending.length === 0 ? null : rec.timeout?.action === "wait" ? 0 : Math.max(0, rec.deadline - now),
    timeoutSeq: rec.timeoutSeq,
    names: rec.seats.map((s) => s.name),
    kinds: rec.seats.map((s) => (s.kind === "user" ? "open" : s.kind)),
    roomVoice: hasRoomVoice(rec),
  };
}

import { parseRank } from "../../rules/cards.js";
import { allowedReturn, allowedTribute } from "../../rules/game.js";
import { cardName, placeText, type Lang } from "./i18n.js";
import { roleOf, type Role } from "./seats.js";
import type { StateMsg, TimeoutInfo } from "./types.js";

/** True from the deal until the first play of a hand. */
export function beforeFirstPlay(s: StateMsg): boolean {
  return s.phase === "tribute" || s.phase === "returnTribute" || (s.phase === "play" && s.plays === 0);
}

/** Each seat's place to show (0 = 1st), or null (R22). */
export function places(s: StateMsg): (number | null)[] {
  const order = beforeFirstPlay(s) && s.lastFinished ? s.lastFinished : s.finished;
  return [0, 1, 2, 3].map((seat) => (order.includes(seat) ? order.indexOf(seat) : null));
}

/** The tribute card each giver gave and the card each receiver returned, shown until the first play. */
export function tableCards(s: StateMsg): { gave?: string; returned?: string }[] {
  const out: { gave?: string; returned?: string }[] = [{}, {}, {}, {}];
  if (!beforeFirstPlay(s) || !s.tribute) return out;
  for (const e of s.tribute.exchanges) {
    out[e.from].gave = e.card;
    if (e.returned) out[e.to].returned = e.returned;
  }
  return out;
}

/** The card the player got in the tribute, marked in the hand until the first play. */
export function receivedCard(s: StateMsg): string | null {
  if (!beforeFirstPlay(s) || !s.tribute) return null;
  for (const e of s.tribute.exchanges) {
    if (e.to === s.seat) return e.card;
    if (e.from === s.seat && e.returned) return e.returned;
  }
  return null;
}

const level = (s: StateMsg) => parseRank(s.handLevel ?? "2") ?? 2;

/** The cards the player may give or return now, or null when no card is due (R7.3, R7.5). */
export function allowedCards(s: StateMsg): string[] | null {
  if (!s.pending.includes(s.seat)) return null;
  if (s.phase === "tribute") return allowedTribute(s.hand, level(s));
  if (s.phase === "returnTribute") return allowedReturn(s.hand, level(s));
  return null;
}

const SUBJECT_EN: Record<Role, string> = {
  you: "You",
  partner: "Partner",
  nextOpponent: "Next opponent",
  previousOpponent: "Previous opponent",
};
const OBJECT_EN: Record<Role, string> = {
  you: "you",
  partner: "partner",
  nextOpponent: "next opponent",
  previousOpponent: "previous opponent",
};
const NAME_ZH: Record<Role, string> = { you: "你", partner: "对家", nextOpponent: "下家", previousOpponent: "上家" };

function who(seat: number, me: number, lang: Lang, start: boolean): string {
  const role = roleOf(seat, me);
  if (lang === "zh") return NAME_ZH[role];
  return start ? SUBJECT_EN[role] : OBJECT_EN[role];
}

const theCard = (code: string, lang: Lang) => (lang === "zh" ? cardName(code, lang) : "the " + cardName(code, lang));

/** The status "tribute" (R22): who gives to whom and what, and what the player may give or return. */
export function tributeStatus(s: StateMsg, lang: Lang): string | null {
  const tr = s.tribute;
  if (!tr) return null;
  const me = s.seat;
  const zh = lang === "zh";
  if (tr.refused) return zh ? "抗贡：进贡方有两张大王。" : "Tribute refused: the givers hold both big jokers.";
  const parts: string[] = [];
  if (tr.exchanges.length === 0) {
    const givers = tr.givers;
    if (givers.length === 1 && s.lastFinished) {
      const to = s.lastFinished[0];
      parts.push(
        zh
          ? who(givers[0], me, lang, true) + "向" + who(to, me, lang, false) + "进贡。"
          : who(givers[0], me, lang, true) + (givers[0] === me ? " give" : " gives") + " a card to " + who(to, me, lang, false) + ".",
      );
    } else {
      const sorted = [...givers].sort((a, b) => (a === me ? -1 : b === me ? 1 : roleOrder(a, me) - roleOrder(b, me)));
      parts.push(
        zh
          ? who(sorted[0], me, lang, true) + "和" + who(sorted[1], me, lang, false) + "进贡。"
          : who(sorted[0], me, lang, true) + " and " + who(sorted[1], me, lang, false) + " give tribute.",
      );
    }
  }
  for (const e of tr.exchanges) {
    parts.push(
      zh
        ? who(e.from, me, lang, true) + "给" + who(e.to, me, lang, false) + "进贡了" + theCard(e.card, lang) + "。"
        : who(e.from, me, lang, true) + " gave " + who(e.to, me, lang, false) + " " + theCard(e.card, lang) + ".",
    );
    if (e.returned) {
      parts.push(
        zh
          ? who(e.to, me, lang, true) + "还贡了" + theCard(e.returned, lang) + "。"
          : who(e.to, me, lang, true) + " returned " + theCard(e.returned, lang) + ".",
      );
    } else if (s.phase === "returnTribute" && e.to !== me) {
      parts.push(zh ? who(e.to, me, lang, true) + "正在还贡。" : who(e.to, me, lang, true) + " returns a card.");
    }
  }
  const allowed = allowedCards(s);
  if (allowed && s.phase === "tribute") parts.push(zh ? "请进贡你最大的牌。" : "Give your highest card.");
  if (allowed && s.phase === "returnTribute") {
    const low = s.hand.some((c) => (parseRank(c.slice(0, -1)) ?? 99) <= 10);
    if (low) parts.push(zh ? "请还贡一张2到10的牌。" : "Return a card from 2 to 10.");
    else parts.push(zh ? "请还贡你最小的牌。" : "Return your lowest card.");
  }
  return parts.join(zh ? "" : " ");
}

function roleOrder(seat: number, me: number) {
  return ["you", "nextOpponent", "partner", "previousOpponent"].indexOf(roleOf(seat, me));
}

/** The warning when a seat's time runs out (R21). */
export function warningText(timeout: TimeoutInfo, s: StateMsg, lang: Lang): string {
  const name = who(timeout.seat, s.seat, lang, false);
  if (lang === "zh") {
    const subject = NAME_ZH[roleOf(timeout.seat, s.seat)];
    switch (timeout.action) {
      case "pass":
        return "时间到：" + subject + "自动过牌。";
      case "wait":
        return "时间到：牌桌在等" + subject + "出牌。";
      case "tribute":
        return "时间到：" + subject + "自动进贡了一张牌。";
      default:
        return "时间到：" + subject + "自动还贡了一张牌。";
    }
  }
  switch (timeout.action) {
    case "pass":
      return "Time is up: " + name + " passed.";
    case "wait":
      return "Time is up: the table is waiting for " + name + " to lead.";
    case "tribute":
      return "Time is up: " + name + " gave a tribute card.";
    default:
      return "Time is up: " + name + " returned a card.";
  }
}

/** The status "turn" (section 4.5). */
export function turnText(s: StateMsg, lang: Lang): string {
  const zh = lang === "zh";
  if (s.phase === "matchOver") return zh ? "比赛结束" : "Match over";
  if (s.phase === "handOver") return zh ? "本局结束" : "Hand over";
  if (s.phase === "waiting") return zh ? "等待发牌" : "Waiting for the deal";
  if (s.pending.includes(s.seat)) return zh ? "轮到你出牌" : "Your turn";
  if (s.phase === "play" && s.turn !== null) {
    const role = roleOf(s.turn, s.seat);
    return zh ? "轮到" + NAME_ZH[role] : SUBJECT_EN[role] + "'s turn";
  }
  return zh ? "进贡中" : "Tribute";
}

export { placeText };

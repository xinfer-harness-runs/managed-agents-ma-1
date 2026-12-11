import type { Role } from "./seats.js";

export type Lang = "en" | "zh";

const EN = {
  langButton: "中文",
  play: "Play",
  pass: "Pass",
  hint: "Hint",
  yourHand: "your hand",
  displayName: "Display name",
  startTable: "Start a table with three bots",
  about: "About",
  home: "Home",
  title: "Guandan",
  tagline: "Play Guandan (掼蛋) online against three bots.",
  starting: "Starting a table…",
  startFailed: "Could not start a table. Try again.",
  tributeLabel: "tribute",
  turnLabel: "turn",
  levelsLabel: "levels",
  timeLeft: "time left",
  yourTurn: "Your turn",
  handOver: "Hand over",
  matchOver: "Match over",
  waitingDeal: "Waiting for the deal",
  tributeTurn: "Tribute",
  connecting: "Connecting…",
  noTable: "This table can't be found. Start a new one from the home page.",
  bot: "bot",
  gave: "gave",
  returned: "returned",
  youWon: "Your team won the match.",
  youLost: "The other team won the match.",
  handNumber: "Hand",
  hintNone: "No play beats the cards on the table.",
};

type Key = keyof typeof EN;

const ZH: Record<Key, string> = {
  langButton: "English",
  play: "出牌",
  pass: "过",
  hint: "提示",
  yourHand: "我的手牌",
  displayName: "昵称",
  startTable: "和三个机器人开一桌",
  about: "关于",
  home: "首页",
  title: "掼蛋",
  tagline: "在线和三个机器人打掼蛋。",
  starting: "正在开桌…",
  startFailed: "开桌失败，请再试一次。",
  tributeLabel: "进贡",
  turnLabel: "回合",
  levelsLabel: "级别",
  timeLeft: "剩余时间",
  yourTurn: "轮到你出牌",
  handOver: "本局结束",
  matchOver: "比赛结束",
  waitingDeal: "等待发牌",
  tributeTurn: "进贡中",
  connecting: "正在连接…",
  noTable: "找不到这张牌桌。请回首页开一桌新的。",
  bot: "机器人",
  gave: "进贡",
  returned: "还贡",
  youWon: "我方赢得了比赛。",
  youLost: "对方赢得了比赛。",
  handNumber: "第几局",
  hintNone: "没有能大过桌上的牌。",
};

export function t(lang: Lang, key: Key): string {
  return (lang === "zh" ? ZH : EN)[key];
}

const RANK_WORDS: Record<string, string> = { J: "jack", Q: "queen", K: "king", A: "ace" };
const SUIT_WORDS: Record<string, string> = { S: "spades", H: "hearts", C: "clubs", D: "diamonds" };
const SUIT_ZH: Record<string, string> = { S: "黑桃", H: "红桃", C: "梅花", D: "方块" };
const SUIT_SYMBOLS: Record<string, string> = { S: "♠", H: "♥", C: "♣", D: "♦" };

/** A card's accessible name (section 4.5). */
export function cardName(code: string, lang: Lang): string {
  if (code === "SJ") return lang === "zh" ? "小王" : "small joker";
  if (code === "BJ") return lang === "zh" ? "大王" : "big joker";
  const rank = code.slice(0, -1);
  const suit = code.slice(-1);
  if (lang === "zh") return SUIT_ZH[suit] + rank;
  return (RANK_WORDS[rank] ?? rank) + " of " + SUIT_WORDS[suit];
}

/** What a card's face shows: its rank and suit as text; jokers show "JOKER" and a star (R26). */
export function cardFace(code: string): { rank: string; suit: string; red: boolean; joker: boolean } {
  if (code === "SJ" || code === "BJ") return { rank: "JOKER", suit: "★", red: code === "BJ", joker: true };
  const suit = code.slice(-1);
  return { rank: code.slice(0, -1), suit: SUIT_SYMBOLS[suit], red: suit === "H" || suit === "D", joker: false };
}

export function cardsLeftText(n: number, lang: Lang): string {
  if (lang === "zh") return n + "张";
  return n === 1 ? "1 card" : n + " cards";
}

export function placeText(place: number, lang: Lang): string {
  return (lang === "zh" ? ["头游", "二游", "三游", "末游"] : ["1st", "2nd", "3rd", "4th"])[place];
}

const ROLE_EN: Record<Role, string> = {
  you: "you",
  partner: "partner",
  nextOpponent: "next opponent",
  previousOpponent: "previous opponent",
};
const ROLE_ZH: Record<Role, string> = { you: "我", partner: "对家", nextOpponent: "下家", previousOpponent: "上家" };

/** The accessible name of a seat's region. */
export function roleName(role: Role, lang: Lang): string {
  return (lang === "zh" ? ROLE_ZH : ROLE_EN)[role];
}

export function levelsText(mine: string, other: string, lang: Lang): string {
  if (lang === "zh") return "我方：" + mine + "。对方：" + other + "。";
  return "Your team: " + mine + ". Other team: " + other + ".";
}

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
  replaced: "This seat is open in another window.",
  bot: "bot",
  gave: "gave",
  returned: "returned",
  youWon: "Your team won the match.",
  youLost: "The other team won the match.",
  handNumber: "Hand",
  hintNone: "No play beats the cards on the table.",
  aiPlayer: "AI player",
  email: "Email",
  password: "Password",
  signUp: "Sign up",
  signIn: "Sign in",
  signOut: "Sign out",
  forgotPassword: "Forgot password?",
  code: "Code",
  confirm: "Confirm",
  sendCode: "Send code",
  newPassword: "New password",
  resetPassword: "Reset password",
  createPrivate: "Create private table",
  seats: "seats",
  empty: "empty",
  inviteByEmail: "Invite by email",
  invite: "Invite",
  addAi: "Add AI player",
  addBot: "Add bot",
  startMatch: "Start match",
  join: "Join",
  invitations: "Invitations",
  noInvitations: "No invitations yet.",
  invitedBy: "Invited by",
  signedInAs: "Signed in as",
  rating: "Rating",
  signUpTitle: "Create an account",
  signInTitle: "Sign in to Guandan",
  forgotTitle: "Reset your password",
  haveAccount: "Already have an account?",
  noAccount: "New to Guandan?",
  codeSent: "We sent a six-digit code to your email. Enter it to confirm your account.",
  resetCodeSent: "If an account has this email, we sent it a six-digit code. Enter it with your new password.",
  resetDone: "Your password is reset. Sign in with the new password.",
  noReset: "Password reset isn't available on this server.",
  confirmedSignIn: "Your account is ready. Sign in to play.",
  signedOutHome: "Sign in or sign up to play at a table.",
  errTaken: "An account with this email exists already.",
  errBadSignIn: "The email or the password is wrong.",
  errUnconfirmed: "This account isn't confirmed yet. Sign up again to get a new code.",
  errBadCode: "The code is wrong, too old or already used.",
  errHuman: "The check that you are a person failed. Try again.",
  errShortPassword: "The password needs at least 8 characters.",
  errGeneric: "Something went wrong. Try again.",
  errEmail: "Enter a valid email.",
  errDisplayName: "Enter a display name.",
  privateTable: "Private table",
  publicTable: "Table",
  you: "you",
  inviteSent: "Invitation sent.",
  errNoAccount: "No account has this email.",
  errTooMany: "You have sent 16 invitations in the last hour. Try again later.",
  errNotInvited: "You aren't invited to this table.",
  errNoSuchTable: "This table can't be found.",
  signInFirst: "Sign in to see this table.",
  waitingForCreator: "Waiting for the creator to start the match.",
  matchStarted: "The match has started.",
  goToTable: "Go to the table",
  roomVoice: "Room voice",
  mute: "Mute",
  roomVolume: "Room volume",
  micNeeded: "Room voice needs the microphone. Allow the microphone for this site, then try again.",
  micUnsupported: "Room voice needs the microphone, and this browser can't send voice. Use a recent Chrome, Edge, Firefox or Safari.",
  tryAgain: "Try again",
};

export type Key = keyof typeof EN;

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
  replaced: "这个座位已在另一个窗口打开。",
  bot: "机器人",
  gave: "进贡",
  returned: "还贡",
  youWon: "我方赢得了比赛。",
  youLost: "对方赢得了比赛。",
  handNumber: "第几局",
  hintNone: "没有能大过桌上的牌。",
  aiPlayer: "AI玩家",
  email: "邮箱",
  password: "密码",
  signUp: "注册",
  signIn: "登录",
  signOut: "退出登录",
  forgotPassword: "忘记密码？",
  code: "验证码",
  confirm: "确认",
  sendCode: "发送验证码",
  newPassword: "新密码",
  resetPassword: "重置密码",
  createPrivate: "创建私人牌桌",
  seats: "座位",
  empty: "空位",
  inviteByEmail: "邮箱邀请",
  invite: "邀请",
  addAi: "添加AI玩家",
  addBot: "添加机器人",
  startMatch: "开始比赛",
  join: "加入",
  invitations: "收到的邀请",
  noInvitations: "还没有邀请。",
  invitedBy: "邀请人",
  signedInAs: "当前账号",
  rating: "等级分",
  signUpTitle: "创建账号",
  signInTitle: "登录掼蛋",
  forgotTitle: "重置密码",
  haveAccount: "已经有账号？",
  noAccount: "还没有账号？",
  codeSent: "六位验证码已发到你的邮箱，请输入验证码确认账号。",
  resetCodeSent: "如果有账号使用这个邮箱，我们已向它发送六位验证码。请输入验证码和新密码。",
  resetDone: "密码已重置，请用新密码登录。",
  noReset: "本服务器不提供重置密码。",
  confirmedSignIn: "账号已就绪，登录后就能开打。",
  signedOutHome: "登录或注册后就能上桌。",
  errTaken: "这个邮箱已经注册过了。",
  errBadSignIn: "邮箱或密码不对。",
  errUnconfirmed: "这个账号还没有确认。请重新注册，获取新的验证码。",
  errBadCode: "验证码不对、已过期或已用过。",
  errHuman: "人机验证没有通过，请再试一次。",
  errShortPassword: "密码至少需要8个字符。",
  errGeneric: "出错了，请再试一次。",
  errEmail: "请输入有效的邮箱。",
  errDisplayName: "请输入昵称。",
  privateTable: "私人牌桌",
  publicTable: "牌桌",
  you: "我",
  inviteSent: "邀请已发出。",
  errNoAccount: "没有使用这个邮箱的账号。",
  errTooMany: "一小时内最多发出16个邀请，请稍后再试。",
  errNotInvited: "你没有收到这张牌桌的邀请。",
  errNoSuchTable: "找不到这张牌桌。",
  signInFirst: "登录后才能查看这张牌桌。",
  waitingForCreator: "等待创建者开始比赛。",
  matchStarted: "比赛已经开始。",
  goToTable: "进入牌桌",
  roomVoice: "房间语音",
  mute: "静音",
  roomVolume: "房间音量",
  micNeeded: "房间语音需要麦克风。请允许本网站使用麦克风，然后再试一次。",
  micUnsupported: "房间语音需要麦克风，但这个浏览器无法发送语音。请使用新版 Chrome、Edge、Firefox 或 Safari。",
  tryAgain: "再试一次",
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

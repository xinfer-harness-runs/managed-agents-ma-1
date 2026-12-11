import nodemailer from "nodemailer";

export interface Email {
  to: string;
  subject: string;
  text: string;
}

export interface Mailer {
  send(email: Email): Promise<void>;
}

/** Where `EMAIL_PROVIDER=test` keeps its emails: in the database, so every copy answers every copy's (R71). */
export interface TestEmailStore {
  keepTestEmail(email: Email): Promise<void>;
  /** The emails to an address, oldest first; the address is compared without case. */
  testEmails(to: string): Promise<Email[]>;
}

/** Keeps emails in memory, for a mailer without a database. */
export class MemoryEmails implements TestEmailStore {
  private sent: Email[] = [];

  async keepTestEmail(email: Email) {
    this.sent.push({ ...email });
  }

  async testEmails(to: string) {
    return this.sent.filter((e) => e.to.toLowerCase() === to);
  }
}

/** `EMAIL_PROVIDER=test`: keeps each email for `GET /test/emails`, and sends nothing. */
export class TestMailer implements Mailer {
  constructor(private keep: TestEmailStore = new MemoryEmails()) {}

  async send(email: Email) {
    await this.keep.keepTestEmail({ to: email.to, subject: email.subject, text: email.text });
  }

  to(address: string): Promise<Email[]> {
    return this.keep.testEmails(address.trim().toLowerCase());
  }
}

/** `EMAIL_PROVIDER=smtp`: sends through the server at `SMTP_URL`, from `EMAIL_FROM`. */
export class SmtpMailer implements Mailer {
  private transport: ReturnType<typeof nodemailer.createTransport>;

  constructor(
    url: string,
    private from: string,
  ) {
    this.transport = nodemailer.createTransport(url);
  }

  async send(email: Email) {
    await this.transport.sendMail({ from: this.from, to: email.to, subject: email.subject, text: email.text });
  }
}

export interface EmailSettings {
  provider: "test" | "smtp";
  smtpUrl?: string;
  from?: string;
}

export function makeMailer(s: EmailSettings, keep?: TestEmailStore): Mailer {
  if (s.provider === "test") return new TestMailer(keep);
  if (!s.smtpUrl) throw new Error("EMAIL_PROVIDER=smtp needs SMTP_URL.");
  return new SmtpMailer(s.smtpUrl, s.from || "Guandan <no-reply@localhost>");
}

/** The email with a code: the code is its only run of six digits (R37). */
export function codeEmail(to: string, code: string, purpose: "signup" | "reset"): Email {
  const what = purpose === "signup" ? "confirm your new account" : "reset your password";
  const whatZh = purpose === "signup" ? "确认新账号" : "重置密码";
  return {
    to,
    subject: purpose === "signup" ? "Your Guandan sign-up code / 掼蛋注册验证码" : "Your Guandan password code / 掼蛋重置密码验证码",
    text:
      "Your code: " + code + "\n\n" +
      "Enter it to " + what + ". It works once, within ten minutes.\n" +
      "请输入上面的验证码来" + whatZh + "。验证码十分钟内有效，只能使用一次。\n\n" +
      "If you didn't ask for it, ignore this email. 如果不是你本人操作，请忽略这封邮件。\n",
  };
}

/** The invitation to a private table (R39). */
export function invitationEmail(to: string, from: string, tableUrl: string): Email {
  return {
    to,
    subject: from + " invited you to a Guandan table / " + from + "邀请你打掼蛋",
    text:
      from + " invited you to a private Guandan table. Sign in and join it here:\n" + tableUrl + "\n\n" +
      from + "邀请你加入一张掼蛋私人牌桌。登录后在这里加入：\n" + tableUrl + "\n",
  };
}

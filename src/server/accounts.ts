import { HttpError } from "./http.js";
import { checkPassword, hashPassword, newSecret, sha256 } from "./passwords.js";
import { randomInt } from "node:crypto";
import type { CodePurpose, Store, User } from "./store.js";
import { codeEmail, type Mailer } from "./mail.js";
import { checkTurnstile, type TurnstileSettings } from "./turnstile.js";

/** A code works for 10 minutes (R37). */
export const CODE_TTL_MS = 10 * 60 * 1000;

export interface AccountOptions {
  mailer: Mailer | null;
  turnstile: TurnstileSettings | null;
  clock: () => number;
}

const notFound = () => new HttpError(404, "notFound", "There is no email provider, so there are no email codes.");
const badCode = () => new HttpError(400, "badCode", "The code is wrong, too old or already used.");
const codeHash = (purpose: CodePurpose, email: string, code: unknown) => sha256(purpose + ":" + email + ":" + String(code));

export const unauthorized = () => new HttpError(401, "unauthorized", "Sign in first.");

const str = (v: unknown) => (typeof v === "string" ? v : "");

/** Emails are compared without case and surrounding spaces. */
export const normalEmail = (v: unknown) => str(v).trim().toLowerCase();

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function checkNewPassword(password: unknown): string {
  if (typeof password !== "string" || password.length < 8) {
    throw new HttpError(400, "shortPassword", "The password needs at least 8 characters.");
  }
  return password;
}

/** Sign-up, sign-in and the sign-in tokens (R30). */
export class AccountService {
  constructor(
    private store: Store,
    private opts: AccountOptions,
  ) {}

  /** With Turnstile set, the widget's token must pass first (R38). */
  async human(body: Record<string, unknown>) {
    if (this.opts.turnstile) await checkTurnstile(this.opts.turnstile, body.turnstileToken);
  }

  private async sendCode(email: string, purpose: CodePurpose) {
    const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
    await this.store.putCode(email, purpose, codeHash(purpose, email, code), this.opts.clock() + CODE_TTL_MS);
    await this.opts.mailer!.send(codeEmail(email, code, purpose));
  }

  async signup(body: Record<string, unknown>): Promise<{ userId: string }> {
    await this.human(body);
    const email = normalEmail(body.email);
    if (!EMAIL.test(email) || email.length > 254) throw new HttpError(400, "badEmail", "Enter a valid email.");
    const password = checkNewPassword(body.password);
    const displayName = str(body.displayName).trim().slice(0, 24);
    if (!displayName) throw new HttpError(400, "badDisplayName", "Enter a display name.");
    const user = await this.store.createUser({
      email,
      passwordHash: await hashPassword(password),
      displayName,
      confirmed: !this.opts.mailer,
    });
    if (!user) throw new HttpError(409, "taken", "An account with this email exists.");
    if (this.opts.mailer) await this.sendCode(email, "signup");
    return { userId: user.id };
  }

  async confirm(body: Record<string, unknown>): Promise<void> {
    if (!this.opts.mailer) throw notFound();
    const email = normalEmail(body.email);
    const user = await this.store.userByEmail(email);
    if (!user || user.confirmed) throw badCode();
    if (!(await this.store.useCode(email, "signup", codeHash("signup", email, body.code), this.opts.clock()))) throw badCode();
    await this.store.confirmUser(user.id);
  }

  /** Sends a reset code when the email belongs to an account, and answers the same either way (R37). */
  async forgot(body: Record<string, unknown>): Promise<void> {
    if (!this.opts.mailer) throw notFound();
    await this.human(body);
    const email = normalEmail(body.email);
    if (await this.store.userByEmail(email)) await this.sendCode(email, "reset");
  }

  async reset(body: Record<string, unknown>): Promise<void> {
    if (!this.opts.mailer) throw notFound();
    const email = normalEmail(body.email);
    const password = checkNewPassword(body.password);
    const user = await this.store.userByEmail(email);
    if (!user) throw badCode();
    if (!(await this.store.useCode(email, "reset", codeHash("reset", email, body.code), this.opts.clock()))) throw badCode();
    await this.store.setPassword(user.id, await hashPassword(password));
    // The code came to this email, so the account is confirmed too.
    if (!user.confirmed) await this.store.confirmUser(user.id);
  }

  async signin(body: Record<string, unknown>): Promise<{ token: string; userId: string }> {
    await this.human(body);
    const user = await this.store.userByEmail(normalEmail(body.email));
    const password = str(body.password);
    if (!user || !(await checkPassword(password, user.passwordHash))) {
      throw new HttpError(401, "badSignIn", "The email or the password is wrong.");
    }
    if (!user.confirmed) throw new HttpError(403, "unconfirmed", "Confirm the code sent to your email first.");
    const token = newSecret();
    await this.store.addSession(sha256(token), user.id);
    return { token, userId: user.id };
  }

  /** The signed-in account of a sign-in token; 401 without a valid one. */
  async auth(token: string | null): Promise<User> {
    const userId = token ? await this.store.sessionUser(sha256(token)) : null;
    const user = userId ? await this.store.userById(userId) : null;
    if (!user) throw unauthorized();
    return user;
  }

  async publicUser(id: string) {
    const user = await this.store.userById(id);
    if (!user) throw new HttpError(404, "notFound", "No such user.");
    return { userId: user.id, displayName: user.displayName, rating: user.rating };
  }
}

import { HttpError, badRequest } from "./http.js";
import { checkPassword, hashPassword, newSecret, sha256 } from "./passwords.js";
import type { Store, User } from "./store.js";

export const unauthorized = () => new HttpError(401, "unauthorized", "Sign in first.");

const str = (v: unknown) => (typeof v === "string" ? v : "");

/** Emails are compared without case and surrounding spaces. */
export const normalEmail = (v: unknown) => str(v).trim().toLowerCase();

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function checkNewPassword(password: unknown): string {
  if (typeof password !== "string" || password.length < 8) throw badRequest("The password needs at least 8 characters.");
  return password;
}

/** Sign-up, sign-in and the sign-in tokens (R30). */
export class AccountService {
  constructor(private store: Store) {}

  async signup(body: Record<string, unknown>): Promise<{ userId: string }> {
    const email = normalEmail(body.email);
    if (!EMAIL.test(email) || email.length > 254) throw badRequest("Enter a valid email.");
    const password = checkNewPassword(body.password);
    const displayName = str(body.displayName).trim().slice(0, 24);
    if (!displayName) throw badRequest("Enter a display name.");
    const user = await this.store.createUser({
      email,
      passwordHash: await hashPassword(password),
      displayName,
      confirmed: true,
    });
    if (!user) throw new HttpError(409, "taken", "An account with this email exists.");
    return { userId: user.id };
  }

  async signin(body: Record<string, unknown>): Promise<{ token: string; userId: string }> {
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

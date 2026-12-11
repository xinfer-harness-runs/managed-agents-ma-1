import { randomBytes } from "node:crypto";
import { post } from "./client.js";

export const newEmail = () => "p" + randomBytes(5).toString("hex") + "@example.com";

/** Calls the accounts interface (section 4.4), with a sign-in token when given. */
export function api(baseUrl: string, method: string, path: string, token?: string, body?: unknown) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (token) headers.authorization = "Bearer " + token;
  return fetch(baseUrl + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
}

/** Signs up a new person without an email provider, and signs them in. */
export async function signUp(baseUrl: string, opts: { email?: string; displayName?: string; password?: string } = {}) {
  const email = opts.email ?? newEmail();
  const password = opts.password ?? "password-1";
  const displayName = opts.displayName ?? "Player";
  const res = await post(baseUrl, "/api/signup", { email, password, displayName });
  if (res.status !== 201) throw new Error("sign-up: " + res.status);
  return { email, password, displayName, ...(await signIn(baseUrl, email, password)) };
}

export async function signIn(baseUrl: string, email: string, password: string) {
  const res = await post(baseUrl, "/api/signin", { email, password });
  if (res.status !== 200) throw new Error("sign-in: " + res.status);
  return (await res.json()) as { token: string; userId: string };
}

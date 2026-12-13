import { HttpError } from "./http.js";

export const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

export interface TurnstileSettings {
  siteKey: string;
  secretKey: string;
  /** Cloudflare's siteverify call; tests replace it (section 6). */
  verifyUrl?: string;
}

/** Checks a Turnstile widget's token with Cloudflare's siteverify call (R38). 403 unless Cloudflare accepts it. */
export async function checkTurnstile(s: TurnstileSettings, token: unknown, remoteIp?: string): Promise<void> {
  const refuse = () => new HttpError(403, "turnstile", "The check that you are a person failed. Try again.");
  if (typeof token !== "string" || !token) throw refuse();
  const form = new URLSearchParams({ secret: s.secretKey, response: token });
  if (remoteIp) form.set("remoteip", remoteIp);
  let success = false;
  try {
    const res = await fetch(s.verifyUrl ?? SITEVERIFY_URL, {
      method: "POST",
      body: form,
      signal: AbortSignal.timeout(10_000),
    });
    success = res.ok && (await res.json()).success === true;
  } catch {
    success = false;
  }
  if (!success) throw refuse();
}

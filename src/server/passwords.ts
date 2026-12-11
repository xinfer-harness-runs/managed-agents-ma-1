import { randomBytes, scrypt, timingSafeEqual, createHash } from "node:crypto";

const N = 16384;
const KEYLEN = 32;

function scryptAsync(password: string, salt: Buffer, n: number): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scrypt(password, salt, KEYLEN, { N: n, r: 8, p: 1 }, (err, key) => (err ? reject(err) : resolve(key))),
  );
}

/** A salted scrypt hash, as `scrypt$<N>$<salt>$<key>`. Runs on libuv's thread pool, so sign-ups don't block. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scryptAsync(password, salt, N);
  return ["scrypt", N, salt.toString("base64"), key.toString("base64")].join("$");
}

export async function checkPassword(password: string, stored: string): Promise<boolean> {
  const [kind, n, salt, key] = stored.split("$");
  if (kind !== "scrypt") return false;
  const expected = Buffer.from(key, "base64");
  const actual = await scryptAsync(password, Buffer.from(salt, "base64"), Number(n));
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/** Secrets such as sign-in tokens and email codes are kept only as this hash. */
export const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

export const newSecret = () => randomBytes(32).toString("base64url");

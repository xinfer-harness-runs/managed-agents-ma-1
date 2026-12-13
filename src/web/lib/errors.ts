import type { ApiResult } from "./auth.js";
import type { Key } from "./i18n.js";

const BY_CODE: Record<string, Key> = {
  taken: "errTaken",
  badSignIn: "errBadSignIn",
  unconfirmed: "errUnconfirmed",
  badCode: "errBadCode",
  turnstile: "errHuman",
  shortPassword: "errShortPassword",
  badEmail: "errEmail",
  badDisplayName: "errDisplayName",
  noAccount: "errNoAccount",
  tooManyInvitations: "errTooMany",
  notInvited: "errNotInvited",
  notFound: "errNoSuchTable",
};

/** The text that explains a refused call, in the page's language. */
export function errorKey(r: ApiResult): Key {
  const code = r.data && typeof r.data.error === "string" ? r.data.error : "";
  return BY_CODE[code] ?? "errGeneric";
}

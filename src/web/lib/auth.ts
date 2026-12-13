/** The sign-in kept in this browser. */
export interface Auth {
  token: string;
  userId: string;
}

const KEY = "guandan.auth";

export function getAuth(): Auth | null {
  try {
    const raw = localStorage.getItem(KEY);
    const a = raw ? JSON.parse(raw) : null;
    return a && typeof a.token === "string" && typeof a.userId === "string" ? a : null;
  } catch {
    return null;
  }
}

export function setAuth(a: Auth) {
  localStorage.setItem(KEY, JSON.stringify(a));
}

export function clearAuth() {
  localStorage.removeItem(KEY);
}

export interface ApiResult {
  status: number;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  data: any;
}

/** Calls the server's HTTP interface, with the sign-in token when there is one. Status 0 when the call failed. */
export async function api(method: string, path: string, body?: unknown): Promise<ApiResult> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  const auth = getAuth();
  if (auth) headers.authorization = "Bearer " + auth.token;
  try {
    const res = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    let data: unknown = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    if (res.status === 401 && auth && path !== "/api/signin") clearAuth();
    return { status: res.status, data };
  } catch {
    return { status: 0, data: null };
  }
}

/** A local path to go to after signing in, from `?next=`; never another site. */
export function nextPath(): string {
  const next = new URLSearchParams(location.search).get("next");
  return next && next.startsWith("/") && !next.startsWith("//") ? next : "/";
}

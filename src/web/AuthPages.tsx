import { useState, type FormEvent } from "react";
import { useLang } from "./lang.js";
import { t, type Key } from "./lib/i18n.js";
import { api, nextPath, setAuth } from "./lib/auth.js";
import { errorKey } from "./lib/errors.js";
import { useConfig } from "./lib/config.js";
import { nav } from "./lib/nav.js";
import { Turnstile } from "./Turnstile.js";

/** A labelled text box. Password boxes keep the role "textbox", so they can be found as section 4.5 names them. */
function Field(props: { label: string; type?: string; value: string; onChange: (v: string) => void; autoComplete?: string }) {
  const { label, type = "text", value, onChange, autoComplete } = props;
  return (
    <label>
      {label}
      <input
        type={type}
        role={type === "password" ? "textbox" : undefined}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        autoComplete={autoComplete}
        required
      />
    </label>
  );
}

/** The widget's token, and a way to start the widget again once a token is used. */
function useHumanCheck() {
  const [token, setToken] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  return {
    token,
    widget: (siteKey: string | null) => (siteKey ? <Turnstile key={round} siteKey={siteKey} onToken={setToken} /> : null),
    used: () => {
      setToken(null);
      setRound((r) => r + 1);
    },
  };
}

async function signInAndGo(email: string, password: string, turnstileToken?: string | null): Promise<Key | null> {
  const r = await api("POST", "/api/signin", { email, password, turnstileToken: turnstileToken ?? undefined });
  if (r.status !== 200) return errorKey(r);
  setAuth({ token: r.data.token, userId: r.data.userId });
  nav.go(nextPath());
  return null;
}

/** The page /signup (R36, R37). */
export function SignUp() {
  const { lang } = useLang();
  const config = useConfig();
  const human = useHumanCheck();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [code, setCode] = useState("");
  const [stage, setStage] = useState<"form" | "code" | "done">("form");
  const [error, setError] = useState<Key | null>(null);
  const [busy, setBusy] = useState(false);
  const siteKey = config?.turnstileSiteKey ?? null;

  /** The account is ready: sign in at once, unless a new person check is needed for that. */
  async function finish() {
    if (siteKey) return setStage("done");
    const err = await signInAndGo(email, password);
    if (err) setError(err);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const r = await api("POST", "/api/signup", { email, password, displayName, turnstileToken: human.token ?? undefined });
    human.used();
    if (r.status === 201) {
      if (config?.email) setStage("code");
      else await finish();
    } else {
      setError(errorKey(r));
    }
    setBusy(false);
  }

  async function confirm(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const r = await api("POST", "/api/signup/confirm", { email, code: code.trim() });
    if (r.status === 200) await finish();
    else setError(errorKey(r));
    setBusy(false);
  }

  return (
    <main className="page auth">
      <h1>{t(lang, "signUpTitle")}</h1>
      {stage === "form" && (
        <form className="form" onSubmit={submit}>
          <Field label={t(lang, "email")} type="email" value={email} onChange={setEmail} autoComplete="email" />
          <Field label={t(lang, "password")} type="password" value={password} onChange={setPassword} autoComplete="new-password" />
          <Field label={t(lang, "displayName")} value={displayName} onChange={setDisplayName} autoComplete="nickname" />
          {human.widget(siteKey)}
          <button type="submit" disabled={busy || !config || (!!siteKey && !human.token)}>
            {t(lang, "signUp")}
          </button>
        </form>
      )}
      {stage === "code" && (
        <form className="form" onSubmit={confirm}>
          <p>{t(lang, "codeSent")}</p>
          <Field label={t(lang, "code")} value={code} onChange={setCode} autoComplete="one-time-code" />
          <button type="submit" disabled={busy}>
            {t(lang, "confirm")}
          </button>
        </form>
      )}
      {stage === "done" && <p>{t(lang, "confirmedSignIn")}</p>}
      {error && (
        <p className="error" role="alert">
          {t(lang, error)}
        </p>
      )}
      <p>
        {t(lang, "haveAccount")} <a href="/signin">{t(lang, "signIn")}</a>
      </p>
    </main>
  );
}

/** The page /signin (R36). */
export function SignIn() {
  const { lang } = useLang();
  const config = useConfig();
  const human = useHumanCheck();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<Key | null>(null);
  const [busy, setBusy] = useState(false);
  const siteKey = config?.turnstileSiteKey ?? null;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const err = await signInAndGo(email, password, human.token);
    human.used();
    setError(err);
    setBusy(false);
  }

  return (
    <main className="page auth">
      <h1>{t(lang, "signInTitle")}</h1>
      <form className="form" onSubmit={submit}>
        <Field label={t(lang, "email")} type="email" value={email} onChange={setEmail} autoComplete="email" />
        <Field label={t(lang, "password")} type="password" value={password} onChange={setPassword} autoComplete="current-password" />
        {human.widget(siteKey)}
        <button type="submit" disabled={busy || !config || (!!siteKey && !human.token)}>
          {t(lang, "signIn")}
        </button>
      </form>
      {error && (
        <p className="error" role="alert">
          {t(lang, error)}
        </p>
      )}
      {config?.email && (
        <p>
          <a href="/forgot-password">{t(lang, "forgotPassword")}</a>
        </p>
      )}
      <p>
        {t(lang, "noAccount")} <a href="/signup">{t(lang, "signUp")}</a>
      </p>
    </main>
  );
}

/** The page /forgot-password (R36, R37). It shows no form without an email provider. */
export function ForgotPassword() {
  const { lang } = useLang();
  const config = useConfig();
  const human = useHumanCheck();
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [stage, setStage] = useState<"email" | "code" | "done">("email");
  const [error, setError] = useState<Key | null>(null);
  const [busy, setBusy] = useState(false);
  const siteKey = config?.turnstileSiteKey ?? null;

  async function send(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const r = await api("POST", "/api/password/forgot", { email, turnstileToken: human.token ?? undefined });
    human.used();
    if (r.status === 200) setStage("code");
    else setError(errorKey(r));
    setBusy(false);
  }

  async function reset(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const r = await api("POST", "/api/password/reset", { email, code: code.trim(), password });
    if (r.status === 200) setStage("done");
    else setError(errorKey(r));
    setBusy(false);
  }

  return (
    <main className="page auth">
      <h1>{t(lang, "forgotTitle")}</h1>
      {config && !config.email && <p>{t(lang, "noReset")}</p>}
      {config?.email && stage === "email" && (
        <form className="form" onSubmit={send}>
          <Field label={t(lang, "email")} type="email" value={email} onChange={setEmail} autoComplete="email" />
          {human.widget(siteKey)}
          <button type="submit" disabled={busy || (!!siteKey && !human.token)}>
            {t(lang, "sendCode")}
          </button>
        </form>
      )}
      {config?.email && stage === "code" && (
        <form className="form" onSubmit={reset}>
          <p>{t(lang, "resetCodeSent")}</p>
          <Field label={t(lang, "code")} value={code} onChange={setCode} autoComplete="one-time-code" />
          <Field label={t(lang, "newPassword")} type="password" value={password} onChange={setPassword} autoComplete="new-password" />
          <button type="submit" disabled={busy}>
            {t(lang, "resetPassword")}
          </button>
        </form>
      )}
      {stage === "done" && <p>{t(lang, "resetDone")}</p>}
      {error && (
        <p className="error" role="alert">
          {t(lang, error)}
        </p>
      )}
      <p>
        <a href="/signin">{t(lang, "signIn")}</a>
      </p>
    </main>
  );
}

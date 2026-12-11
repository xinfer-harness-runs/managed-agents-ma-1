import { useState, type FormEvent } from "react";
import { useLang } from "./lang.js";
import { t } from "./lib/i18n.js";
import { nav } from "./lib/nav.js";

export function Home() {
  const { lang } = useLang();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function start(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setFailed(false);
    try {
      const res = await fetch("/api/bot-tables", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ displayName: name }),
      });
      if (!res.ok) throw new Error(String(res.status));
      const body = await res.json();
      nav.go("/play/" + encodeURIComponent(body.tableId) + "?token=" + encodeURIComponent(body.seatToken));
    } catch {
      setFailed(true);
      setBusy(false);
    }
  }

  return (
    <main className="page home">
      <h1>{t(lang, "title")}</h1>
      <p>{t(lang, "tagline")}</p>
      <form onSubmit={start} className="home-form">
        <label>
          {t(lang, "displayName")}
          <input type="text" value={name} maxLength={24} onChange={(e) => setName(e.target.value)} autoComplete="nickname" />
        </label>
        <button type="submit" disabled={busy}>
          {t(lang, "startTable")}
        </button>
        {busy && <p>{t(lang, "starting")}</p>}
        {failed && <p className="error">{t(lang, "startFailed")}</p>}
      </form>
      <p>
        <a href="/about">{t(lang, "about")}</a>
      </p>
    </main>
  );
}

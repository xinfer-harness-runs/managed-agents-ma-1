import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { t, type Lang } from "./lib/i18n.js";

const KEY = "guandan.lang";

const LangContext = createContext<{ lang: Lang; setLang: (l: Lang) => void }>({ lang: "en", setLang: () => {} });

function initialLang(): Lang {
  try {
    return localStorage.getItem(KEY) === "zh" ? "zh" : "en";
  } catch {
    return "en";
  }
}

export function LangProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(initialLang);
  useEffect(() => {
    document.documentElement.lang = lang === "zh" ? "zh-CN" : "en";
  }, [lang]);
  const setLang = (l: Lang) => {
    try {
      localStorage.setItem(KEY, l);
    } catch {
      // The choice then holds for this page only.
    }
    setLangState(l);
  };
  return <LangContext.Provider value={{ lang, setLang }}>{children}</LangContext.Provider>;
}

export function useLang() {
  return useContext(LangContext);
}

/** The language button, in the page's top-right corner (R28). */
export function LangButton() {
  const { lang, setLang } = useLang();
  return (
    <button type="button" className="lang-button" onClick={() => setLang(lang === "en" ? "zh" : "en")}>
      {t(lang, "langButton")}
    </button>
  );
}

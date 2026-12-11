import { useEffect } from "react";
import { Home } from "./Home.js";
import { About } from "./About.js";
import { TablePage } from "./TablePage.js";
import { LangButton, useLang } from "./lang.js";
import { t } from "./lib/i18n.js";

export function App() {
  const { lang } = useLang();
  const path = window.location.pathname;
  const play = /^\/play\/([^/]+)\/?$/.exec(path);
  useEffect(() => {
    document.title = t(lang, "title");
  }, [lang]);
  let page;
  if (play) page = <TablePage tableId={decodeURIComponent(play[1])} />;
  else if (path === "/about" || path === "/about/") page = <About />;
  else page = <Home />;
  return (
    <>
      <LangButton />
      {page}
    </>
  );
}

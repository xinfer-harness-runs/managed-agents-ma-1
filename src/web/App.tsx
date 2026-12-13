import { useEffect, useSyncExternalStore } from "react";
import { Home } from "./Home.js";
import { About } from "./About.js";
import { TablePage } from "./TablePage.js";
import { ForgotPassword, SignIn, SignUp } from "./AuthPages.js";
import { PrivateTable } from "./PrivateTable.js";
import { LangButton, useLang } from "./lang.js";
import { t } from "./lib/i18n.js";
import { onNavigate } from "./lib/nav.js";
import { voice } from "./lib/voice.js";

const currentUrl = () => window.location.pathname + window.location.search;

export function App() {
  const { lang } = useLang();
  useSyncExternalStore(onNavigate, currentUrl);
  const path = window.location.pathname;
  const play = /^\/play\/([^/]+)\/?$/.exec(path);
  const lobby = /^\/tables\/([^/]+)\/?$/.exec(path);
  const page_ = path.replace(/\/+$/, "") || "/";
  useEffect(() => {
    document.title = t(lang, "title");
  }, [lang]);
  // The room's voice lasts while the person is on its table's pages (R56).
  const tableId = play ? decodeURIComponent(play[1]) : lobby ? decodeURIComponent(lobby[1]) : null;
  useEffect(() => {
    if (voice.tableId !== null && voice.tableId !== tableId) voice.stop();
  }, [tableId]);
  let page;
  if (play) page = <TablePage tableId={decodeURIComponent(play[1])} />;
  else if (lobby) page = <PrivateTable tableId={decodeURIComponent(lobby[1])} />;
  else if (page_ === "/about") page = <About />;
  else if (page_ === "/signup") page = <SignUp />;
  else if (page_ === "/signin") page = <SignIn />;
  else if (page_ === "/forgot-password") page = <ForgotPassword />;
  else page = <Home />;
  return (
    <>
      <LangButton />
      {page}
    </>
  );
}

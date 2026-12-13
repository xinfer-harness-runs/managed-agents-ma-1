import { createRoot } from "react-dom/client";
import { App } from "./App.js";
import { LangProvider } from "./lang.js";
import "./styles.css";

createRoot(document.getElementById("root")!).render(
  <LangProvider>
    <App />
  </LangProvider>,
);

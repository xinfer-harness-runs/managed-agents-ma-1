import { useEffect, useState } from "react";

export interface ServerConfig {
  email: boolean;
  turnstileSiteKey: string | null;
}

/** Whether the server has an email provider and Turnstile (section 4.1); null while it loads. */
export function useConfig(): ServerConfig | null {
  const [config, setConfig] = useState<ServerConfig | null>(null);
  useEffect(() => {
    let live = true;
    fetch("/api/config")
      .then((r) => r.json())
      .catch(() => ({ email: false, turnstileSiteKey: null }))
      .then((c) => live && setConfig(c));
    return () => {
      live = false;
    };
  }, []);
  return config;
}

import { useEffect, useSyncExternalStore } from "react";
import { useLang } from "./lang.js";
import { t, type Key } from "./lib/i18n.js";
import { voice } from "./lib/voice.js";

/** The alert of R55 for a microphone the page couldn't get. */
export function micProblemKey(r: "denied" | "unsupported"): Key {
  return r === "denied" ? "micNeeded" : "micUnsupported";
}

/** The alert of R55, with the reason. */
export function MicAlert({ problem, onRetry }: { problem: Key; onRetry?: () => void }) {
  const { lang } = useLang();
  return (
    <div role="alert" className="voice-alert">
      {t(lang, problem)}
      {onRetry && (
        <>
          {" "}
          <button type="button" className="link-button" onClick={onRetry}>
            {t(lang, "tryAgain")}
          </button>
        </>
      )}
    </div>
  );
}

/**
 * Room voice for a seated person (R56 to R58): the button "Mute" and the slider "Room volume". It keeps the voice
 * the page has, or starts it, as after a reload.
 */
export function VoiceControls({ tableId, token }: { tableId: string; token: string }) {
  const { lang } = useLang();
  const snap = useSyncExternalStore(voice.subscribe, voice.snapshot);
  useEffect(() => {
    void voice.ensure(tableId, token);
  }, [tableId, token]);
  const problem = snap.tableId === tableId && (snap.status === "denied" || snap.status === "unsupported") ? snap.status : null;
  return (
    <div className="voice-bar">
      {problem && <MicAlert problem={micProblemKey(problem)} onRetry={() => void voice.retry(tableId, token)} />}
      <button type="button" className="mute" aria-pressed={snap.muted} onClick={() => voice.setMuted(!snap.muted)}>
        {t(lang, "mute")}
      </button>
      <label className="volume">
        <span aria-hidden="true">{t(lang, "roomVolume")}</span>
        <input
          type="range"
          min={0}
          max={100}
          step={1}
          value={snap.volume}
          aria-label={t(lang, "roomVolume")}
          onChange={(e) => voice.setVolume(Number(e.target.value))}
        />
      </label>
    </div>
  );
}

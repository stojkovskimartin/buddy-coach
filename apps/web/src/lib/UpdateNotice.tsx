import { useEffect, useRef, useState } from "react";

import { useI18n } from "../i18n";
import { reloadPage } from "./reload";

/** At most one question to the server in this time. */
export const CHECK_EVERY_MS = 15 * 60_000;

const APP_SCRIPT = /<script[^>]*\ssrc="(\/assets\/[^"]+\.js)"/;

/** The script this tab runs; null in development, where its name never changes. */
function runningScript(): string | null {
  const src = document.querySelector('script[type="module"][src]')?.getAttribute("src");
  return src?.startsWith("/assets/") ? src : null;
}

/** The script a page load would run now; null when unknown (offline, or another page answered). */
async function currentScript(): Promise<string | null> {
  try {
    const answer = await fetch("/", { cache: "no-store", credentials: "omit" });
    return answer.ok ? (APP_SCRIPT.exec(await answer.text())?.[1] ?? null) : null;
  } catch {
    return null;
  }
}

/** A tab left open runs the web app it was loaded with, also after an update of the server. When
 * the tab is shown again, this looks for a newer one and offers to reload; it never reloads by
 * itself, so nothing typed is lost and no reload can repeat. */
export function UpdateNotice() {
  const { t } = useI18n();
  const [newer, setNewer] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const asked = useRef(-Infinity);

  useEffect(() => {
    const running = runningScript();
    if (!running) return;
    let active = true;
    const onVisible = () => {
      const now = performance.now();
      if (document.visibilityState !== "visible" || now - asked.current < CHECK_EVERY_MS) return;
      asked.current = now;
      void currentScript().then((script) => active && script && setNewer(script === running ? null : script));
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  return (
    <div aria-live="polite">
      {newer && newer !== dismissed && (
        <div className="update-notice">
          <p>{t.update.text}</p>
          <div className="actions">
            <button type="button" className="small-button" onClick={reloadPage}>
              {t.broken.reload}
            </button>
            <button type="button" className="ghost small-button" onClick={() => setDismissed(newer)}>
              {t.update.later}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

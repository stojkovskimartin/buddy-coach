import { useEffect, useState } from "react";

import { useI18n } from "../i18n";

/** Most sessions are restored sooner: nothing flashes then. */
export const RESTORING_DELAY_MS = 400;

/** Shown while the session is restored after a page load. The status is there from the start, so
 * screen readers announce the text when it comes. */
export function Restoring() {
  const { t } = useI18n();
  const [late, setLate] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setLate(true), RESTORING_DELAY_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    <div role="status" className="restoring">
      {late && (
        <>
          <span className="spinner" aria-hidden="true" />
          <p>{t.loading}</p>
        </>
      )}
    </div>
  );
}

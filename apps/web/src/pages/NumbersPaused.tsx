import { Link } from "react-router-dom";

import { useI18n } from "../i18n";

/** In place of food and body-weight numbers while the app hides them (ADR-0021): one quiet sentence
 * and the way to help. The numbers to call are always on the coach's page, the button that ends the
 * pause too. Nothing here says why. */
export function NumbersPaused() {
  const { s } = useI18n();
  return (
    <div>
      <p className="muted">{s.numbersPaused}</p>
      <p className="small">
        <Link to="/coach">{s.helpContacts}</Link>
      </p>
    </div>
  );
}

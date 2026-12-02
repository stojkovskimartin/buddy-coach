import { useEffect, useState } from "react";
import { Link } from "react-router-dom";

import { useI18n } from "../i18n";
import { LanguageSwitcher } from "../i18n/LanguageSwitcher";
import { useSession } from "../lib/session";
import { recipientLabel } from "./Consent";

/** The privacy notice, public (also before an account exists). Logged in, it names who
 * receives the coach's data on this server. */
export function PrivacyPage() {
  const { api, loggedIn } = useSession();
  const { t } = useI18n();
  const p = t.privacy;
  const [recipient, setRecipient] = useState<string | null>(null);
  /** Who receives meal photos; null when unknown, false when this server does not recognise food. */
  const [photoRecipient, setPhotoRecipient] = useState<string | false | null>(null);

  useEffect(() => {
    if (!loggedIn) return;
    let active = true;
    api.getConsents().then(
      (c) => active && setRecipient(c.ai_recipient),
      () => undefined, // the generic wording stays
    );
    api.recognitionStatus().then(
      (s) => active && setPhotoRecipient(s.enabled && s.provider_label ? s.provider_label : false),
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [api, loggedIn]);

  return (
    <main className="card stack privacy-notice">
      {!loggedIn && <LanguageSwitcher />}
      <h1>{p.title}</h1>
      <p className="muted">{p.draft}</p>

      <h2>{p.whatTitle}</h2>
      <ul>
        {p.what.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>

      <h2>{p.purposesTitle}</h2>
      <ul>
        {p.purposes.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>

      <h2>{p.basisTitle}</h2>
      <p>{p.basis}</p>
      <p>{p.basisMore}</p>

      <h2>{p.recipientsTitle}</h2>
      <ul>
        <li>{p.aiRecipient(recipient === null ? p.aiRecipientUnknown : recipientLabel(recipient, t))}</li>
        {photoRecipient !== false && (
          <li>
            {p.photoRecipient(photoRecipient === null ? p.photoRecipientUnknown : recipientLabel(photoRecipient, t))}
          </li>
        )}
        <li>{p.openFoodFacts}</li>
        <li>{p.connected}</li>
      </ul>

      <h2>{p.retentionTitle}</h2>
      <p>{p.retention}</p>
      <p>{p.logs}</p>

      <h2>{p.rightsTitle}</h2>
      <p>{p.rights}</p>

      <h2>{p.adultsTitle}</h2>
      <p>{p.adults}</p>

      <h2>{p.controllerTitle}</h2>
      <p>{p.controller}</p>

      <p>
        <Link to={loggedIn ? "/settings" : "/login"}>{p.back}</Link>
      </p>
    </main>
  );
}

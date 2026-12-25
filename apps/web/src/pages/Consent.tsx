import type { Consent, ConsentPurpose, Consents } from "@buddy/api-client";
import { Fragment, useCallback, useEffect, useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";

import { failure, useI18n, useMessage } from "../i18n";
import { saveInProfile } from "../i18n/LanguageSwitcher";
import type { Messages } from "../i18n/messages";
import { Loading } from "../lib/Loading";
import { useSession } from "../lib/session";

/** The server's fixed `ai_recipient` values, by catalog key; any other value is a host name. */
const RECIPIENTS: Record<string, keyof Messages["recipients"]> = {
  "none: answers come from the app itself": "dev",
  "none: a model on this server": "local",
  "Anthropic (USA)": "anthropic",
  "the AI provider this server uses": "unknown",
};

/** Who receives the coach's data, in the language in use. */
export function recipientLabel(value: string, t: Messages): string {
  const key = RECIPIENTS[value];
  return key ? t.recipients[key] : value;
}

export function findConsent(consents: Consents | null, purpose: ConsentPurpose): Consent | undefined {
  return consents?.consents.find((c) => c.purpose === purpose);
}

/** The user's consents; `null` until loaded (or when loading failed, with `error` set). */
export function useConsents() {
  const { api, loggedIn, healthConsentChanged } = useSession();
  const { locale } = useI18n();
  const [consents, setConsents] = useState<Consents | null>(null);
  const [error, setError] = useMessage();

  const load = useCallback(async () => {
    try {
      setConsents(await api.getConsents());
      setError(null);
    } catch (e) {
      setError(failure(e));
    }
  }, [api]);

  useEffect(() => {
    if (loggedIn) void load();
    else setConsents(null); // never show another account's consents after a switch
  }, [load, loggedIn]);

  /** Give or withdraw one consent and update the list. */
  const set = useCallback(
    async (purpose: ConsentPurpose, granted: boolean) => {
      const updated = await api.setConsent(purpose, granted);
      setConsents((current) =>
        current
          ? { ...current, consents: current.consents.map((c) => (c.purpose === purpose ? updated : c)) }
          : current,
      );
      if (purpose === "health_data") {
        healthConsentChanged(updated.current);
        // A language chosen while the profile was refused is saved now, so the coach follows it.
        if (updated.current) void saveInProfile(api, locale);
      }
      return updated;
    },
    [api, healthConsentChanged, locale],
  );

  return { consents, error, reload: load, set };
}

/** Pages a user without the health-data consent may still open. */
const OPEN_PATHS = ["/settings", "/privacy"];

/** Logged-in users without the current health-data consent see one consent screen: when the
 * consents say so on load, and whenever the server refuses a call for want of it (403
 * `consent_required`, purpose `health_data`). Agreeing loads the page again; Settings (download
 * or delete the data) and the privacy notice stay reachable. */
export function ConsentGate({ children }: { children: ReactNode }) {
  const { loggedIn, healthConsent, consentEpoch } = useSession();
  const { pathname } = useLocation();
  const { t } = useI18n();
  const { consents, error, reload, set } = useConsents();
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useMessage();
  // Only gated pages remount when the consent comes back; Settings and the notice keep their state.
  const page = <Fragment key={consentEpoch}>{children}</Fragment>;

  if (!loggedIn || OPEN_PATHS.includes(pathname)) return <>{children}</>;
  if (error)
    return (
      <main className="card">
        <p role="alert" className="error">
          {error}
        </p>
        <button type="button" className="secondary" onClick={() => void reload()}>
          {t.tryAgain}
        </button>
      </main>
    );
  if (!consents) return <Loading />;
  const health = findConsent(consents, "health_data");
  if (healthConsent ?? health?.current) return page;

  async function agree() {
    setBusy(true);
    setSaveError(null);
    try {
      await set("health_data", true);
    } catch (e) {
      setSaveError(failure(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="card stack" aria-labelledby="consent-gate-title">
      <h1 id="consent-gate-title">{t.consentGate.title}</h1>
      {health?.granted && !health.current && <p>{t.consentGate.agreedBefore}</p>}
      <p>{t.consentGate.text}</p>
      <p>{t.consentGate.kept}</p>
      <p>
        <Link to="/privacy">{t.login.noticeLink}</Link>
      </p>
      {saveError && (
        <p role="alert" className="error">
          {saveError}
        </p>
      )}
      <div className="actions">
        <button type="button" disabled={busy} onClick={() => void agree()}>
          {busy ? t.consentGate.agreeing : t.consentGate.agree}
        </button>
      </div>
      <p className="muted">
        {t.consentGate.instead} <Link to="/settings">{t.consentGate.settingsLink}</Link>
      </p>
    </main>
  );
}

/** Asks for the AI coach consent in place of the message box. */
export function AiConsentCard({
  recipient,
  onAllow,
}: {
  /** The server's `ai_recipient`; unknown when the consents could not be loaded. */
  recipient: string | undefined;
  onAllow: () => Promise<void>;
}) {
  const { t } = useI18n();
  return (
    <ConsentCard
      id="ai-consent-title"
      title={t.coach.consentTitle}
      text={t.coach.consentText(recipient === undefined ? t.privacy.aiRecipientUnknown : recipientLabel(recipient, t))}
      stillOff={t.coach.stillOff}
      onAllow={onAllow}
    />
  );
}

/** Asks for one consent, naming who receives the data: Allow, or Not now. */
export function ConsentCard({
  id,
  title,
  text,
  stillOff,
  onAllow,
}: {
  id: string;
  title: string;
  text: string;
  /** Shown after "Not now". */
  stillOff: string;
  onAllow: () => Promise<void>;
}) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [declined, setDeclined] = useState(false);
  const [error, setError] = useMessage();

  async function allow() {
    setBusy(true);
    setError(null);
    try {
      await onAllow();
    } catch (e) {
      setError(failure(e));
      setBusy(false);
    }
  }

  return (
    <section className="consent-card" aria-labelledby={id}>
      <h2 id={id}>{title}</h2>
      <p>{text}</p>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <div className="actions">
        <button type="button" disabled={busy} onClick={() => void allow()}>
          {busy ? t.coach.allowing : t.coach.allow}
        </button>
        <button type="button" className="secondary" disabled={busy} onClick={() => setDeclined(true)}>
          {t.coach.notNow}
        </button>
      </div>
      {declined && <p className="muted">{stillOff}</p>}
    </section>
  );
}

import type { ConsentPurpose } from "@buddy/api-client";
import { formatDate } from "@buddy/shared";
import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";

import { failure, useI18n, useMessage } from "../i18n";
import { LanguageSwitcher } from "../i18n/LanguageSwitcher";
import { startDownload } from "../lib/saveFile";
import { useSession } from "../lib/session";
import { ThemeSwitcher } from "../lib/ThemeSwitcher";
import { ToLogin } from "../lib/ToLogin";
import { UnitsSwitcher } from "../lib/UnitsSwitcher";
import { ClearConversation } from "./ClearConversation";
import { findConsent, recipientLabel, useConsents } from "./Consent";
import { useRecognitionStatus } from "./Recognition";
import { SecurityCard } from "./SecurityCard";

/** Language, theme, two-step login, a copy of all data, and deleting the account. Reachable before onboarding,
 * so an account without a profile can still be deleted. */
export function SettingsPage() {
  const { loggedIn } = useSession();
  const { t, s } = useI18n();

  if (!loggedIn) return <ToLogin />;

  return (
    <main className="stack">
      <header className="page-header">
        <h1>{t.settings.title}</h1>
      </header>

      <section className="card" aria-labelledby="s-look">
        <h2 id="s-look">{t.settings.lookTitle}</h2>
        <div className="setting">
          <span>{t.shell.language}</span>
          <LanguageSwitcher />
        </div>
        <div className="setting">
          <span>{t.shell.theme}</span>
          <ThemeSwitcher />
        </div>
        <div className="setting">
          <span>{s.unitsLabel}</span>
          <UnitsSwitcher />
        </div>
        <p className="muted small">{s.unitsNote}</p>
      </section>

      <SecurityCard />
      <PrivacyCard />
      <ExportCard />
      <DeleteCard />
    </main>
  );
}

/** The health-data, AI coach and food-photo consents (switches) and the privacy notice. The
 * food-photo switch shows where recognition is on, or while the consent is given. */
function PrivacyCard() {
  const { t, locale } = useI18n();
  const { consents, error, set } = useConsents();
  const status = useRecognitionStatus();
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useMessage();
  const ai = findConsent(consents, "ai_coach");
  const allowed = ai?.current === true;
  const photos = findConsent(consents, "food_photos_ai");
  const photosAllowed = photos?.current === true;
  const health = findConsent(consents, "health_data");
  const healthAllowed = health?.current === true;
  const [confirmWithdraw, setConfirmWithdraw] = useState(false);

  async function toggle(purpose: ConsentPurpose, granted: boolean) {
    setBusy(true);
    setSaveError(null);
    try {
      await set(purpose, granted);
    } catch (e) {
      setSaveError(failure(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card" aria-labelledby="s-privacy">
      <h2 id="s-privacy">{t.settings.privacyTitle}</h2>
      {(error ?? saveError) && (
        <p role="alert" className="error">
          {error ?? saveError}
        </p>
      )}
      {consents && (
        <>
          <label className="checkbox">
            <input
              type="checkbox"
              role="switch"
              checked={healthAllowed}
              disabled={busy || confirmWithdraw}
              onChange={(e) => (e.target.checked ? void toggle("health_data", true) : setConfirmWithdraw(true))}
            />
            {t.settings.healthLabel}
          </label>
          {confirmWithdraw && (
            <div role="group" aria-label={t.settings.healthWithdraw} className="stack">
              <p>{t.settings.healthConfirm}</p>
              <div className="actions">
                <button
                  type="button"
                  className="danger"
                  disabled={busy}
                  onClick={() => {
                    setConfirmWithdraw(false);
                    void toggle("health_data", false);
                  }}
                >
                  {t.settings.healthWithdraw}
                </button>
                <button type="button" className="secondary" disabled={busy} onClick={() => setConfirmWithdraw(false)}>
                  {t.cancel}
                </button>
              </div>
            </div>
          )}
          <p className="muted">
            {healthAllowed && health?.changed_at
              ? t.settings.aiGiven(formatDate(new Date(health.changed_at), locale, "medium"))
              : t.settings.healthOff}
          </p>
          <label className="checkbox">
            <input
              type="checkbox"
              role="switch"
              checked={allowed}
              disabled={busy}
              onChange={(e) => void toggle("ai_coach", e.target.checked)}
            />
            {t.settings.aiLabel}
          </label>
          <p className="muted">
            {allowed && ai?.changed_at
              ? t.settings.aiGiven(formatDate(new Date(ai.changed_at), locale, "medium"))
              : t.settings.aiOff}{" "}
            {t.settings.aiRecipient(recipientLabel(consents.ai_recipient, t))}
          </p>
          {(status?.enabled || photosAllowed) && (
            <>
              <label className="checkbox">
                <input
                  type="checkbox"
                  role="switch"
                  checked={photosAllowed}
                  disabled={busy}
                  onChange={(e) => void toggle("food_photos_ai", e.target.checked)}
                />
                {t.settings.photosLabel}
              </label>
              <p className="muted">
                {photosAllowed && photos?.changed_at
                  ? t.settings.aiGiven(formatDate(new Date(photos.changed_at), locale, "medium"))
                  : t.settings.photosOff}
                {status?.provider_label ? ` ${t.settings.photosRecipient(recipientLabel(status.provider_label, t))}` : ""}
              </p>
            </>
          )}
        </>
      )}
      <ClearConversation label={t.settings.clearCoach} />
      <p>
        <Link to="/privacy">{t.settings.noticeLink}</Link>
      </p>
    </section>
  );
}

function ExportCard() {
  const { api } = useSession();
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useMessage();
  const [started, setStarted] = useState(false);

  async function download() {
    setBusy(true);
    setError(null);
    setStarted(false);
    try {
      startDownload(await api.exportDownload());
      setStarted(true);
    } catch (e) {
      setError(failure(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card" aria-labelledby="s-export">
      <h2 id="s-export">{t.settings.exportTitle}</h2>
      <p className="muted">{t.settings.exportText}</p>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <button type="button" className="secondary" disabled={busy} onClick={() => void download()}>
        {busy ? t.settings.exporting : t.settings.exportButton}
      </button>
      <p aria-live="polite" className="muted">
        {started ? t.settings.exportStarted : ""}
      </p>
    </section>
  );
}

function DeleteCard() {
  const { deleteAccount } = useSession();
  const { t } = useI18n();
  const [password, setPassword] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useMessage();

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await deleteAccount(password); // on success the login page takes over
    } catch (e) {
      setError(failure(e));
      setBusy(false);
    }
  }

  return (
    <section className="card" aria-labelledby="s-delete">
      <h2 id="s-delete">{t.settings.deleteTitle}</h2>
      <p>{t.settings.deleteText}</p>
      <ul>
        {t.settings.deleteItems.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
      <p className="muted">{t.settings.deleteHint}</p>
      <form onSubmit={submit} aria-label={t.settings.deleteTitle}>
        <label>
          {t.login.password}
          <input
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        <label className="checkbox">
          <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
          {t.settings.deleteConfirm}
        </label>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <div className="actions">
          <button type="submit" className="danger" disabled={busy || !confirmed || !password}>
            {busy ? t.settings.deleting : t.settings.deleteButton}
          </button>
        </div>
      </form>
    </section>
  );
}

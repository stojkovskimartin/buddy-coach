import type { ConsentPurpose } from "@buddy/api-client";
import { localToday } from "@buddy/shared";
import { useState, type FormEvent } from "react";
import { Link, Navigate } from "react-router-dom";

import { useI18n } from "../i18n";
import { LanguageSwitcher } from "../i18n/LanguageSwitcher";
import { errorMessage, useSession } from "../lib/session";
import { ThemeSwitcher } from "../lib/ThemeSwitcher";
import { findConsent, recipientLabel, useConsents } from "./Consent";
import { useRecognitionStatus } from "./Recognition";

/** Saves a downloaded file under its name (the browser asks where, or uses Downloads). */
function saveFile(file: Blob, name: string): void {
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0); // after the browser has started the download
}

/** Language, theme, a copy of all data, and deleting the account. Reachable before onboarding,
 * so an account without a profile can still be deleted. */
export function SettingsPage() {
  const { loggedIn } = useSession();
  const { t } = useI18n();

  if (!loggedIn) return <Navigate to="/login" replace />;

  return (
    <main className="stack">
      <header className="page-header">
        <h1>{t.settings.title}</h1>
      </header>

      <section className="card" aria-labelledby="s-look">
        <h2 id="s-look">{t.settings.lookTitle}</h2>
        <div className="actions">
          <span>{t.shell.language}</span>
          <LanguageSwitcher />
        </div>
        <div className="actions">
          <span>{t.shell.theme}</span>
          <ThemeSwitcher />
        </div>
      </section>

      <PrivacyCard />
      <ExportCard />
      <DeleteCard />
    </main>
  );
}

/** The health-data, AI coach and food-photo consents (switches) and the privacy notice. The
 * food-photo switch shows where recognition is on, or while the consent is given. */
function PrivacyCard() {
  const { t } = useI18n();
  const { consents, error, set } = useConsents();
  const status = useRecognitionStatus();
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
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
      setSaveError(errorMessage(e));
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
              ? t.settings.aiGiven(new Date(health.changed_at).toLocaleDateString(t.dateLocale))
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
              ? t.settings.aiGiven(new Date(ai.changed_at).toLocaleDateString(t.dateLocale))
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
                  ? t.settings.aiGiven(new Date(photos.changed_at).toLocaleDateString(t.dateLocale))
                  : t.settings.photosOff}
                {status?.provider_label ? ` ${t.settings.photosRecipient(recipientLabel(status.provider_label, t))}` : ""}
              </p>
            </>
          )}
        </>
      )}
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
  const [error, setError] = useState<string | null>(null);

  async function download() {
    setBusy(true);
    setError(null);
    try {
      saveFile(await api.exportData(), `buddy-coach-export-${localToday()}.json`);
    } catch (e) {
      setError(errorMessage(e));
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
    </section>
  );
}

function DeleteCard() {
  const { deleteAccount } = useSession();
  const { t } = useI18n();
  const [password, setPassword] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await deleteAccount(password); // on success the login page takes over
    } catch (e) {
      setError(errorMessage(e));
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

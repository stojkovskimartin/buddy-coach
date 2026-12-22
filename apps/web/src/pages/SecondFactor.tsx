import type { MfaMethod, MfaRequired } from "@buddy/api-client";
import { ApiError } from "@buddy/api-client";
import { formatMoment } from "@buddy/shared";
import { useState, type FormEvent } from "react";

import { failure, useI18n, useMessage, type TextPick } from "../i18n";
import { useSession } from "../lib/session";
import { CodeField, retryAfter, useCountdown } from "./AuthParts";

/**
 * The second step of a login or a password reset: the code from the authenticator app, or a
 * recovery code. The `mfa_token` of `challenge` stays in this component's memory only. An expired
 * or burned step (`mfa_expired`) sends the user back to start again. "Lost your phone and recovery
 * codes?" starts the 7-day recovery (ADR-0018) and shows the date from which a reset removes it.
 */
export function SecondFactor({
  challenge,
  intro,
  onSubmit,
  onExpired,
  onBack,
}: {
  challenge: MfaRequired;
  intro: string;
  onSubmit: (mfaToken: string, method: MfaMethod, code: string) => Promise<void>;
  /** The step is gone: show the first step again with `message`. */
  onExpired: (message: TextPick) => void;
  onBack: () => void;
}) {
  const { t } = useI18n();
  const [lost, setLost] = useState(false);
  const [method, setMethod] = useState<MfaMethod>("totp");
  const [code, setCode] = useState("");
  const [error, setError] = useMessage();
  const [busy, setBusy] = useState(false);
  const [wait, startWait] = useCountdown();
  const recovery = method === "recovery_code";
  const canUseRecovery = challenge.methods?.includes("recovery_code") ?? true;

  function switchMethod() {
    setMethod(recovery ? "totp" : "recovery_code");
    setCode("");
    setError(null);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await onSubmit(challenge.mfa_token, method, code);
    } catch (e) {
      setBusy(false);
      if (e instanceof ApiError && e.code === "mfa_expired") {
        onExpired(({ t }) => t.mfa.expired);
        return;
      }
      const seconds = retryAfter(e);
      if (seconds) startWait(seconds);
      setError(e instanceof ApiError && e.code === "invalid_code" ? ({ t }) => t.mfa.wrongCode : failure(e));
      setCode("");
    }
  }

  if (lost)
    return (
      <LostPhone mfaToken={challenge.mfa_token} onExpired={onExpired} onBack={() => setLost(false)} onDone={onBack} />
    );

  return (
    <>
      <h1>{t.mfa.title}</h1>
      <p className="muted">{recovery ? t.mfa.recoveryText : intro}</p>
      <form onSubmit={submit} aria-label={t.mfa.form}>
        {recovery ? (
          <label>
            {t.mfa.recoveryCode}
            <input
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              maxLength={32}
              required
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
          </label>
        ) : (
          <CodeField label={t.mfa.appCode} value={code} onChange={setCode} />
        )}
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <button type="submit" disabled={busy || wait > 0} className="block">
          {busy ? t.login.busy : wait > 0 ? t.verify.retryIn(wait) : t.mfa.confirm}
        </button>
      </form>
      {canUseRecovery && (
        <button type="button" className="ghost" onClick={switchMethod}>
          {recovery ? t.mfa.useApp : t.mfa.useRecovery}
        </button>
      )}
      <button type="button" className="link small" onClick={() => setLost(true)}>
        {t.mfa.lostLink}
      </button>
      <button type="button" className="ghost" onClick={onBack}>
        {t.verify.back}
      </button>
    </>
  );
}

/** The phone and the recovery codes are lost: start the 7-day wait, then show its date. */
function LostPhone({
  mfaToken,
  onExpired,
  onBack,
  onDone,
}: {
  mfaToken: string;
  onExpired: (message: TextPick) => void;
  onBack: () => void;
  /** After starting: the step is used up, so leave it. */
  onDone: () => void;
}) {
  const { api } = useSession();
  const { t, locale } = useI18n();
  const [eligibleAt, setEligibleAt] = useState<string | null>(null);
  const [error, setError] = useMessage();
  const [busy, setBusy] = useState(false);

  async function start() {
    setError(null);
    setBusy(true);
    try {
      setEligibleAt(await api.startMfaRecovery(mfaToken));
    } catch (e) {
      if (e instanceof ApiError && e.code === "mfa_expired") {
        onExpired(({ t }) => t.mfa.expired);
        return;
      }
      setError(failure(e));
    } finally {
      setBusy(false);
    }
  }

  const when = eligibleAt ? new Date(eligibleAt) : null;
  return (
    <>
      <h1>{t.mfa.lostTitle}</h1>
      {when ? (
        <p role="status" className="notice">
          {when.getTime() <= Date.now() ? t.mfa.lostReady : t.mfa.lostPending(formatMoment(when, locale))}
        </p>
      ) : (
        <>
          <p className="muted">{t.mfa.lostText}</p>
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          <button type="button" className="block" disabled={busy} onClick={() => void start()}>
            {busy ? t.login.busy : t.mfa.lostStart}
          </button>
        </>
      )}
      <button type="button" className="ghost" onClick={when ? onDone : onBack}>
        {when ? t.verify.back : t.mfa.lostBack}
      </button>
    </>
  );
}

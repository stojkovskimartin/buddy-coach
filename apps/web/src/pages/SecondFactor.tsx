import type { MfaMethod, MfaRequired } from "@buddy/api-client";
import { ApiError } from "@buddy/api-client";
import { useState, type FormEvent } from "react";

import { useI18n } from "../i18n";
import { errorMessage } from "../lib/session";
import { CodeField, retryAfter, useCountdown } from "./AuthParts";

/**
 * The second step of a login or a password reset: the code from the authenticator app, or a
 * recovery code. The `mfa_token` of `challenge` stays in this component's memory only. An expired
 * or burned step (`mfa_expired`) sends the user back to start again.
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
  onExpired: (message: string) => void;
  onBack: () => void;
}) {
  const { t } = useI18n();
  const [method, setMethod] = useState<MfaMethod>("totp");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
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
        onExpired(t.mfa.expired);
        return;
      }
      const seconds = retryAfter(e);
      if (seconds) startWait(seconds);
      setError(e instanceof ApiError && e.code === "invalid_code" ? t.mfa.wrongCode : errorMessage(e));
      setCode("");
    }
  }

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
      <button type="button" className="ghost" onClick={onBack}>
        {t.verify.back}
      </button>
    </>
  );
}

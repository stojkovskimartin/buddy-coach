import type { MfaStatus, TotpSetup } from "@buddy/api-client";
// TODO(rebase): the connections hub uses `qrcode-generator`; switch to it here and drop `qrcode`
// so the repository has one QR library.
import { toString as qrSvg } from "qrcode";
import { useCallback, useEffect, useState, type FormEvent } from "react";

import { useI18n } from "../i18n";
import { saveFile } from "../lib/saveFile";
import { errorMessage, useSession } from "../lib/session";
import { CodeField } from "./AuthParts";

type Step =
  | { kind: "idle" }
  | { kind: "password" }
  | { kind: "scan"; setup: TotpSetup }
  | { kind: "codes"; codes: string[] }
  | { kind: "disable" }
  | { kind: "renew" };

/** The `otpauth://` link as a QR code, drawn here as an SVG data URL (allowed by the CSP's
 * `img-src data:`); the secret never leaves the page. */
function useQrCode(uri: string): string | null {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    qrSvg(uri, { type: "svg", errorCorrectionLevel: "M", margin: 2 })
      .then((svg) => {
        if (current) setSrc(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`);
      })
      .catch(() => {
        if (current) setSrc(null); // the key below can still be typed in
      });
    return () => {
      current = false;
    };
  }, [uri]);
  return src;
}

/**
 * Two-step login: turned on with the password, the QR code (or key) and a first code from the
 * app; then ten recovery codes are shown once. Turning it off and new codes need the password and
 * a code. While it is off, a short nudge says why to turn it on.
 */
export function SecurityCard() {
  const { api, logout } = useSession();
  const { t } = useI18n();
  const [status, setStatus] = useState<MfaStatus | null>(null);
  const [step, setStep] = useState<Step>({ kind: "idle" });
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setStatus(await api.mfaStatus());
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [api]);

  useEffect(() => {
    void load();
  }, [load]);

  function go(next: Step) {
    setError(null);
    setStep(next);
  }

  /** Whether the codes on screen come from turning two-step login on (not from new codes). */
  const enabling = status?.totp === false;
  const heading = status && !status.totp && step.kind === "idle" ? t.security.nudgeTitle : t.security.title;

  return (
    <section className="card" aria-labelledby="s-security">
      <h2 id="s-security">{heading}</h2>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {status && step.kind === "idle" && (
        <>
          <p className={status.totp ? undefined : "muted"}>
            {status.totp ? `${t.security.on} ${t.security.codesLeft(status.recovery_codes_left)}` : t.security.nudgeText}
          </p>
          <div className="actions">
            {status.totp ? (
              <>
                <button type="button" className="secondary" onClick={() => go({ kind: "renew" })}>
                  {t.security.renew}
                </button>
                <button type="button" className="secondary" onClick={() => go({ kind: "disable" })}>
                  {t.security.disable}
                </button>
              </>
            ) : (
              <button type="button" onClick={() => go({ kind: "password" })}>
                {t.security.enable}
              </button>
            )}
          </div>
        </>
      )}
      {step.kind === "password" && (
        <PasswordStep
          onCancel={() => go({ kind: "idle" })}
          onError={setError}
          onDone={(setup) => go({ kind: "scan", setup })}
        />
      )}
      {step.kind === "scan" && (
        <ScanStep
          setup={step.setup}
          onCancel={() => go({ kind: "idle" })}
          onError={setError}
          onDone={(codes) => go({ kind: "codes", codes })}
        />
      )}
      {(step.kind === "disable" || step.kind === "renew") && (
        <ChangeStep
          kind={step.kind}
          onCancel={() => go({ kind: "idle" })}
          onError={setError}
          onDone={(codes) => {
            // Turning it off ended every session (this one too): log in again.
            if (codes) go({ kind: "codes", codes });
            else void logout("mfaChanged");
          }}
        />
      )}
      {step.kind === "codes" && (
        <RecoveryCodes
          codes={step.codes}
          onDone={() => {
            // Turning it on ended every session (this one too): log in again with the app's code.
            // New codes for an account that had it on already keep the session.
            if (enabling) void logout("mfaChanged");
            else {
              go({ kind: "idle" });
              void load();
            }
          }}
        />
      )}
    </section>
  );
}

interface StepProps<T> {
  onCancel: () => void;
  onError: (message: string | null) => void;
  onDone: (result: T) => void;
}

function useSubmit(onError: (message: string | null) => void) {
  const [busy, setBusy] = useState(false);
  const run = useCallback(
    async (task: () => Promise<void>) => {
      onError(null);
      setBusy(true);
      try {
        await task();
      } catch (e) {
        onError(errorMessage(e));
      } finally {
        setBusy(false);
      }
    },
    [onError],
  );
  return [busy, run] as const;
}

function PasswordStep({ onCancel, onError, onDone }: StepProps<TotpSetup>) {
  const { api } = useSession();
  const { t } = useI18n();
  const [password, setPassword] = useState("");
  const [busy, run] = useSubmit(onError);

  function submit(event: FormEvent) {
    event.preventDefault();
    void run(async () => onDone(await api.startTotp(password)));
  }

  return (
    <form onSubmit={submit} aria-label={t.security.enableForm}>
      <p className="muted">{t.security.passwordFirst}</p>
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
      <div className="actions">
        <button type="submit" disabled={busy || !password}>
          {busy ? t.security.busy : t.security.next}
        </button>
        <button type="button" className="ghost" onClick={onCancel}>
          {t.cancel}
        </button>
      </div>
    </form>
  );
}

function ScanStep({ setup, onCancel, onError, onDone }: StepProps<string[]> & { setup: TotpSetup }) {
  const { api } = useSession();
  const { t } = useI18n();
  const qr = useQrCode(setup.otpauth_uri);
  const [code, setCode] = useState("");
  const [busy, run] = useSubmit(onError);

  function submit(event: FormEvent) {
    event.preventDefault();
    void run(async () => onDone(await api.confirmTotp(code)));
  }

  return (
    <form onSubmit={submit} aria-label={t.security.enableForm}>
      <p>{t.security.scan}</p>
      {qr && <img className="qr-code" src={qr} alt={t.security.qrAlt} width={200} height={200} />}
      <p>
        {t.security.key}: <code className="secret-key">{setup.secret.replace(/(.{4})(?=.)/g, "$1 ")}</code>
      </p>
      <p className="muted">{t.security.confirmText}</p>
      <CodeField label={t.mfa.appCode} value={code} onChange={setCode} />
      <div className="actions">
        <button type="submit" disabled={busy || code.length !== 6}>
          {busy ? t.security.busy : t.security.confirm}
        </button>
        <button type="button" className="ghost" onClick={onCancel}>
          {t.cancel}
        </button>
      </div>
    </form>
  );
}

function ChangeStep({
  kind,
  onCancel,
  onError,
  onDone,
}: StepProps<string[] | null> & { kind: "disable" | "renew" }) {
  const { api } = useSession();
  const { t } = useI18n();
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [busy, run] = useSubmit(onError);
  const title = kind === "disable" ? t.security.disable : t.security.renew;

  function submit(event: FormEvent) {
    event.preventDefault();
    void run(async () => {
      if (kind === "disable") {
        await api.disableTotp(password, code);
        onDone(null);
      } else {
        onDone(await api.renewRecoveryCodes(password, code));
      }
    });
  }

  return (
    <form onSubmit={submit} aria-label={title}>
      {kind === "renew" && <p className="muted">{t.security.renewText}</p>}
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
      <label>
        {t.security.codeOrRecovery}
        <input
          autoComplete="one-time-code"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={32}
          required
          value={code}
          onChange={(e) => setCode(e.target.value)}
        />
      </label>
      <div className="actions">
        <button type="submit" className={kind === "disable" ? "danger" : undefined} disabled={busy}>
          {busy ? t.security.busy : kind === "disable" ? t.security.disableButton : t.security.renewButton}
        </button>
        <button type="button" className="ghost" onClick={onCancel}>
          {t.cancel}
        </button>
      </div>
    </form>
  );
}

/** The ten codes, shown once: a download and an "I saved them" check before closing. */
function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const { t } = useI18n();
  const [saved, setSaved] = useState(false);

  function download() {
    const text = `${t.security.fileTitle}\n${t.security.fileText}\n\n${codes.join("\n")}\n`;
    saveFile(new Blob([text], { type: "text/plain;charset=utf-8" }), "buddy-coach-recovery-codes.txt");
  }

  return (
    <div role="group" aria-labelledby="s-codes">
      <h3 id="s-codes">{t.security.codesTitle}</h3>
      <p>{t.security.codesText}</p>
      <ul className="recovery-codes" aria-label={t.security.codesTitle}>
        {codes.map((code) => (
          <li key={code}>
            <code>{code}</code>
          </li>
        ))}
      </ul>
      <div className="actions">
        <button type="button" className="secondary" onClick={download}>
          {t.security.download}
        </button>
      </div>
      <label className="checkbox">
        <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} />
        {t.security.saved}
      </label>
      <div className="actions">
        <button type="button" disabled={!saved} onClick={onDone}>
          {t.security.done}
        </button>
      </div>
    </div>
  );
}

import { ApiError, type ClientKind, type MfaStatus, type Session, type TotpSetup, type User } from "@buddy/api-client";
import { formatMoment } from "@buddy/shared";
import { useCallback, useEffect, useState, type FormEvent } from "react";

import { failure, useI18n, useMessage, type TextPick } from "../i18n";
import { saveFile } from "../lib/saveFile";
import { useSession } from "../lib/session";
import { addressFailure, CodeField } from "./AuthParts";
import { QrCode } from "./QrCode";

type Step =
  | { kind: "idle" }
  | { kind: "password" }
  | { kind: "scan"; setup: TotpSetup }
  | { kind: "codes"; codes: string[] }
  | { kind: "disable" }
  | { kind: "renew" }
  | { kind: "email" }
  | { kind: "emailCode" }
  | { kind: "backup" }
  | { kind: "backupCode" }
  | { kind: "backupRemove" };

/**
 * Two-step login: turned on with the password, the QR code (or key) and a first code from the
 * app; then ten recovery codes are shown once. Turning it off and new codes need the password and
 * a code. While it is off, a short nudge says why to turn it on. Below: an open recovery after a lost
 * phone with its date and a cancel button, and the backup address (added with the password, and a
 * code while two-step login is on, then confirmed with the code mailed to it; ADR-0018). The account's
 * own address is changed in the same two steps (ADR-0037).
 */
export function SecurityCard() {
  const { api, logout } = useSession();
  const { t, locale } = useI18n();
  const [status, setStatus] = useState<MfaStatus | null>(null);
  const [account, setAccount] = useState<User | null>(null);
  const [step, setStep] = useState<Step>({ kind: "idle" });
  const [error, setError] = useMessage();
  const [notice, setNotice] = useMessage();

  const load = useCallback(async () => {
    try {
      const [mfa, me] = await Promise.all([api.mfaStatus(), api.me()]);
      setStatus(mfa);
      setAccount(me);
    } catch (e) {
      setError(failure(e));
    }
  }, [api]);

  useEffect(() => {
    void load();
  }, [load]);

  function go(next: Step) {
    setError(null);
    setNotice(null);
    setStep(next);
  }

  async function cancelRecovery() {
    setError(null);
    try {
      await api.cancelMfaRecovery();
      await load();
      setNotice(({ t }) => t.security.recoveryCancelled);
    } catch (e) {
      setError(failure(e));
    }
  }

  /** Whether the codes on screen come from turning two-step login on (not from new codes). */
  const enabling = status?.totp === false;
  const heading =
    step.kind === "email" || step.kind === "emailCode"
      ? t.security.emailTitle
      : step.kind === "backup" || step.kind === "backupCode" || step.kind === "backupRemove"
      ? t.security.backupTitle
      : status && !status.totp && step.kind === "idle"
        ? t.security.nudgeTitle
        : t.security.title;

  return (
    <section className="card" aria-labelledby="s-security">
      <h2 id="s-security">{heading}</h2>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="notice">
          {notice}
        </p>
      )}
      {status?.recovery && step.kind === "idle" && (
        <div role="group" aria-labelledby="s-recovery">
          <h3 id="s-recovery">{t.security.recoveryTitle}</h3>
          <p>{t.security.recoveryText(formatMoment(new Date(status.recovery.eligible_at), locale))}</p>
          <div className="actions">
            <button type="button" className="danger" onClick={() => void cancelRecovery()}>
              {t.security.recoveryCancel}
            </button>
          </div>
        </div>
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
      {account && step.kind === "idle" && (
        <AccountEmail
          account={account}
          onChange={() => go({ kind: "email" })}
          onCode={() => go({ kind: "emailCode" })}
        />
      )}
      {step.kind === "email" && (
        <AddressStep
          title={t.security.emailTitle}
          text={t.security.emailText}
          label={t.security.emailNew}
          send={(email, password, code) => api.requestEmailChange(email, password, code)}
          needsCode={status?.totp === true}
          onCancel={() => go({ kind: "idle" })}
          onError={setError}
          onDone={() => {
            go({ kind: "emailCode" });
            void load();
          }}
        />
      )}
      {step.kind === "emailCode" && (
        <AddressCodeStep
          title={t.security.emailTitle}
          text={t.security.emailCodeText}
          confirm={(code) => api.confirmEmailChange(code)}
          onCancel={() => go({ kind: "idle" })}
          onError={setError}
          onDone={() => {
            go({ kind: "idle" });
            setNotice(({ t }) => t.security.emailDone);
            void load();
          }}
        />
      )}
      {status && step.kind === "idle" && (
        <BackupEmail
          status={status}
          onAdd={() => go({ kind: "backup" })}
          onCode={() => go({ kind: "backupCode" })}
          onRemove={() => go({ kind: "backupRemove" })}
        />
      )}
      {step.kind === "idle" && <ActiveSessions onLogout={load} />}
      {step.kind === "backup" && (
        <AddressStep
          title={t.security.backupTitle}
          text={t.security.backupText}
          label={t.security.backupEmail}
          send={(email, password, code) => api.setBackupEmail(email, password, code)}
          needsCode={status?.totp === true}
          onCancel={() => go({ kind: "idle" })}
          onError={setError}
          onDone={() => {
            go({ kind: "backupCode" });
            void load();
          }}
        />
      )}
      {step.kind === "backupCode" && (
        <AddressCodeStep
          title={t.security.backupTitle}
          text={t.security.backupCodeText}
          confirm={(code) => api.verifyBackupEmail(code)}
          onCancel={() => go({ kind: "idle" })}
          onError={setError}
          onDone={() => {
            go({ kind: "idle" });
            setNotice(({ t }) => t.security.backupDone);
            void load();
          }}
        />
      )}
      {step.kind === "backupRemove" && (
        <BackupRemoveStep
          needsCode={status?.totp === true}
          onCancel={() => go({ kind: "idle" })}
          onError={setError}
          onDone={() => {
            go({ kind: "idle" });
            void load();
          }}
        />
      )}
      {step.kind === "codes" && (
        <RecoveryCodes
          codes={step.codes}
          enabling={enabling}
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
  onError: (message: TextPick | null) => void;
  onDone: (result: T) => void;
}

/** A wrong code from the app is not one to "ask a new one" for, as the general text says. */
const appCodeFailure = (e: unknown, text: TextPick) =>
  e instanceof ApiError && e.code === "invalid_code" ? text : addressFailure(e);
const wrongAppCode = (e: unknown) => appCodeFailure(e, ({ t }) => t.security.wrongAppCode);
/** Where a recovery code is accepted too. */
const wrongCode = (e: unknown) => appCodeFailure(e, ({ t }) => t.mfa.wrongCode);

function useSubmit(onError: (message: TextPick | null) => void, describe: (error: unknown) => TextPick = failure) {
  const [busy, setBusy] = useState(false);
  const run = useCallback(
    async (task: () => Promise<void>) => {
      onError(null);
      setBusy(true);
      try {
        await task();
      } catch (e) {
        onError(describe(e));
      } finally {
        setBusy(false);
      }
    },
    [onError, describe],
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
  const [code, setCode] = useState("");
  const [busy, run] = useSubmit(onError, wrongAppCode);

  function submit(event: FormEvent) {
    event.preventDefault();
    void run(async () => onDone(await api.confirmTotp(code)));
  }

  return (
    <form onSubmit={submit} aria-label={t.security.enableForm}>
      <p>{t.security.scan}</p>
      {/* Drawn in the page from the link; the secret never leaves it. */}
      <QrCode value={setup.otpauth_uri} label={t.security.qrAlt} large />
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
  const [busy, run] = useSubmit(onError, wrongCode);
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
function RecoveryCodes({ codes, enabling, onDone }: { codes: string[]; enabling: boolean; onDone: () => void }) {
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
      {enabling && <p className="muted">{t.security.enabledWindow}</p>}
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

/** The account's own address, and a change that waits for its code or can still be undone. */
function AccountEmail({
  account,
  onChange,
  onCode,
}: {
  account: User;
  onChange: () => void;
  onCode: () => void;
}) {
  const { t, locale } = useI18n();
  const change = account.email_change;
  const undoUntil = change?.undo_until;
  return (
    <div role="group" aria-labelledby="s-email">
      <h3 id="s-email">{t.security.emailTitle}</h3>
      <p>{account.email}</p>
      {undoUntil && <p className="muted">{t.security.emailUndo(formatMoment(new Date(undoUntil), locale))}</p>}
      {change && !undoUntil && <p className="muted">{t.security.emailPending(change.new_address)}</p>}
      {!undoUntil && (
        <div className="actions">
          {change && (
            <button type="button" onClick={onCode}>
              {t.security.emailEnterCode}
            </button>
          )}
          <button type="button" className="secondary" onClick={onChange}>
            {t.security.emailChange}
          </button>
        </div>
      )}
    </div>
  );
}

/** The backup address: what it is for, its state, and add, change, confirm or remove. */
function BackupEmail({
  status,
  onAdd,
  onCode,
  onRemove,
}: {
  status: MfaStatus;
  onAdd: () => void;
  onCode: () => void;
  onRemove: () => void;
}) {
  const { t } = useI18n();
  const backup = status.backup_email;
  return (
    <div role="group" aria-labelledby="s-backup">
      <h3 id="s-backup">{t.security.backupTitle}</h3>
      <p className="muted">{t.security.backupText}</p>
      <p>
        {!backup
          ? t.security.backupNone
          : backup.verified
            ? t.security.backupVerified(backup.address)
            : t.security.backupPending(backup.address)}
      </p>
      <div className="actions">
        {backup && !backup.verified && (
          <button type="button" onClick={onCode}>
            {t.security.backupEnterCode}
          </button>
        )}
        <button type="button" className="secondary" onClick={onAdd}>
          {backup ? t.security.backupChange : t.security.backupAdd}
        </button>
        {backup && (
          <button type="button" className="secondary" onClick={onRemove}>
            {t.security.backupRemove}
          </button>
        )}
      </div>
    </div>
  );
}

function PasswordAndCode({
  password,
  setPassword,
  code,
  setCode,
  needsCode,
}: {
  password: string;
  setPassword: (value: string) => void;
  code: string;
  setCode: (value: string) => void;
  needsCode: boolean;
}) {
  const { t } = useI18n();
  return (
    <>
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
      {needsCode && (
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
      )}
    </>
  );
}

/** Another address (the account's own or the backup one), with the password and the second factor. */
function AddressStep({
  title,
  text,
  label,
  send,
  needsCode,
  onCancel,
  onError,
  onDone,
}: StepProps<void> & {
  title: string;
  text: string;
  label: string;
  send: (email: string, password: string, code?: string) => Promise<void>;
  needsCode: boolean;
}) {
  const { t } = useI18n();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [busy, run] = useSubmit(onError, wrongCode);

  function submit(event: FormEvent) {
    event.preventDefault();
    void run(async () => {
      await send(email, password, needsCode ? code : undefined);
      onDone();
    });
  }

  return (
    <form onSubmit={submit} aria-label={title}>
      <p className="muted">{text}</p>
      <label>
        {label}
        <input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
      </label>
      <PasswordAndCode
        password={password}
        setPassword={setPassword}
        code={code}
        setCode={setCode}
        needsCode={needsCode}
      />
      <div className="actions">
        <button type="submit" disabled={busy}>
          {busy ? t.security.busy : t.security.backupSend}
        </button>
        <button type="button" className="ghost" onClick={onCancel}>
          {t.cancel}
        </button>
      </div>
    </form>
  );
}

/** The code mailed to that address. */
function AddressCodeStep({
  title,
  text,
  confirm,
  onCancel,
  onError,
  onDone,
}: StepProps<void> & { title: string; text: string; confirm: (code: string) => Promise<void> }) {
  const { t } = useI18n();
  const [code, setCode] = useState("");
  const [busy, run] = useSubmit(onError);

  function submit(event: FormEvent) {
    event.preventDefault();
    void run(async () => {
      await confirm(code);
      onDone();
    });
  }

  return (
    <form onSubmit={submit} aria-label={title}>
      <p className="muted">{text}</p>
      <CodeField value={code} onChange={setCode} />
      <div className="actions">
        <button type="submit" disabled={busy || code.length !== 6}>
          {busy ? t.security.busy : t.security.backupConfirm}
        </button>
        <button type="button" className="ghost" onClick={onCancel}>
          {t.cancel}
        </button>
      </div>
    </form>
  );
}

function sessionLabel(kind: ClientKind, t: ReturnType<typeof useI18n>["t"]): string {
  if (kind === "web") return t.security.sessionWeb;
  if (kind === "mobile") return t.security.sessionMobile;
  return t.security.sessionApp;
}

/** Logged-in devices (active refresh tokens), with remote logout. A logout can also end a
 * waiting change of the address, so the account is read again (`onLogout`). */
function ActiveSessions({ onLogout }: { onLogout: () => Promise<void> }) {
  const { api } = useSession();
  const { t, locale } = useI18n();
  const [sessions, setSessions] = useState<Session[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useMessage();
  const [notice, setNotice] = useMessage();

  const load = useCallback(async (): Promise<boolean> => {
    try {
      setSessions(await api.listSessions());
      return true;
    } catch (e) {
      setError(failure(e));
      return false;
    }
  }, [api]);

  useEffect(() => {
    void load();
  }, [load]);

  async function revokeOne(id: string) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await api.revokeSession(id);
      await onLogout();
      setSessions((prev) => (prev ? prev.filter((item) => item.id !== id) : prev));
      if (await load()) setNotice(({ t: texts }) => texts.security.sessionRevoked);
    } catch (e) {
      setError(failure(e));
    } finally {
      setBusy(false);
    }
  }

  async function revokeOthers() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await api.revokeOtherSessions();
      await onLogout();
      setSessions((prev) => (prev ? prev.filter((item) => item.is_current) : prev));
      if (await load()) setNotice(({ t: texts }) => texts.security.sessionsOthersRevoked);
    } catch (e) {
      setError(failure(e));
    } finally {
      setBusy(false);
    }
  }

  const hasCurrent = sessions?.some((s) => s.is_current) ?? false;
  const hasOthers = hasCurrent && (sessions?.some((s) => !s.is_current) ?? false);

  return (
    <div role="group" aria-labelledby="s-sessions">
      <h3 id="s-sessions">{t.security.sessionsTitle}</h3>
      <p className="muted">{t.security.sessionsText}</p>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="notice">
          {notice}
        </p>
      )}
      {sessions && sessions.length === 0 && <p className="muted">{t.security.sessionsNone}</p>}
      {sessions && sessions.length > 0 && (
        <ul className="stack">
          {sessions.map((item) => (
            <li key={item.id} className="setting">
              <span>
                <strong>{sessionLabel(item.client_kind, t)}</strong>
                {item.is_current ? ` · ${t.security.sessionCurrent}` : ""}
                <br />
                <span className="muted">
                  {t.security.sessionSignedIn(formatMoment(new Date(item.created_at), locale))}
                </span>
              </span>
              {!item.is_current && (
                <button
                  type="button"
                  className="secondary"
                  disabled={busy}
                  onClick={() => void revokeOne(item.id)}
                >
                  {t.security.sessionLogout}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {hasOthers && (
        <div className="actions">
          <button type="button" className="secondary" disabled={busy} onClick={() => void revokeOthers()}>
            {t.security.sessionsLogoutOthers}
          </button>
        </div>
      )}
    </div>
  );
}

function BackupRemoveStep({ needsCode, onCancel, onError, onDone }: StepProps<void> & { needsCode: boolean }) {
  const { api } = useSession();
  const { t } = useI18n();
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [busy, run] = useSubmit(onError, wrongCode);

  function submit(event: FormEvent) {
    event.preventDefault();
    void run(async () => {
      await api.removeBackupEmail(password, needsCode ? code : undefined);
      onDone();
    });
  }

  return (
    <form onSubmit={submit} aria-label={t.security.backupRemoveButton}>
      <PasswordAndCode
        password={password}
        setPassword={setPassword}
        code={code}
        setCode={setCode}
        needsCode={needsCode}
      />
      <div className="actions">
        <button type="submit" className="danger" disabled={busy}>
          {busy ? t.security.busy : t.security.backupRemoveButton}
        </button>
        <button type="button" className="ghost" onClick={onCancel}>
          {t.cancel}
        </button>
      </div>
    </form>
  );
}

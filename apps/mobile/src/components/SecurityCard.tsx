import type { ClientKind, MfaStatus, Session, TotpSetup, User } from "@buddy/api-client";
import { formatMoment } from "@buddy/shared";
import { useCallback, useEffect, useState } from "react";
import { BackHandler, Linking, Pressable, Share, StyleSheet, Text, View } from "react-native";

import { useI18n } from "../i18n";
import { errorMessage, useSession } from "../lib/session";
import { TOUCH_TARGET, font, space, themed } from "../theme";
import { CodeField } from "./codeStep";
import { Button, Card, ErrorBanner, Field, InfoBanner } from "./ui";

type Step =
  | { kind: "idle" }
  | { kind: "password" }
  | { kind: "setup"; setup: TotpSetup }
  | { kind: "codes"; codes: string[] }
  | { kind: "disable" }
  | { kind: "renew" }
  | { kind: "email" }
  | { kind: "emailCode" }
  | { kind: "backup" }
  | { kind: "backupCode" }
  | { kind: "backupRemove" };

/**
 * The "Security" section of Settings: two-step login with an authenticator app. Turning it on
 * needs the password, then the key (typed in, or the `otpauth://` link opened in the app on this
 * phone) and the app's first code; the ten recovery codes are shown once, with a share button.
 * Android's back button is ignored while the codes are shown. Turning it off and new codes need
 * the password and a code. While it is off, a short nudge says why to turn it on. An open recovery
 * after a lost phone shows its date and a cancel button; the backup address is added with the
 * password (and a code while two-step login is on) and confirmed with the code mailed to it
 * (ADR-0018). The account's own address is changed in the same two steps (ADR-0037).
 */
export function SecurityCard() {
  const styles = useStyles();
  const { api, logout } = useSession();
  const { t, locale } = useI18n();
  const s = t.security;
  const [status, setStatus] = useState<MfaStatus | null>(null);
  const [account, setAccount] = useState<User | null>(null);
  const [step, setStep] = useState<Step>({ kind: "idle" });
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [email, setEmail] = useState("");

  const load = useCallback(async () => {
    try {
      const [mfa, me] = await Promise.all([api.mfaStatus(), api.me()]);
      setStatus(mfa);
      setAccount(me);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [api]);

  useEffect(() => {
    void load();
  }, [load]);

  // The recovery codes are shown only once: Android's back button does nothing until "Done", so it
  // cannot close Settings and lose them. Added last, this listener is asked first.
  const showingCodes = step.kind === "codes";
  useEffect(() => {
    if (!showingCodes) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => true);
    return () => subscription.remove();
  }, [showingCodes]);

  function go(next: Step) {
    setError(null);
    setInfo(null);
    setPassword("");
    setCode("");
    setEmail("");
    setSaved(false);
    setStep(next);
  }

  async function run(task: () => Promise<void>) {
    setError(null);
    setBusy(true);
    try {
      await task();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function openInApp(uri: string) {
    try {
      await Linking.openURL(uri);
    } catch {
      setInfo(s.noApp);
    }
  }

  async function shareCodes(codes: string[]) {
    try {
      await Share.share({ message: `${s.fileTitle}\n${s.fileText}\n\n${codes.join("\n")}` });
    } catch {
      // Closed or not shared: the codes stay on screen.
    }
  }

  const off = status !== null && !status.totp;
  const backup = status?.backup_email ?? null;
  const needsCode = status?.totp === true;
  const change = account?.email_change ?? null;
  const undoUntil = change?.undo_until;
  const address = step.kind === "email" || step.kind === "backup" ? step.kind : null;
  const addressCode = step.kind === "emailCode" || step.kind === "backupCode" ? step.kind : null;

  return (
    <Card>
      <Text accessibilityRole="header" style={styles.heading}>
        {s.title}
      </Text>
      <Text style={styles.subheading}>{off && step.kind === "idle" ? s.nudgeTitle : s.twoStep}</Text>
      <ErrorBanner message={error} />
      <InfoBanner message={info} />

      {status?.recovery && step.kind === "idle" && (
        <View accessibilityLabel={s.recoveryTitle} style={styles.request}>
          <Text style={styles.subheading}>{s.recoveryTitle}</Text>
          <Text style={styles.body}>
            {s.recoveryText(formatMoment(new Date(status.recovery.eligible_at), locale))}
          </Text>
          <Button
            label={s.recoveryCancel}
            busy={busy}
            onPress={() =>
              void run(async () => {
                await api.cancelMfaRecovery();
                await load();
                setInfo(s.recoveryCancelled);
              })
            }
          />
        </View>
      )}

      {status && step.kind === "idle" && (
        <>
          <Text style={styles.body}>
            {status.totp ? `${s.on} ${s.codesLeft(status.recovery_codes_left)}` : s.nudgeText}
          </Text>
          {status.totp ? (
            <>
              <Button variant="secondary" label={s.renew} onPress={() => go({ kind: "renew" })} />
              <Button variant="secondary" label={s.disable} onPress={() => go({ kind: "disable" })} />
            </>
          ) : (
            <Button label={s.enable} onPress={() => go({ kind: "password" })} />
          )}
        </>
      )}

      {account && step.kind === "idle" && (
        <View style={styles.section}>
          <Text style={styles.subheading}>{s.emailTitle}</Text>
          <Text style={styles.body}>{account.email}</Text>
          {undoUntil ? (
            <Text style={styles.label}>{s.emailUndo(formatMoment(new Date(undoUntil), locale))}</Text>
          ) : (
            <>
              {change && <Text style={styles.label}>{s.emailPending(change.new_address)}</Text>}
              {change && <Button label={s.emailEnterCode} onPress={() => go({ kind: "emailCode" })} />}
              <Button variant="secondary" label={s.emailChange} onPress={() => go({ kind: "email" })} />
            </>
          )}
        </View>
      )}

      {status && step.kind === "idle" && (
        <View style={styles.section}>
          <Text style={styles.subheading}>{s.backupTitle}</Text>
          <Text style={styles.label}>{s.backupText}</Text>
          <Text style={styles.body}>
            {!backup ? s.backupNone : backup.verified ? s.backupVerified(backup.address) : s.backupPending(backup.address)}
          </Text>
          {backup && !backup.verified && (
            <Button label={s.backupEnterCode} onPress={() => go({ kind: "backupCode" })} />
          )}
          <Button
            variant="secondary"
            label={backup ? s.backupChange : s.backupAdd}
            onPress={() => go({ kind: "backup" })}
          />
          {backup && <Button variant="secondary" label={s.backupRemove} onPress={() => go({ kind: "backupRemove" })} />}
        </View>
      )}

      {step.kind === "idle" && <ActiveSessions onLogout={load} />}

      {(address || step.kind === "backupRemove") && (
        <>
          <Text style={styles.subheading}>
            {address === "email" ? s.emailTitle : address === "backup" ? s.backupTitle : s.backupRemove}
          </Text>
          {address === "email" && <Text style={styles.body}>{s.emailText}</Text>}
          {address && (
            <Field
              label={address === "email" ? s.emailNew : s.backupEmail}
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="email"
              keyboardType="email-address"
              value={email}
              onChangeText={setEmail}
            />
          )}
          <Field
            label={t.login.password}
            secureTextEntry
            autoComplete="current-password"
            textContentType="password"
            value={password}
            onChangeText={setPassword}
          />
          {needsCode && (
            <Field
              label={s.codeOrRecovery}
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="one-time-code"
              textContentType="oneTimeCode"
              maxLength={32}
              value={code}
              onChangeText={setCode}
            />
          )}
          <Button
            variant={address ? "primary" : "secondary"}
            label={address ? s.backupSend : s.backupRemove}
            busy={busy}
            disabled={!password || (needsCode && !code.trim()) || (address !== null && !email.trim())}
            onPress={() =>
              void run(async () => {
                const secondFactor = needsCode ? code : undefined;
                if (address === "email") {
                  await api.requestEmailChange(email.trim(), password, secondFactor);
                  go({ kind: "emailCode" });
                } else if (address === "backup") {
                  await api.setBackupEmail(email.trim(), password, secondFactor);
                  go({ kind: "backupCode" });
                } else {
                  await api.removeBackupEmail(password, secondFactor);
                  go({ kind: "idle" });
                }
                await load();
              })
            }
          />
          <Button variant="secondary" label={t.cancel} onPress={() => go({ kind: "idle" })} />
        </>
      )}

      {addressCode && (
        <>
          <Text style={styles.body}>{addressCode === "emailCode" ? s.emailCodeText : s.backupCodeText}</Text>
          <CodeField value={code} onChange={setCode} />
          <Button
            label={s.backupConfirm}
            busy={busy}
            disabled={code.length !== 6}
            onPress={() =>
              void run(async () => {
                if (addressCode === "emailCode") await api.confirmEmailChange(code);
                else await api.verifyBackupEmail(code);
                go({ kind: "idle" });
                setInfo(addressCode === "emailCode" ? s.emailDone : s.backupDone);
                await load();
              })
            }
          />
          <Button variant="secondary" label={t.cancel} onPress={() => go({ kind: "idle" })} />
        </>
      )}

      {step.kind === "password" && (
        <>
          <Text style={styles.body}>{s.passwordFirst}</Text>
          <Field
            label={t.login.password}
            secureTextEntry
            autoComplete="current-password"
            textContentType="password"
            value={password}
            onChangeText={setPassword}
          />
          <Button
            label={s.next}
            busy={busy}
            disabled={!password}
            onPress={() =>
              void run(async () => {
                const setup = await api.startTotp(password);
                go({ kind: "setup", setup });
              })
            }
          />
          <Button variant="secondary" label={t.cancel} onPress={() => go({ kind: "idle" })} />
        </>
      )}

      {step.kind === "setup" && (
        <>
          <Text style={styles.body}>{s.addKey}</Text>
          <Text style={styles.label}>{s.key}</Text>
          <Text selectable style={styles.mono} accessibilityLabel={`${s.key}: ${step.setup.secret.split("").join(" ")}`}>
            {step.setup.secret.replace(/(.{4})(?=.)/g, "$1 ")}
          </Text>
          <Button variant="secondary" label={s.openApp} onPress={() => void openInApp(step.setup.otpauth_uri)} />
          <Text style={styles.body}>{s.confirmText}</Text>
          <CodeField label={t.mfa.appCode} value={code} onChange={setCode} />
          <Button
            label={s.confirm}
            busy={busy}
            disabled={code.length !== 6}
            onPress={() =>
              void run(async () => {
                const codes = await api.confirmTotp(code);
                go({ kind: "codes", codes });
              })
            }
          />
          <Button variant="secondary" label={t.cancel} onPress={() => go({ kind: "idle" })} />
        </>
      )}

      {(step.kind === "disable" || step.kind === "renew") && (
        <>
          {step.kind === "renew" && <Text style={styles.body}>{s.renewText}</Text>}
          <Field
            label={t.login.password}
            secureTextEntry
            autoComplete="current-password"
            textContentType="password"
            value={password}
            onChangeText={setPassword}
          />
          <Field
            label={s.codeOrRecovery}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="one-time-code"
            textContentType="oneTimeCode"
            maxLength={32}
            value={code}
            onChangeText={setCode}
          />
          <Button
            label={step.kind === "disable" ? s.disableButton : s.renewButton}
            busy={busy}
            disabled={!password || !code.trim()}
            onPress={() =>
              void run(async () => {
                if (step.kind === "disable") {
                  await api.disableTotp(password, code);
                  await logout("mfaChanged"); // every session ended, this one too
                } else {
                  go({ kind: "codes", codes: await api.renewRecoveryCodes(password, code) });
                }
              })
            }
          />
          <Button variant="secondary" label={t.cancel} onPress={() => go({ kind: "idle" })} />
        </>
      )}

      {step.kind === "codes" && (
        <>
          <Text style={styles.subheading}>{s.codesTitle}</Text>
          <Text style={styles.body}>{s.codesText}</Text>
          {status?.totp === false && <Text style={styles.label}>{s.enabledWindow}</Text>}
          <View accessibilityLabel={s.codesTitle} style={styles.codes}>
            {step.codes.map((recoveryCode) => (
              <Text key={recoveryCode} selectable style={styles.mono}>
                {recoveryCode}
              </Text>
            ))}
          </View>
          <Button variant="secondary" label={s.share} onPress={() => void shareCodes(step.codes)} />
          <Pressable
            accessibilityRole="checkbox"
            accessibilityState={{ checked: saved }}
            onPress={() => setSaved((value) => !value)}
            style={styles.check}
          >
            <View style={[styles.box, saved && styles.boxChecked]}>
              {saved && <Text style={styles.tick}>✓</Text>}
            </View>
            <Text style={styles.checkText}>{s.saved}</Text>
          </Pressable>
          <Button
            label={s.done}
            disabled={!saved}
            onPress={() => {
              // Turning it on ended every session (this one too): log in again with the app's
              // code. New codes for an account that had it on already keep the session.
              if (status?.totp === false) void logout("mfaChanged");
              else {
                go({ kind: "idle" });
                void load();
              }
            }}
          />
        </>
      )}
    </Card>
  );
}

function sessionLabel(kind: ClientKind, s: ReturnType<typeof useI18n>["t"]["security"]): string {
  if (kind === "web") return s.sessionWeb;
  if (kind === "mobile") return s.sessionMobile;
  return s.sessionApp;
}

/** Logged-in devices (active refresh tokens), with remote logout. */
function ActiveSessions({ onLogout }: { onLogout: () => Promise<void> }) {
  const styles = useStyles();
  const { api } = useSession();
  const { t, locale } = useI18n();
  const s = t.security;
  const [sessions, setSessions] = useState<Session[] | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const load = useCallback(async (): Promise<boolean> => {
    try {
      setSessions(await api.listSessions());
      return true;
    } catch (e) {
      setError(errorMessage(e));
      return false;
    }
  }, [api]);

  useEffect(() => {
    void load();
  }, [load]);

  async function run(
    key: string,
    task: () => Promise<void>,
    optimistic: (prev: Session[]) => Session[],
    doneText: string,
  ) {
    setBusyKey(key);
    setError(null);
    setInfo(null);
    try {
      await task();
      await onLogout(); // it can also end a waiting change of the address
      setSessions((prev) => (prev ? optimistic(prev) : prev));
      if (await load()) setInfo(doneText);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusyKey(null);
    }
  }

  const busy = busyKey !== null;
  const hasCurrent = sessions?.some((item) => item.is_current) ?? false;
  const hasOthers = hasCurrent && (sessions?.some((item) => !item.is_current) ?? false);

  return (
    <View style={styles.section}>
      <Text style={styles.subheading}>{s.sessionsTitle}</Text>
      <Text style={styles.label}>{s.sessionsText}</Text>
      <ErrorBanner message={error} />
      <InfoBanner message={info} />
      {sessions && sessions.length === 0 && <Text style={styles.label}>{s.sessionsNone}</Text>}
      {sessions?.map((item) => (
        <View key={item.id} style={styles.sessionRow}>
          <Text style={styles.body}>
            {sessionLabel(item.client_kind, s)}
            {item.is_current ? ` · ${s.sessionCurrent}` : ""}
          </Text>
          <Text style={styles.label}>
            {s.sessionSignedIn(formatMoment(new Date(item.created_at), locale))}
          </Text>
          {!item.is_current && (
            <Button
              variant="secondary"
              label={s.sessionLogout}
              busy={busyKey === item.id}
              disabled={busy}
              onPress={() =>
                void run(
                  item.id,
                  () => api.revokeSession(item.id),
                  (prev) => prev.filter((row) => row.id !== item.id),
                  s.sessionRevoked,
                )
              }
            />
          )}
        </View>
      ))}
      {hasOthers && (
        <Button
          variant="secondary"
          label={s.sessionsLogoutOthers}
          busy={busyKey === "others"}
          disabled={busy}
          onPress={() =>
            void run(
              "others",
              () => api.revokeOtherSessions(),
              (prev) => prev.filter((row) => row.is_current),
              s.sessionsOthersRevoked,
            )
          }
        />
      )}
    </View>
  );
}

const useStyles = themed((colors) => StyleSheet.create({
  heading: { fontSize: font.title, fontWeight: "600", color: colors.text },
  subheading: { fontSize: font.body, fontWeight: "600", color: colors.text },
  body: { fontSize: font.body, color: colors.text },
  label: { fontSize: font.small, color: colors.muted },
  mono: { fontSize: font.body, fontFamily: "monospace", color: colors.text },
  codes: { gap: space.xs },
  section: { gap: space.sm },
  sessionRow: { gap: space.xs },
  request: { gap: space.sm, borderLeftWidth: 4, borderLeftColor: colors.danger, paddingLeft: space.sm },
  check: { flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: TOUCH_TARGET },
  box: {
    width: 24,
    height: 24,
    borderWidth: 2,
    borderColor: colors.muted,
    borderRadius: 4,
    alignItems: "center",
    justifyContent: "center",
  },
  boxChecked: { backgroundColor: colors.primary, borderColor: colors.primary },
  tick: { color: colors.primaryText, fontWeight: "700" },
  checkText: { flex: 1, fontSize: font.small, color: colors.text },
}));

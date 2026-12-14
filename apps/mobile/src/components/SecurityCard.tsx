import type { MfaStatus, TotpSetup } from "@buddy/api-client";
import { useCallback, useEffect, useState } from "react";
import { Linking, Pressable, Share, StyleSheet, Text, View } from "react-native";

import { useI18n } from "../i18n";
import { errorMessage, useSession } from "../lib/session";
import { TOUCH_TARGET, colors, font, space } from "../theme";
import { CodeField } from "./codeStep";
import { Button, Card, ErrorBanner, Field, InfoBanner } from "./ui";

type Step =
  | { kind: "idle" }
  | { kind: "password" }
  | { kind: "setup"; setup: TotpSetup }
  | { kind: "codes"; codes: string[] }
  | { kind: "disable" }
  | { kind: "renew" };

/**
 * The profile's "Security" section: two-step login with an authenticator app. Turning it on
 * needs the password, then the key (typed in, or the `otpauth://` link opened in the app on this
 * phone) and the app's first code; the ten recovery codes are shown once, with a share button.
 * Turning it off and new codes need the password and a code. While it is off, a short nudge says
 * why to turn it on.
 */
export function SecurityCard() {
  const { api, logout } = useSession();
  const { t } = useI18n();
  const s = t.security;
  const [status, setStatus] = useState<MfaStatus | null>(null);
  const [step, setStep] = useState<Step>({ kind: "idle" });
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);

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
    setInfo(null);
    setPassword("");
    setCode("");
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

  return (
    <Card>
      <Text accessibilityRole="header" style={styles.heading}>
        {s.title}
      </Text>
      <Text style={styles.subheading}>{off && step.kind === "idle" ? s.nudgeTitle : s.twoStep}</Text>
      <ErrorBanner message={error} />
      <InfoBanner message={info} />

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

const styles = StyleSheet.create({
  heading: { fontSize: font.title, fontWeight: "600", color: colors.text },
  subheading: { fontSize: font.body, fontWeight: "600", color: colors.text },
  body: { fontSize: font.body, color: colors.text },
  label: { fontSize: font.small, color: colors.muted },
  mono: { fontSize: font.body, fontFamily: "monospace", color: colors.text },
  codes: { gap: space.xs },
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
});

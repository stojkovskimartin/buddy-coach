import { ApiError, type Consents, type Recognition } from "@buddy/api-client";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";

import { useI18n } from "../i18n";
import { findConsent, recipientLabel } from "../lib/recognition";
import { errorMessage, useSession } from "../lib/session";
import { colors, font, radius, space } from "../theme";
import { Button, ErrorBanner, Field } from "./ui";

/** A recognised food as the user edits it. */
interface Row {
  name: string;
  grams: string;
}

type Phase =
  | { step: "starting" }
  | { step: "consent" }
  | { step: "running" }
  | { step: "done"; result: Recognition; rows: Row[] }
  | { step: "failed"; message: string };

/**
 * Recognises the food on one meal photo, like the web: asks for the `food_photos_ai` consent
 * first (naming who receives the photo), waits with a Cancel button, then lists the dish's foods
 * as editable estimates. Nothing is logged here: each row leads to the food search or the
 * typed-in form, where the user adds it. Neither the photo nor food names are ever logged.
 */
export function PhotoRecognition({
  photoId,
  recipient,
  onFind,
  onType,
  onClose,
}: {
  photoId: string;
  /** The status's `provider_label`. */
  recipient: string | null;
  onFind: (name: string, grams: string) => void;
  onType: (name: string, grams: string) => void;
  onClose: () => void;
}) {
  const { api } = useSession();
  const { t } = useI18n();
  const r = t.recognition;
  const [consents, setConsents] = useState<Consents | null>(null);
  const [consentsFailed, setConsentsFailed] = useState(false);
  const [phase, setPhase] = useState<Phase>({ step: "starting" });
  const [allowing, setAllowing] = useState(false);
  const [allowError, setAllowError] = useState<string | null>(null);
  const [declined, setDeclined] = useState(false);
  const controller = useRef<AbortController | null>(null);

  useEffect(() => {
    let active = true;
    api.getConsents().then(
      (c) => active && setConsents(c),
      () => active && setConsentsFailed(true),
    );
    return () => {
      active = false;
    };
  }, [api]);

  const run = useCallback(async () => {
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    setPhase({ step: "running" });
    try {
      const result = await api.recognisePhoto(photoId, current.signal);
      if (current.signal.aborted) return;
      setPhase({ step: "done", result, rows: result.items.map((i) => ({ name: i.name, grams: String(i.grams) })) });
    } catch (e) {
      if (current.signal.aborted) return;
      // Only this purpose is asked here; a missing health-data consent has its own screen.
      if (e instanceof ApiError && e.code === "consent_required" && e.purpose === "food_photos_ai") {
        setDeclined(false);
        return setPhase({ step: "consent" });
      }
      const code = e instanceof ApiError ? e.code : "";
      const message =
        code === "provider_error"
          ? r.failed
          : code === "recognition_busy"
            ? r.busy
            : code === "recognition_unavailable"
              ? r.unavailable
              : e instanceof TypeError // fetch failed: no server reached
                ? r.offline
                : errorMessage(e);
      setPhase({ step: "failed", message });
    }
  }, [api, photoId, r]);

  // Leaving (or picking another photo) stops waiting for the answer.
  useEffect(() => () => controller.current?.abort(), []);

  const known = consents !== null || consentsFailed;
  const allowed = findConsent(consents, "food_photos_ai")?.current === true;
  useEffect(() => {
    if (phase.step !== "starting" || !known) return;
    // Unknown consent (loading failed): ask the server, which refuses without consent.
    if (consents && !allowed) setPhase({ step: "consent" });
    else void run();
  }, [phase.step, known, consents, allowed, run]);

  async function allow() {
    setAllowing(true);
    setAllowError(null);
    try {
      await api.setConsent("food_photos_ai", true);
    } catch (e) {
      setAllowError(errorMessage(e));
      return;
    } finally {
      setAllowing(false);
    }
    await run();
  }

  function cancel() {
    controller.current?.abort();
    onClose();
  }

  function edit(index: number, change: Partial<Row>) {
    setPhase((p) =>
      p.step === "done" ? { ...p, rows: p.rows.map((row, i) => (i === index ? { ...row, ...change } : row)) } : p,
    );
  }

  const waiting = phase.step === "starting" || phase.step === "running";
  const label = recipient === null ? r.recipientUnknown : recipientLabel(recipient, t);

  return (
    <View style={styles.panel} accessibilityState={{ busy: waiting }}>
      <Text accessibilityRole="header" style={styles.title}>
        {phase.step === "done" ? phase.result.dish : r.title}
      </Text>
      {phase.step === "consent" && (
        <View style={styles.consent}>
          <Text accessibilityRole="header" style={styles.consentTitle}>
            {r.consentTitle}
          </Text>
          <Text style={styles.body}>{r.consentText(label)}</Text>
          <ErrorBanner message={allowError} />
          <Button label={allowing ? r.allowing : r.allow} busy={allowing} onPress={() => void allow()} />
          <Button variant="secondary" label={r.notNow} disabled={allowing} onPress={() => setDeclined(true)} />
          {declined && <Text style={styles.muted}>{r.stillOff}</Text>}
        </View>
      )}
      {waiting && (
        <View style={styles.wait} accessible accessibilityLiveRegion="polite" accessibilityLabel={`${r.running} ${r.slow}`}>
          <ActivityIndicator color={colors.primary} />
          <View style={styles.waitText}>
            <Text style={styles.body}>{r.running}</Text>
            <Text style={styles.muted}>{r.slow}</Text>
          </View>
        </View>
      )}
      {phase.step === "failed" && (
        <>
          <ErrorBanner message={phase.message} />
          <Button variant="secondary" label={t.tryAgain} onPress={() => void run()} />
        </>
      )}
      {phase.step === "done" && (
        <>
          {phase.result.provider === "dev" && <Text style={styles.muted}>{r.devNote}</Text>}
          <Text style={styles.muted}>{r.intro}</Text>
          {phase.rows.map((row, index) => (
            <View key={index} style={styles.row}>
              <Field
                label={r.name}
                accessibilityLabel={r.nameOf(index + 1)}
                maxLength={60}
                value={row.name}
                onChangeText={(name) => edit(index, { name })}
              />
              <Field
                label={r.grams}
                accessibilityLabel={r.gramsOf(index + 1)}
                keyboardType="decimal-pad"
                maxLength={8}
                value={row.grams}
                onChangeText={(grams) => edit(index, { grams })}
              />
              <Button
                variant="secondary"
                label={r.find}
                accessibilityLabel={r.findEntry(row.name)}
                disabled={!row.name.trim()}
                onPress={() => onFind(row.name.trim(), row.grams)}
              />
              <Button
                variant="secondary"
                label={r.type}
                accessibilityLabel={r.typeEntry(row.name)}
                onPress={() => onType(row.name.trim(), row.grams)}
              />
            </View>
          ))}
        </>
      )}
      <Button variant="secondary" label={waiting ? t.cancel : t.close} onPress={cancel} />
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    gap: space.md,
    padding: space.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  title: { fontSize: font.title, fontWeight: "600", color: colors.text },
  consent: { gap: space.sm },
  consentTitle: { fontSize: font.body, fontWeight: "700", color: colors.text },
  body: { fontSize: font.body, color: colors.text },
  muted: { fontSize: font.small, color: colors.muted },
  wait: { flexDirection: "row", alignItems: "center", gap: space.md },
  waitText: { flexShrink: 1 },
  row: { gap: space.sm, paddingTop: space.sm, borderTopWidth: 1, borderTopColor: colors.border },
});

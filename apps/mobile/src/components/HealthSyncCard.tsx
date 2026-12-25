import { formatDateTime, type SharedText } from "@buddy/shared";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState, StyleSheet, Text, View } from "react-native";

import { HealthSync, phoneHealthSource, type SyncOutcome, type SyncState } from "../health/sync";
import type { Availability, HealthSource } from "../health/types";
import { useI18n } from "../i18n";
import type { Messages } from "../i18n/messages";
import { errorMessage, useSession } from "../lib/session";
import { TOUCH_TARGET, font, space, themed } from "../theme";
import { Button, Card, ErrorBanner, Switch } from "./ui";

const STORE_NAME = { apple_health: "Apple Health", health_connect: "Health Connect" } as const;

type View_ =
  | { kind: "loading" }
  | { kind: "unavailable" | "update_required" }
  | { kind: "disconnected" }
  | { kind: "connected"; lastSync: string | null };

type Choice = "off" | "refused" | "on";

function summary(outcome: SyncOutcome, t: Messages, s: SharedText): string {
  const parts = [s.importText({ created: outcome.created, updated: outcome.updated })];
  if (outcome.skipped) parts.push(t.health.skipped(outcome.skipped));
  if (outcome.deleted) parts.push(t.health.deleted(outcome.deleted));
  if (outcome.weights) parts.push(t.health.newWeights(outcome.weights));
  const text = `${parts.join(", ")}.`;
  if (outcome.nightsFailed) return `${text} ${t.health.recoveryFailed}`;
  return outcome.nights ? `${text} ${t.health.recoveryUpdated}` : text;
}

/**
 * Connects the phone's health store and syncs workouts, smart-scale weights and, when switched on,
 * sleep and recovery while the app is open; a switch lets it sync while it is closed too. `onSynced` lets the screen refresh when a sync changed any.
 * `source` and `state` are for tests; the app uses the store of this phone and AsyncStorage.
 */
export function HealthSyncCard({
  source: injected,
  state,
  onSynced,
  onError,
}: {
  source?: HealthSource | null;
  state?: SyncState;
  onSynced?: () => void;
  /** Shows the card's errors in its place, so a screen with errors of its own shows one at a time. */
  onError?: (message: string | null) => void;
}) {
  const styles = useStyles();
  const { api } = useSession();
  const { locale, t, s } = useI18n();
  // Built once: a new source on every render would restart the sync effect in a loop.
  const source = useMemo(
    () => (injected === undefined ? phoneHealthSource() : injected),
    [injected],
  );
  const sync = useMemo(
    () => (source ? new HealthSync(source, api, state) : null),
    [source, api, state],
  );
  const [view, setView] = useState<View_>({ kind: "loading" });
  const [outcome, setOutcome] = useState<SyncOutcome | null>(null);
  const [error, setOwnError] = useState<string | null>(null);
  const setError = onError ?? setOwnError;
  const [busy, setBusy] = useState(false);
  const [needsWeight, setNeedsWeight] = useState(false);
  const [recovery, setRecovery] = useState<Choice>("off");
  const [background, setBackground] = useState<Choice>("off");

  // In a ref: a new callback from the screen must not restart the sync effect below.
  const synced = useRef(onSynced);
  synced.current = onSynced;

  const runSync = useCallback(async () => {
    if (!sync) return;
    setBusy(true);
    setError(null);
    try {
      const outcome = await sync.sync();
      setOutcome(outcome);
      if (outcome.nights || outcome.weights || outcome.created || outcome.updated || outcome.deleted) synced.current?.();
      setView({ kind: "connected", lastSync: outcome.syncedAt });
    } catch (e) {
      setError(errorMessage(e));
      if (sync.nightsChanged) synced.current?.(); // last night's values are there all the same
    } finally {
      setBusy(false);
    }
  }, [sync, setError]);

  useEffect(() => {
    if (!sync) {
      setView({ kind: "unavailable" });
      return;
    }
    let active = true;
    (async () => {
      const availability: Availability = await sync.source.availability();
      if (!active) return;
      if (availability !== "available") return setView({ kind: availability });
      if (await sync.isConnected()) {
        if (await sync.recoveryChosen()) setRecovery("on");
        // Android's permission may have been withdrawn since.
        if (await sync.backgroundChosen()) setBackground((await sync.source.canReadInBackground()) ? "on" : "refused");
        setView({ kind: "connected", lastSync: await sync.lastSync() });
        void runSync();
        const missing = await sync.source.needsWeightAccess();
        if (active) setNeedsWeight(missing);
      } else {
        setView({ kind: "disconnected" });
      }
    })().catch(() => active && setView({ kind: "unavailable" }));
    return () => {
      active = false;
    };
  }, [sync, runSync]);

  // Sync again whenever the app comes back to the foreground.
  useEffect(() => {
    if (view.kind !== "connected") return;
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "active") void runSync();
    });
    return () => subscription.remove();
  }, [view.kind, runSync]);

  /** Asks for access when switched on; switched off, the server deletes what the phone sent. */
  async function switchRecovery(on: boolean) {
    if (!sync) return;
    setError(null);
    setBusy(true); // one permission request at a time
    try {
      if (on) {
        const granted = await sync.chooseRecovery();
        setRecovery(granted ? "on" : "refused");
        if (granted) await runSync();
      } else {
        await sync.endRecovery();
        setRecovery("off");
        synced.current?.(); // the check-in no longer offers them
      }
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function switchBackground(on: boolean) {
    if (!sync) return;
    setError(null);
    setBusy(true); // one permission request at a time
    try {
      if (on) setBackground((await sync.chooseBackground()) ? "on" : "refused");
      else {
        await sync.endBackground();
        setBackground("off");
      }
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  if (view.kind === "loading") return null;
  const store = source ? STORE_NAME[source.platform] : t.health.yourApp;

  return (
    <Card>
      <Text accessibilityRole="header" style={styles.title}>
        {t.health.title}
      </Text>
      <ErrorBanner message={error} />
      {view.kind === "unavailable" && (
        <Text style={styles.body}>{t.health.unavailable(store)}</Text>
      )}
      {view.kind === "update_required" && (
        <Text style={styles.body}>{t.health.updateRequired}</Text>
      )}
      {view.kind === "disconnected" && (
        <>
          <Text style={styles.body}>{t.health.intro(store)}</Text>
          <Button
            label={t.health.connect(store)}
            busy={busy}
            onPress={() => {
              if (!sync) return;
              setError(null);
              setBusy(true); // one permission request at a time
              sync
                .connect()
                .then((granted) => {
                  setBusy(false);
                  if (!granted) return setError(t.health.notGranted(store));
                  setView({ kind: "connected", lastSync: null });
                  return runSync();
                })
                .catch((e: unknown) => {
                  setBusy(false);
                  setError(errorMessage(e));
                });
            }}
          />
        </>
      )}
      {view.kind === "connected" && (
        <>
          <View accessible accessibilityLiveRegion="polite">
            {outcome && <Text style={styles.body}>{summary(outcome, t, s)}</Text>}
            <Text style={styles.small}>
              {view.lastSync
                ? t.health.lastSynced(formatDateTime(new Date(view.lastSync), locale))
                : t.health.notSynced}
              {source?.platform === "apple_health" ? t.health.appleHint : ""}
            </Text>
          </View>
          {needsWeight && (
            <>
              <Text style={styles.body}>{t.health.needsWeight(store)}</Text>
              <Button
                variant="secondary"
                label={t.health.allowWeight}
                disabled={busy}
                onPress={() => {
                  if (!sync) return;
                  setError(null);
                  sync
                    .connect() // asks only for what is still missing
                    .then(async () => {
                      setNeedsWeight(await sync.source.needsWeightAccess());
                      return runSync();
                    })
                    .catch((e: unknown) => setError(errorMessage(e)));
                }}
              />
            </>
          )}
          <View style={styles.row}>
            <Text style={styles.rowLabel} accessible={false} importantForAccessibility="no">
              {s.dataKindLabel.recovery}
            </Text>
            <Switch
              accessibilityLabel={s.dataKindLabel.recovery}
              accessibilityHint={t.health.recoveryText(store)}
              value={recovery === "on"}
              disabled={busy}
              onValueChange={(on) => void switchRecovery(on)}
            />
          </View>
          <Text style={styles.small}>{t.health.recoveryText(store)}</Text>
          {recovery !== "off" && (
            <Text accessibilityLiveRegion="polite" style={styles.small}>
              {recovery === "on" ? t.health.recoveryHint(store) : t.health.recoveryRefused(store)}
            </Text>
          )}
          <View style={styles.row}>
            <Text style={styles.rowLabel} accessible={false} importantForAccessibility="no">
              {t.health.background}
            </Text>
            <Switch
              accessibilityLabel={t.health.background}
              accessibilityHint={t.health.backgroundText(store)}
              value={background === "on"}
              disabled={busy}
              onValueChange={(on) => void switchBackground(on)}
            />
          </View>
          <Text style={styles.small}>{t.health.backgroundText(store)}</Text>
          {background !== "off" && (
            <Text accessibilityLiveRegion="polite" style={styles.small}>
              {background === "refused"
                ? t.health.backgroundRefused(store)
                : source?.platform === "apple_health"
                  ? t.health.backgroundHintApple
                  : t.health.backgroundHintAndroid}
            </Text>
          )}
          <Button label={t.health.syncNow} busy={busy} onPress={() => void runSync()} />
          <Button
            variant="secondary"
            label={t.health.stop(store)}
            disabled={busy}
            onPress={() => {
              sync
                ?.disconnect()
                .then(() => {
                  setOutcome(null);
                  if (recovery === "on") synced.current?.(); // its values are deleted
                  setRecovery("off");
                  setBackground("off");
                  setView({ kind: "disconnected" });
                })
                .catch((e: unknown) => setError(errorMessage(e)));
            }}
          />
        </>
      )}
    </Card>
  );
}

const useStyles = themed((colors) => StyleSheet.create({
  title: { fontSize: font.title, fontWeight: "600", color: colors.text },
  body: { fontSize: font.body, color: colors.text },
  small: { fontSize: font.small, color: colors.muted, marginTop: space.xs },
  row: { flexDirection: "row", alignItems: "center", gap: space.md, minHeight: TOUCH_TARGET },
  rowLabel: { flex: 1, fontSize: font.body, fontWeight: "600", color: colors.text },
}));

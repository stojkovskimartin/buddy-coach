import type {
  BuddyClient,
  DataKind,
  IntegrationProvider,
  ProviderStatus,
  SyncRun,
  WeightSourceSummary,
  WorkoutSourceSummary,
} from "@buddy/api-client";
import { INTL_LOCALE, SOURCE_NAME, type SharedText, type UnavailableSource } from "@buddy/shared";
import { useCallback, useEffect, useState } from "react";
import { Alert, RefreshControl, ScrollView, StyleSheet, Switch, Text, View } from "react-native";

import { Button, Card, ErrorBanner, InfoBanner } from "../components/ui";
import { useI18n } from "../i18n";
import { errorMessage, useSession, type CoachApi } from "../lib/session";
import { colors, font, space } from "../theme";

/** What a sync counts in its message (each provider brings one kind). */
const DATA: Record<IntegrationProvider, "weight" | "workout"> = {
  withings: "weight",
  whoop: "workout",
  polar: "workout",
};
const UNAVAILABLE: readonly UnavailableSource[] = ["garmin", "strava", "oura"];

/** The hub's two calls beyond `CoachApi` (lib/session.tsx is being changed on another branch; move
 * them into `CoachApi` once that lands). The app's API is a `BuddyClient`, which has them. */
type HubApi = CoachApi & Pick<BuddyClient, "setIntegrationImports" | "integrationRuns">;
const hubApi = (api: CoachApi) => api as HubApi;

/** Brand names; the rest comes in the user's language. */
const BRANDS: Omit<Record<WorkoutSourceSummary["source"], string>, keyof SharedText["weightSourceLabel"] | "fit_file"> = {
  garmin: "Garmin",
  fitbit: "Fitbit",
  whoop: "WHOOP",
  polar: "Polar",
  suunto: "Suunto",
  coros: "Coros",
  huawei: "Huawei",
  xiaomi: "Xiaomi",
  strava: "Strava",
};

/** Where the data comes from: the phone's health app, connected accounts (status, last sync, what
 * to import, history, sync and disconnect), sources that are not available and why, files and
 * typed-in entries. Loads each time the tab is shown. */
export function ConnectionsScreen({ active = true }: { active?: boolean }) {
  const { api } = useSession();
  const { locale, t, s } = useI18n();
  const when = (iso: string) =>
    new Date(iso).toLocaleString(INTL_LOCALE[locale], { dateStyle: "medium", timeStyle: "short" });
  const sourceLabel: Record<WorkoutSourceSummary["source"], string> = {
    ...s.weightSourceLabel,
    ...BRANDS,
    fit_file: t.connections.watchFiles,
  };
  const [workouts, setWorkouts] = useState<WorkoutSourceSummary[]>([]);
  const [weights, setWeights] = useState<WeightSourceSummary[]>([]);
  const [accounts, setAccounts] = useState<ProviderStatus[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<IntegrationProvider | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [historyVersion, setHistoryVersion] = useState(0);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [w, s, a] = await Promise.all([api.workoutSources(), api.weightSources(), api.integrations()]);
      setWorkouts(w);
      setWeights(s);
      setAccounts(a);
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    if (active) void load();
  }, [active, load]);

  async function act(provider: IntegrationProvider, action: "sync" | "disconnect") {
    setBusy(provider);
    setError(null);
    setMessage(null);
    try {
      if (action === "sync") setMessage(`${s.syncText(await api.syncIntegration(provider), DATA[provider])}.`);
      else await api.disconnectIntegration(provider);
      await load();
    } catch (e) {
      await load(); // a failed sync changes the status
      setError(errorMessage(e));
    } finally {
      setBusy(null);
      setHistoryVersion((v) => v + 1);
    }
  }

  async function choose(provider: IntegrationProvider, kinds: DataKind[]) {
    setBusy(provider);
    setError(null);
    setMessage(null);
    try {
      const updated = await hubApi(api).setIntegrationImports(provider, kinds);
      setAccounts((all) => all.map((a) => (a.provider === provider ? updated : a)));
      setMessage(updated.imports.length ? t.connections.importsSaved : t.connections.paused);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  const disconnect = (provider: IntegrationProvider) =>
    Alert.alert(t.connections.confirmDisconnect(SOURCE_NAME[provider]), t.connections.dataStays, [
      { text: t.cancel, style: "cancel" },
      { text: t.connections.disconnectButton, style: "destructive", onPress: () => void act(provider, "disconnect") },
    ]);

  const sources = [
    ...workouts.map((w) => ({
      key: `w-${w.source}`,
      label: sourceLabel[w.source],
      text: t.connections.workouts(w.workouts, when(w.last_at)),
    })),
    ...weights.map((w) => ({
      key: `k-${w.source}`,
      label: s.weightSourceLabel[w.source],
      text: t.connections.weights(w.weights, when(w.last_at)),
    })),
  ];

  return (
    <ScrollView
      contentContainerStyle={styles.screen}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void load()} />}
    >
      <Text accessibilityRole="header" style={styles.title}>
        {t.connections.title}
      </Text>
      <ErrorBanner message={error} />
      <InfoBanner message={message} />
      <Card>
        <Text accessibilityRole="header" style={styles.heading}>
          {t.connections.accounts}
        </Text>
        <Text style={styles.muted}>{t.connections.accountsText}</Text>
        {accounts.map((a) => (
          <Account
            key={a.provider}
            account={a}
            busy={busy}
            historyVersion={historyVersion}
            onSync={() => void act(a.provider, "sync")}
            onDisconnect={() => disconnect(a.provider)}
            onChoose={(kinds) => void choose(a.provider, kinds)}
          />
        ))}
      </Card>
      <Card>
        <Text accessibilityRole="header" style={styles.heading}>
          {t.connections.unavailable}
        </Text>
        {UNAVAILABLE.map((source) => (
          <Text key={source} style={styles.body}>
            <Text style={styles.strong}>{SOURCE_NAME[source]}</Text>{" "}
            <Text style={styles.muted}>· {s.unavailableReason[source]}</Text>
          </Text>
        ))}
      </Card>
      <Card>
        <Text accessibilityRole="header" style={styles.heading}>
          {t.connections.dataSoFar}
        </Text>
        {sources.length === 0 && <Text style={styles.muted}>{t.connections.nothingYet}</Text>}
        {sources.map((s) => (
          <Text key={s.key} style={styles.body}>
            <Text style={styles.strong}>{s.label}</Text> <Text style={styles.muted}>· {s.text}</Text>
          </Text>
        ))}
        <Text style={styles.muted}>{t.connections.footer}</Text>
      </Card>
    </ScrollView>
  );
}

/** One account: status, last sync, what to import, sync, disconnect and its history. */
function Account({
  account: a,
  busy,
  historyVersion,
  onSync,
  onDisconnect,
  onChoose,
}: {
  account: ProviderStatus;
  busy: IntegrationProvider | null;
  historyVersion: number;
  onSync: () => void;
  onDisconnect: () => void;
  onChoose: (kinds: DataKind[]) => void;
}) {
  const { api } = useSession();
  const { locale, t, s } = useI18n();
  const [runs, setRuns] = useState<SyncRun[] | null>(null);
  const [open, setOpen] = useState(false);
  const name = SOURCE_NAME[a.provider];
  const linked = a.status !== "not_connected";
  const when = (iso: string) =>
    new Date(iso).toLocaleString(INTL_LOCALE[locale], { dateStyle: "medium", timeStyle: "short" });

  useEffect(() => {
    if (!open) return;
    let current = true;
    hubApi(api)
      .integrationRuns(a.provider)
      .then(
        (r) => current && setRuns(r),
        () => current && setRuns([]),
      );
    return () => {
      current = false;
    };
  }, [api, open, a.provider, historyVersion]);

  return (
    <View style={styles.account}>
      <Text style={styles.body}>
        <Text style={styles.strong}>{name}</Text> · {t.connections.what[a.provider]}
      </Text>
      <Text style={a.status === "error" || a.status === "needs_reauth" ? styles.warn : styles.muted}>
        {a.available || linked ? s.connectionStatusLabel[a.status] : t.connections.notSetUp}
        {a.last_sync_at ? ` · ${t.connections.lastSync(when(a.last_sync_at))}` : ""}
      </Text>
      {a.status === "needs_reauth" && <Text style={styles.muted}>{t.connections.reauthText}</Text>}
      {linked &&
        a.kinds.map((kind) => (
          <View key={kind} style={styles.row}>
            <Text style={styles.body}>{s.dataKindLabel[kind]}</Text>
            <Switch
              accessibilityLabel={t.connections.importKind(s.dataKindLabel[kind].toLowerCase(), name)}
              value={a.imports.includes(kind)}
              disabled={busy !== null}
              onValueChange={(on) => onChoose(on ? [...a.imports, kind] : a.imports.filter((k) => k !== kind))}
            />
          </View>
        ))}
      {a.connected && (
        <Button label={t.connections.sync(name)} busy={busy === a.provider} disabled={busy !== null} onPress={onSync} />
      )}
      {linked && (
        <>
          <Button
            variant="secondary"
            label={t.connections.disconnect(name)}
            disabled={busy !== null}
            onPress={onDisconnect}
          />
          <Button
            variant="secondary"
            label={open ? t.connections.hideHistory(name) : t.connections.showHistory(name)}
            onPress={() => setOpen((o) => !o)}
          />
        </>
      )}
      {open && runs?.length === 0 && <Text style={styles.muted}>{t.connections.noHistory}</Text>}
      {open &&
        runs?.map((run, i) => (
          <Text key={`${run.started_at}-${i}`} style={run.outcome === "ok" ? styles.muted : styles.warn}>
            {when(run.started_at)} · {s.runText(run)}
          </Text>
        ))}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { padding: space.lg, gap: space.lg, backgroundColor: colors.background },
  title: { fontSize: font.heading, fontWeight: "700", color: colors.text },
  heading: { fontSize: font.title, fontWeight: "600", color: colors.text },
  body: { fontSize: font.body, color: colors.text },
  strong: { fontWeight: "700" },
  muted: { fontSize: font.small, color: colors.muted },
  account: { gap: space.sm },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  warn: { fontSize: font.small, color: colors.danger },
});

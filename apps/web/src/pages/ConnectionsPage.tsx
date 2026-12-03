import type {
  BuddyClient,
  DataKind,
  IntegrationProvider,
  ProviderStatus,
  SyncRun,
  WeightSourceSummary,
  WorkoutSourceSummary,
} from "@buddy/api-client";
import { INTL_LOCALE, SOURCE_NAME, type Locale, type UnavailableSource } from "@buddy/shared";
import { useCallback, useEffect, useRef, useState, type ChangeEvent } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";

import { useI18n } from "../i18n";
import type { Messages } from "../i18n/messages";
import { errorMessage, useSession, type CoachApi } from "../lib/session";
import { QrCode } from "./QrCode";

/** The provider being connected, kept for the callback page (the provider does not send it). */
const PENDING_PROVIDER = "buddy.connecting";

/** What a sync counts in its message: weights or workouts (each provider brings one kind). */
const DATA: Record<IntegrationProvider, "weight" | "workout"> = {
  withings: "weight",
  whoop: "workout",
  polar: "workout",
};
/** The hub's two calls beyond `CoachApi` (lib/session.tsx is being changed on the cookie branch;
 * move them into `CoachApi` once that lands). The app's API is a `BuddyClient`, which has them. */
type HubApi = CoachApi & Pick<BuddyClient, "setIntegrationImports" | "integrationRuns">;
const hubApi = (api: CoachApi) => api as HubApi;

const UNAVAILABLE: readonly UnavailableSource[] = ["garmin", "strava", "oura"];
/** Opens the phone app (its URL scheme, apps/mobile/app.json); Today holds the health-app card. */
const PHONE_APP_URL = "buddycoach://";

const MAX_FIT_BYTES = 10 * 1024 * 1024;

function when(iso: string, locale: Locale): string {
  return new Date(iso).toLocaleString(INTL_LOCALE[locale], { dateStyle: "medium", timeStyle: "short" });
}

/** Where the data comes from: the phone's health app (watches and smart scales), watch files,
 * typed-in entries, and what is coming next. */
export function ConnectionsPage() {
  const { api } = useSession();
  const { t, s, locale } = useI18n();
  const status = (w: WorkoutSourceSummary | undefined, m: WeightSourceSummary | undefined) =>
    sourceStatus(w, m, t, locale);
  const [workouts, setWorkouts] = useState<WorkoutSourceSummary[] | null>(null);
  const [accounts, setAccounts] = useState<ProviderStatus[]>([]);
  const [weights, setWeights] = useState<WeightSourceSummary[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [fitMessage, setFitMessage] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [historyVersion, setHistoryVersion] = useState(0);

  const load = useCallback(async () => {
    try {
      const [w, s, a] = await Promise.all([api.workoutSources(), api.weightSources(), api.integrations()]);
      setWorkouts(w);
      setWeights(s);
      setAccounts(a);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [api]);

  useEffect(() => {
    void load();
  }, [load]);

  async function upload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setFitMessage(null);
    if (!file.name.toLowerCase().endsWith(".fit"))
      return setError(t.connections.notFit);
    if (file.size > MAX_FIT_BYTES) return setError(t.connections.fitTooBig);
    setUploading(true);
    setError(null);
    try {
      setFitMessage(`${s.importText(await api.uploadFit(file))}.`);
      await load();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setUploading(false);
    }
  }

  async function act(provider: IntegrationProvider, action: "connect" | "sync" | "disconnect") {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      if (action === "connect") {
        sessionStorage.setItem(PENDING_PROVIDER, provider);
        window.location.assign(await api.connectIntegration(provider));
        return;
      }
      if (action === "sync") setMessage(`${s.syncText(await api.syncIntegration(provider), DATA[provider])}.`);
      else await api.disconnectIntegration(provider);
      await load();
    } catch (e) {
      setError(errorMessage(e));
      await load(); // a failed sync changes the status
    } finally {
      setBusy(false);
      setHistoryVersion((v) => v + 1);
    }
  }

  async function choose(provider: IntegrationProvider, kinds: DataKind[]) {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const updated = await hubApi(api).setIntegrationImports(provider, kinds);
      setAccounts((all) => all.map((a) => (a.provider === provider ? updated : a)));
      setMessage(updated.imports.length ? t.connections.importsSaved : t.connections.paused);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const phone = (source: "apple_health" | "health_connect") => (
    <li key={source}>
      <strong>{s.weightSourceLabel[source]}</strong>
      <span className="muted">
        {" "}
        ·{" "}
        {status(
          workouts?.find((w) => w.source === source),
          weights.find((w) => w.source === source),
        )}
      </span>
    </li>
  );

  return (
    <main className="stack">
      <section className="card">
        <h1>{t.connections.title}</h1>
        <p className="muted">{t.connections.intro}</p>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
      </section>

      <section className="card" aria-labelledby="c-phone">
        <h2 id="c-phone">{t.connections.phoneTitle}</h2>
        <p>{t.connections.phoneText}</p>
        <div className="phone-app">
          <QrCode value={PHONE_APP_URL} label={t.connections.qrLabel} />
          <div>
            <p className="small">{t.connections.qrText}</p>
            <a href={PHONE_APP_URL}>{t.connections.openApp}</a>
          </div>
        </div>
        {workouts && <ul className="entries">{(["apple_health", "health_connect"] as const).map(phone)}</ul>}
      </section>

      <section className="card" aria-labelledby="c-fit">
        <h2 id="c-fit">{t.connections.fitTitle}</h2>
        <p>{t.connections.fitText}</p>
        {workouts && (
          <p className="muted">
            {status(
              workouts.find((w) => w.source === "fit_file"),
              undefined,
            )}
          </p>
        )}
        <div aria-live="polite">{uploading ? <p>{t.connections.importing}</p> : fitMessage && <p>{fitMessage}</p>}</div>
        <label className="upload">
          {t.connections.upload}
          <input type="file" accept=".fit" disabled={uploading} onChange={(e) => void upload(e)} />
        </label>
      </section>

      <section className="card" aria-labelledby="c-manual">
        <h2 id="c-manual">{t.connections.manualTitle}</h2>
        <p className="muted">
          {workouts
            ? status(
                workouts.find((w) => w.source === "manual"),
                weights.find((w) => w.source === "manual"),
              )
            : ""}
        </p>
      </section>

      <section className="card" aria-labelledby="c-accounts">
        <h2 id="c-accounts">{t.connections.accountsTitle}</h2>
        <p className="muted">{t.connections.accountsText}</p>
        <div aria-live="polite">{message && !busy && <p className="notice">{message}</p>}</div>
        <ul className="accounts">
          {accounts.map((a) => (
            <Account
              key={a.provider}
              account={a}
              busy={busy}
              historyVersion={historyVersion}
              onAct={(action) => void act(a.provider, action)}
              onChoose={(kinds) => void choose(a.provider, kinds)}
            />
          ))}
        </ul>
      </section>

      <section className="card" aria-labelledby="c-unavailable">
        <h2 id="c-unavailable">{t.connections.unavailableTitle}</h2>
        <p className="muted">{t.connections.unavailableText}</p>
        <ul className="entries">
          {UNAVAILABLE.map((source) => (
            <li key={source}>
              <strong>{SOURCE_NAME[source]}</strong>
              <p className="muted small">{s.unavailableReason[source]}</p>
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}

/** One account: status, last sync, what to import, actions and its sync history. */
function Account({
  account: a,
  busy,
  historyVersion,
  onAct,
  onChoose,
}: {
  account: ProviderStatus;
  busy: boolean;
  historyVersion: number;
  onAct: (action: "connect" | "sync" | "disconnect") => void;
  onChoose: (kinds: DataKind[]) => void;
}) {
  const { t, s, locale } = useI18n();
  const name = SOURCE_NAME[a.provider];
  const linked = a.status !== "not_connected";
  const status = a.available || linked ? s.connectionStatusLabel[a.status] : t.connections.notSetUp;
  return (
    <li className="account">
      <div className="account-head">
        <strong>{name}</strong>
        <span className={`badge ${a.available || linked ? a.status : "not_connected"}`}>{status}</span>
      </div>
      <p className="muted small">
        {t.connections.what[a.provider]}
        {a.last_sync_at && ` · ${t.connections.lastSync(when(a.last_sync_at, locale))}`}
      </p>
      {a.status === "needs_reauth" && <p className="small">{t.connections.reauthText}</p>}
      {linked && (
        <fieldset className="imports">
          <legend className="small">{t.connections.imports(name)}</legend>
          {a.kinds.map((kind) => (
            <label key={kind} className="checkbox">
              <input
                type="checkbox"
                checked={a.imports.includes(kind)}
                disabled={busy}
                onChange={(e) =>
                  onChoose(e.target.checked ? [...a.imports, kind] : a.imports.filter((k) => k !== kind))
                }
              />
              {s.dataKindLabel[kind]}
            </label>
          ))}
        </fieldset>
      )}
      <div className="actions">
        {a.available && !linked && (
          <button type="button" disabled={busy} onClick={() => onAct("connect")}>
            {t.connections.connect(name)}
          </button>
        )}
        {a.available && a.status === "needs_reauth" && (
          <button type="button" disabled={busy} onClick={() => onAct("connect")}>
            {t.connections.reconnect(name)}
          </button>
        )}
        {a.connected && (
          <button type="button" disabled={busy} onClick={() => onAct("sync")}>
            {t.connections.sync(name)}
          </button>
        )}
        {linked && (
          <button type="button" className="secondary" disabled={busy} onClick={() => onAct("disconnect")}>
            {t.connections.disconnect(name)}
          </button>
        )}
      </div>
      {linked && <History provider={a.provider} version={historyVersion} />}
    </li>
  );
}

/** The recent syncs, loaded when opened (and again after an action while open). */
function History({ provider, version }: { provider: IntegrationProvider; version: number }) {
  const { api } = useSession();
  const { t, s, locale } = useI18n();
  const [open, setOpen] = useState(false);
  const [runs, setRuns] = useState<SyncRun[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let current = true;
    hubApi(api)
      .integrationRuns(provider)
      .then(
      (r) => current && setRuns(r),
      (e: unknown) => current && setError(errorMessage(e)),
    );
    return () => {
      current = false;
    };
  }, [api, open, provider, version]);

  return (
    <details className="history" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>{t.connections.history}</summary>
      {error && <p className="error">{error}</p>}
      {runs && runs.length === 0 && <p className="muted small">{t.connections.noHistory}</p>}
      {runs && runs.length > 0 && (
        <ol className="runs">
          {runs.map((run, i) => (
            <li key={`${run.started_at}-${i}`} className={run.outcome === "ok" ? undefined : "failed"}>
              <time dateTime={run.started_at}>{when(run.started_at, locale)}</time> {s.runText(run)}
            </li>
          ))}
        </ol>
      )}
    </details>
  );
}

/** Where the provider sends the browser back to: finishes connecting and shows the result. */
export function ConnectionCallback() {
  const { api } = useSession();
  const { t, s } = useI18n();
  const location = useLocation();
  const navigate = useNavigate();
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return; // the code works once; React may run effects twice in development
    started.current = true;
    const query = new URLSearchParams(location.search);
    void navigate(location.pathname, { replace: true }); // keep the code out of the history
    const provider = sessionStorage.getItem(PENDING_PROVIDER) as IntegrationProvider | null;
    sessionStorage.removeItem(PENDING_PROVIDER);
    const code = query.get("code");
    const state = query.get("state");
    if (!provider || !(provider in DATA) || !code || !state) {
      setResult({ ok: false, text: t.connections.callbackFailed });
      return;
    }
    const name = SOURCE_NAME[provider];
    api.finishIntegration(provider, code, state).then(
      (r) =>
        setResult(
          r.synced
            ? { ok: true, text: t.connections.callbackDone(name, s.syncText(r, DATA[provider])) }
            : { ok: true, text: t.connections.callbackSyncFailed(name) },
        ),
      (e: unknown) => setResult({ ok: false, text: errorMessage(e) }),
    );
    // The code works once (the `started` guard), so a language change never runs it again.
  }, [api, location, navigate, t, s]);

  return (
    <main className="stack">
      <section className="card">
        <h1>{t.connections.callbackTitle}</h1>
        {!result && <p>{t.connections.callbackBusy}</p>}
        {result && (
          <p role={result.ok ? "status" : "alert"} className={result.ok ? undefined : "error"}>
            {result.text}
          </p>
        )}
        <Link to="/connections">{t.connections.back}</Link>
      </section>
    </main>
  );
}

function sourceStatus(
  workouts: WorkoutSourceSummary | undefined,
  weights: WeightSourceSummary | undefined,
  t: Messages,
  locale: Locale,
): string {
  const parts: string[] = [];
  if (workouts) parts.push(t.connections.workouts(workouts.workouts, when(workouts.last_at, locale)));
  if (weights) parts.push(t.connections.weights(weights.weights, when(weights.last_at, locale)));
  return parts.length ? parts.join(" · ") : t.connections.nothingYet;
}

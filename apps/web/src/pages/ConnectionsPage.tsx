import type {
  DataKind,
  IntegrationProvider,
  ProviderStatus,
  SyncRun,
  WeightSourceSummary,
  WorkoutSourceSummary,
} from "@buddy/api-client";
import { SOURCE_NAME, formatDateTime, syncedData, type Locale, type StartStep, type UnavailableSource } from "@buddy/shared";
import { useCallback, useEffect, useId, useRef, useState, type ChangeEvent } from "react";
import { useLocation, useNavigate } from "react-router-dom";

import { failure, useI18n, useMessage } from "../i18n";
import type { Messages } from "../i18n/messages";
import { keepFocus } from "../lib/focus";
import { useSession, type CoachApi } from "../lib/session";
import { QrCode } from "./QrCode";

/** The provider being connected, kept for the callback page (the provider does not send it). */
const PENDING_PROVIDER = "buddy.connecting";

/** The step of the guided start the sign-in was begun from, when it was. */
const START_STEP = "buddy.start-step";

const UNAVAILABLE: readonly UnavailableSource[] = ["garmin", "strava", "oura"];
/** Opens the phone app (its URL scheme, apps/mobile/app.json); Today holds the health-app card. */
const PHONE_APP_URL = "buddycoach://";

const MAX_FIT_BYTES = 10 * 1024 * 1024;

const accountId = (provider: IntegrationProvider) => `account-${provider}`;

function when(iso: string, locale: Locale): string {
  return formatDateTime(new Date(iso), locale);
}

/** Leaves for the provider's sign-in; it sends the browser back to `/connections/callback`.
 * `recovery`: sleep and recovery were chosen for an account not connected yet. From the guided
 * start, "Continue" on that page leads back to `startStep`. */
export async function signIn(
  api: CoachApi,
  provider: IntegrationProvider,
  recovery: boolean,
  startStep?: StartStep,
): Promise<void> {
  if (startStep) sessionStorage.setItem(START_STEP, String(startStep));
  else sessionStorage.removeItem(START_STEP);
  sessionStorage.setItem(PENDING_PROVIDER, provider);
  window.location.assign(await api.connectIntegration(provider, recovery));
}

/** Sleep and recovery, off until ticked, chosen before connecting: the sign-in asks for them. */
export function RecoveryChoice({
  provider,
  checked,
  disabled,
  onChange,
}: {
  provider: IntegrationProvider;
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  const { t } = useI18n();
  const note = useId();
  return (
    <>
      <label className="checkbox">
        <input
          type="checkbox"
          aria-describedby={note}
          checked={checked}
          disabled={disabled}
          onChange={(e) => onChange(e.target.checked)}
        />
        {t.connections.recoveryToo(SOURCE_NAME[provider])}
      </label>
      <p id={note} className="muted small">
        {t.connections.recoveryWhat[provider]} {t.connections.recoveryNote}
      </p>
    </>
  );
}

/** The QR code and the link that open the phone app. */
export function PhoneApp() {
  const { t } = useI18n();
  return (
    <div className="phone-app">
      <QrCode value={PHONE_APP_URL} label={t.connections.qrLabel} />
      <div>
        <p className="small">{t.connections.qrText}</p>
        <a href={PHONE_APP_URL}>{t.connections.openApp}</a>
      </div>
    </div>
  );
}

/** Where the data comes from: the phone's health app (watches and smart scales), watch files,
 * typed-in entries, connected accounts, and what is not available. A provider sends the browser
 * back to `/connections/callback`: the same page then finishes connecting and says how it went. */
export function ConnectionsPage() {
  const { api } = useSession();
  const { t, s, locale } = useI18n();
  const status = (w: WorkoutSourceSummary | undefined, m: WeightSourceSummary | undefined) =>
    sourceStatus(w, m, t, locale);
  const [workouts, setWorkouts] = useState<WorkoutSourceSummary[] | null>(null);
  const [accounts, setAccounts] = useState<ProviderStatus[]>([]);
  const [weights, setWeights] = useState<WeightSourceSummary[]>([]);
  const [error, setError] = useMessage();
  const [message, setMessage] = useMessage();
  const [fitMessage, setFitMessage] = useMessage();
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [historyVersion, setHistoryVersion] = useState(0);
  const [connecting, setConnecting] = useState<IntegrationProvider | null>(null);
  const [connected, setConnected] = useMessage();

  const load = useCallback(async () => {
    try {
      const [w, s, a] = await Promise.all([api.workoutSources(), api.weightSources(), api.integrations()]);
      setWorkouts(w);
      setWeights(s);
      setAccounts(a);
    } catch (e) {
      setError(failure(e));
    }
  }, [api]);

  useEffect(() => {
    void load();
  }, [load]);

  const location = useLocation();
  const navigate = useNavigate();
  const started = useRef(false);
  useEffect(() => {
    if (!location.pathname.endsWith("/callback")) return;
    if (started.current) return; // the code works once; React may run effects twice in development
    started.current = true;
    const query = new URLSearchParams(location.search);
    // The code leaves the address and the history at once, so a reload never sends it again.
    const step = Number(sessionStorage.getItem(START_STEP));
    sessionStorage.removeItem(START_STEP);
    void navigate("/connections", { replace: true, state: step ? { step } : null });
    if (!location.search) return; // no answer from a provider (e.g. an old bookmark): just the page
    const provider = sessionStorage.getItem(PENDING_PROVIDER) as IntegrationProvider | null;
    sessionStorage.removeItem(PENDING_PROVIDER);
    const code = query.get("code");
    const state = query.get("state");
    if (!provider || !(provider in SOURCE_NAME) || !code || !state) {
      setError(({ t }) => t.connections.callbackFailed);
      return;
    }
    const name = SOURCE_NAME[provider];
    setConnecting(provider);
    // The choices say what the first sync counted; they are kept from an earlier connection.
    const finish = async () => {
      const result = await api.finishIntegration(provider, code, state);
      const listed = await api.integrations().catch((): ProviderStatus[] => []);
      const chosen = listed.find((a) => a.provider === provider)?.imports;
      return { ...result, data: chosen ? syncedData(chosen) : "entry" as const };
    };
    finish()
      .then(
        (r) =>
          setConnected(({ t, s }) =>
            r.synced
              ? t.connections.callbackDone(name, s.syncText(r, r.data))
              : t.connections.callbackSyncFailed(name),
          ),
        (e: unknown) => setError(failure(e)),
      )
      .finally(() => {
        setConnecting(null);
        void load();
      });
  }, [api, load, location, navigate, setConnected, setError]);

  async function upload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setFitMessage(null);
    setConnected(null);
    setMessage(null);
    if (!/\.(fit|gpx|tcx)$/i.test(file.name))
      return setError(({ t }) => t.connections.notFit);
    if (file.size > MAX_FIT_BYTES) return setError(({ t }) => t.connections.fitTooBig);
    setUploading(true);
    setError(null);
    try {
      const imported = await api.uploadFit(file);
      const leftOut = imported.rejected?.length ?? 0;
      setFitMessage(
        ({ t, s }) => `${s.importText(imported)}.${leftOut ? ` ${t.connections.leftOut(leftOut)}` : ""}`,
      );
      await load();
    } catch (e) {
      setError(failure(e));
    } finally {
      setUploading(false);
    }
  }

  async function act(provider: IntegrationProvider, action: "connect" | "sync" | "disconnect", recovery = false) {
    setBusy(true);
    setError(null);
    setConnected(null);
    setMessage(null);
    try {
      if (action === "connect") {
        await signIn(api, provider, recovery);
        return;
      }
      if (action === "sync") {
        const synced = await api.syncIntegration(provider);
        const data = syncedData(accounts.find((a) => a.provider === provider)?.imports ?? []);
        setMessage(({ s }) => `${s.syncText(synced, data)}.`);
      } else await api.disconnectIntegration(provider);
      await load();
      if (action === "disconnect") keepFocus(document.getElementById(accountId(provider))); // its button is gone
    } catch (e) {
      setError(failure(e));
      await load(); // a failed sync changes the status
    } finally {
      setBusy(false);
      setHistoryVersion((v) => v + 1);
    }
  }

  async function choose(provider: IntegrationProvider, kinds: DataKind[]) {
    setBusy(true);
    setError(null);
    setConnected(null);
    setMessage(null);
    try {
      const updated = await api.setIntegrationImports(provider, kinds);
      setAccounts((all) => all.map((a) => (a.provider === provider ? updated : a)));
      const signIn = !!updated.needs_permission?.length && !accounts.find((a) => a.provider === provider)?.needs_permission?.length;
      setMessage(({ t }) =>
        signIn
          ? t.connections.importsSavedSignIn(SOURCE_NAME[provider])
          : updated.imports.length
            ? t.connections.importsSaved
            : t.connections.paused,
      );
    } catch (e) {
      setError(failure(e));
    } finally {
      setBusy(false);
    }
  }

  const phone = (source: "apple_health" | "health_connect") => (
    <li key={source}>
      <strong>{s.weightSourceLabel[source]}</strong>
      <span className="muted">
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
        <div role="status">
          {connecting && <p>{t.connections.callbackBusy(SOURCE_NAME[connecting])}</p>}
          {connected && <p className="notice">{connected}</p>}
        </div>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
      </section>

      <section className="card" aria-labelledby="c-phone">
        <h2 id="c-phone">{t.connections.phoneTitle}</h2>
        <p>{t.connections.phoneText}</p>
        <PhoneApp />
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
        <label className="upload button secondary">
          {t.connections.upload}
          <input
            type="file"
            accept=".fit,.gpx,.tcx"
            disabled={uploading}
            onChange={(e) => void upload(e)}
          />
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
              busy={busy || connecting !== null}
              historyVersion={historyVersion}
              onAct={(action, recovery) => void act(a.provider, action, recovery)}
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
  onAct: (action: "connect" | "sync" | "disconnect", recovery?: boolean) => void;
  onChoose: (kinds: DataKind[]) => void;
}) {
  const { t, s, locale } = useI18n();
  const [recovery, setRecovery] = useState(false);
  const name = SOURCE_NAME[a.provider];
  const linked = a.status !== "not_connected";
  const needsPermission = a.connected && (a.needs_permission ?? []).length > 0;
  const status = a.available || linked ? s.connectionStatusLabel[a.status] : t.connections.notSetUp;
  return (
    <li className="account">
      <div className="account-head" id={accountId(a.provider)} tabIndex={-1}>
        <strong>{name}</strong>
        <span className={`badge ${a.available || linked ? a.status : "not_connected"}`}>{status}</span>
      </div>
      <p className="muted small">
        {t.connections.what[a.provider]}
        {a.last_sync_at && ` · ${t.connections.lastSync(when(a.last_sync_at, locale))}`}
      </p>
      {a.connected && a.auto_sync && a.imports.some((kind) => !a.needs_permission?.includes(kind)) && (
        <p className="muted small">{s.autoSyncText(a.auto_sync)}</p>
      )}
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
          {a.kinds.includes("recovery") && (
            <p className="muted small">
              {t.connections.recoveryWhat[a.provider]} {t.connections.recoveryNote}
            </p>
          )}
        </fieldset>
      )}
      {a.available && !linked && a.kinds.includes("recovery") && (
        <RecoveryChoice provider={a.provider} checked={recovery} disabled={busy} onChange={setRecovery} />
      )}
      {needsPermission && <p className="small notice">{t.connections.permissionText(name)}</p>}
      <div className="actions">
        {a.available && !linked && (
          <button type="button" disabled={busy} onClick={() => onAct("connect", recovery)}>
            {t.connections.connect(name)}
          </button>
        )}
        {a.available && (a.status === "needs_reauth" || needsPermission) && (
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
  const [error, setError] = useMessage();

  useEffect(() => {
    if (!open) return;
    let current = true;
    api.integrationRuns(provider).then(
      (r) => current && setRuns(r),
      (e: unknown) => current && setError(failure(e)),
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

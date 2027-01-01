/** Wording for imports from watches and phone health apps. */

/** "1 new workout, 2 updated, 1 skipped (deleted earlier)" after an import. */
export function importText(result: { created: number; updated: number; skipped?: number }): string {
  const added = result.created === 1 ? "1 new workout" : `${result.created} new workouts`;
  const parts = [added];
  if (result.updated) parts.push(`${result.updated} updated`);
  if (result.skipped) parts.push(`${result.skipped} skipped (deleted earlier)`);
  return parts.join(", ");
}

/** What a sync counts: one kind, or entries of several (nights with weights or workouts). */
export type SyncedData = "weight" | "workout" | "entry";

/** What the syncs of an account count, from the kinds chosen for it. */
export function syncedData(imports: readonly DataKind[]): SyncedData {
  if (imports.includes("recovery")) return "entry";
  return imports.includes("weights") ? "weight" : "workout";
}

/** The counts of a sync and what did not come in although the rest did. */
export interface SyncCounts {
  synced: boolean;
  created: number;
  updated: number;
  missing?: readonly DataKind[];
}

/** "2 new weights, 1 updated" after an account sync, or why nothing happened. */
export function syncText(
  result: SyncCounts,
  what: SyncedData,
): string {
  if (!result.synced) return "Synced less than 10 minutes ago, try again later";
  const many = what === "entry" ? "entries" : `${what}s`;
  const withMissing = (text: string) =>
    result.missing?.length ? `${text}. Sleep and recovery did not come in; try again later` : text;
  if (!result.created && !result.updated) return withMissing(`No new ${many}`);
  const added = result.created === 1 ? `1 new ${what}` : `${result.created} new ${many}`;
  return withMissing(result.updated ? `${added}, ${result.updated} updated` : added);
}

/** What an account can bring in (the API's `DataKind`). */
export type DataKind = "weights" | "workouts" | "recovery";
/** How an account stands (the API's `ConnectionStatus`). */
export type ConnectionStatus = "not_connected" | "connected" | "error" | "needs_reauth";
/** Sources shown in the hub that cannot be connected directly, with the reason. */
export type UnavailableSource = "garmin" | "strava" | "oura";
/** One sync of an account: counts and an error code only. */
export interface SyncRunSummary {
  trigger: "connect" | "manual" | "auto";
  outcome: "ok" | "failed" | "reauth";
  created: number;
  updated: number;
  skipped: number;
  error_code: string | null;
}

/** Brand names of the sources in the hub; the same in every language. */
export const SOURCE_NAME: Record<"withings" | "whoop" | "polar" | UnavailableSource, string> = {
  withings: "Withings",
  whoop: "WHOOP",
  polar: "Polar",
  garmin: "Garmin",
  strava: "Strava",
  oura: "Oura",
};

/** The devices and accounts that fill in the check-in (the API's `RecoverySource`). */
export const RECOVERY_SOURCE_NAME: Record<
  "whoop" | "polar" | "withings" | "apple_health" | "health_connect",
  string
> = {
  whoop: "WHOOP",
  polar: "Polar",
  withings: "Withings",
  apple_health: "Apple Health",
  health_connect: "Health Connect",
};

export const DATA_KIND_LABEL: Record<DataKind, string> = {
  weights: "Weights",
  workouts: "Workouts",
  recovery: "Sleep and recovery",
};

export const CONNECTION_STATUS_LABEL: Record<ConnectionStatus, string> = {
  not_connected: "Not connected",
  connected: "Connected",
  error: "Last sync failed",
  needs_reauth: "Sign in again",
};

export const UNAVAILABLE_REASON: Record<UnavailableSource, string> = {
  garmin:
    "Garmin has to approve this app before accounts can be connected. Until then use the phone health " +
    "app or upload watch files (.fit).",
  strava:
    "Strava's API terms forbid using its data with AI, which includes your coach. Strava workouts " +
    "come in through the phone health app or watch files.",
  oura:
    "Oura's API terms allow its data with an AI model only through Oura's own AI server and may " +
    "charge for access. Workouts recorded with Oura come in through the phone health app.",
};

const ERROR_TEXT: Record<string, string> = {
  provider_error: "the service did not answer as expected",
  recovery_failed: "sleep and recovery did not come in, the rest did",
  reconnect_required: "the service refused the connection",
  consent_required: "the health-data consent is missing",
};

/** How an account syncs by itself on this server (the API's `AutoSync`). */
export interface AutoSync {
  every_hours: number;
  active_days: number;
}

/** That an account syncs by itself, how often and for whom. */
export function autoSyncText({ every_hours: hours, active_days: days }: AutoSync): string {
  const often = hours === 1 ? "about every hour" : `about every ${hours} hours`;
  return `Syncs by itself ${often} if you used Buddy Coach in the last ${days} days.`;
}

const TRIGGER_TEXT: Record<SyncRunSummary["trigger"], string> = {
  connect: "On connecting",
  manual: "Sync now",
  auto: "Automatic",
};

/** "Sync now · 3 new, 1 updated, 2 skipped" or why it failed, for the sync history. */
export function runText(run: SyncRunSummary): string {
  const how = TRIGGER_TEXT[run.trigger];
  if (run.outcome === "reauth") return `${how} · refused: sign in again`;
  if (run.outcome === "failed")
    return `${how} · failed: ${ERROR_TEXT[run.error_code ?? ""] ?? "an error on our side"}`;
  return `${how} · ${run.created} new, ${run.updated} updated, ${run.skipped} skipped`;
}

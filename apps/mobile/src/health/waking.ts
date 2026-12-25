/**
 * How the phone wakes the closed app for a sync (ADR-0030): about every hour when the system finds
 * it convenient, and on iPhones also when Apple Health has something new. Nothing here is
 * guaranteed by either system.
 */
import type { HealthSource } from "./types";

const TASK = "buddy-coach.health-sync";
/** Never sooner than this many minutes after the last run; the system decides when. */
const INTERVAL_MIN = 60;

/** The native modules are missing in Expo Go and older builds: the app then never wakes. */
function load() {
  try {
    return {
      tasks: require("expo-task-manager") as typeof import("expo-task-manager"),
      background: require("expo-background-task") as typeof import("expo-background-task"),
    };
  } catch {
    return null;
  }
}

let run: () => Promise<void> = async () => undefined;

/** Says what a wake-up does. Must be called while the app's code loads: the system starts the
 * closed app without any screen. */
export function onWake(sync: () => Promise<void>): void {
  run = sync;
  const native = load();
  native?.tasks.defineTask(TASK, async () => {
    await run();
    return native.background.BackgroundTaskResult.Success;
  });
}

/** Repeating it is harmless; it must be repeated on each start and when `recovery` changes. */
export async function startWaking(source: HealthSource, recovery: boolean): Promise<void> {
  await source.watch(recovery, () => void run().catch(() => undefined));
  await load()?.background.registerTaskAsync(TASK, { minimumInterval: INTERVAL_MIN });
}

export async function stopWaking(source: HealthSource): Promise<void> {
  await Promise.all([source.unwatch(), load()?.background.unregisterTaskAsync(TASK)]);
}

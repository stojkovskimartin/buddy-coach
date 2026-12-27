import type { UnitSystem } from "@buddy/shared";
import * as SecureStore from "expo-secure-store";
import { useSyncExternalStore } from "react";

export const UNITS_KEY = "buddy-units";

/** No secret; stored like the theme so startup reads it synchronously without a unit flicker. */
const STORE: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK };

function savedUnits(): UnitSystem {
  try {
    const value = SecureStore.getItem(UNITS_KEY, STORE);
    if (value === "imperial") return "imperial";
  } catch {
    // Not readable: fall back to metric.
  }
  return "metric";
}

let choice: UnitSystem = savedUnits();

const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

let writes: Promise<unknown> = Promise.resolve();

/** Applies the display unit choice at once and remembers it on this phone. */
export function setUnits(units: UnitSystem): void {
  choice = units;
  listeners.forEach((listener) => listener());
  // Serialized so the later of two quick taps always wins.
  writes = writes
    .then(() =>
      units === "metric"
        ? SecureStore.deleteItemAsync(UNITS_KEY, STORE)
        : SecureStore.setItemAsync(UNITS_KEY, units, STORE),
    )
    .catch(() => undefined);
}

/** The display unit choice in Settings. */
export function useUnits(): UnitSystem {
  return useSyncExternalStore(subscribe, () => choice);
}

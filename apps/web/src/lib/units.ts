import type { UnitSystem } from "@buddy/shared";
import { useCallback, useEffect, useState } from "react";

export const UNITS_KEY = "buddy-units";

/** The saved display unit system; "metric" when none is saved or storage is blocked. */
export function savedUnits(): UnitSystem {
  try {
    const value = window.localStorage.getItem(UNITS_KEY);
    if (value === "imperial") return "imperial";
  } catch {
    // Storage blocked (private mode, settings): fall back to metric.
  }
  return "metric";
}

/** Remember the choice on this device (removing the key for the default metric). */
export function applyUnits(units: UnitSystem): void {
  try {
    if (units === "metric") window.localStorage.removeItem(UNITS_KEY);
    else window.localStorage.setItem(UNITS_KEY, units);
  } catch {
    // Not remembered; it still applies until the page is reloaded.
  }
}

/** Every mounted consumer (Settings, cards, charts), so switching updates the screen at once. */
const listeners = new Set<(units: UnitSystem) => void>();

/** The current display unit choice and a setter that saves and broadcasts it. */
export function useUnits(): [UnitSystem, (units: UnitSystem) => void] {
  const [units, setUnits] = useState<UnitSystem>(savedUnits);
  useEffect(() => {
    listeners.add(setUnits);
    return () => {
      listeners.delete(setUnits);
    };
  }, []);
  const choose = useCallback((next: UnitSystem) => {
    applyUnits(next);
    setUnits(next);
    listeners.forEach((update) => update(next));
  }, []);
  return [units, choose];
}

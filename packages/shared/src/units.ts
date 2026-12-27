/** Display unit conversions and locale-aware labels (backend always stores canonical metric). */
import { formatNumber } from "./format";
import type { Locale } from "./i18n";

export type UnitSystem = "metric" | "imperial";

export const UNIT_SYSTEMS: readonly UnitSystem[] = ["metric", "imperial"];

export const KG_PER_LB = 0.45359237;
export const KM_PER_MI = 1.609344;

/** Convert weight for display, rounded to 0.1 kg or 0.1 lb. */
export function displayWeight(kg: number, units: UnitSystem = "metric"): number {
  const value = units === "imperial" ? kg / KG_PER_LB : kg;
  return Math.round(value * 10) / 10;
}

/** Convert distance for display, rounded to 0.01 km or 0.01 mi. */
export function displayDistance(km: number, units: UnitSystem = "metric"): number {
  const value = units === "imperial" ? km / KM_PER_MI : km;
  return Math.round(value * 100) / 100;
}

/** Compact weight unit symbol. Uses Latin "lb" in Macedonian (no standard Cyrillic symbol). */
export function weightUnitLabel(units: UnitSystem, locale: Locale): string {
  if (units === "imperial") return "lb";
  return locale === "mk" ? "кг" : "kg";
}

/** Compact distance unit symbol. Uses Latin "mi" in Macedonian (no standard Cyrillic symbol). */
export function distanceUnitLabel(units: UnitSystem, locale: Locale): string {
  if (units === "imperial") return "mi";
  return locale === "mk" ? "км" : "km";
}

/** Formatted weight value without unit, with 1 decimal (e.g. "77.4" or "170,6"). */
export function formatWeight(kg: number, locale: Locale, units: UnitSystem = "metric"): string {
  return formatNumber(displayWeight(kg, units), locale, 1);
}

/** Formatted distance with unit (e.g. "10 km" or "6.21 mi"). */
export function formatDistance(km: number, locale: Locale, units: UnitSystem = "metric"): string {
  return `${formatNumber(displayDistance(km, units), locale)} ${distanceUnitLabel(units, locale)}`;
}

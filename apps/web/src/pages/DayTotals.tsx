import type { MealDay, NutritionTargets } from "@buddy/api-client";
import { MACROS, aboveTarget, formatNumber } from "@buddy/shared";

import { useI18n } from "../i18n";

/** Calories and macros eaten on a day against the targets, each with a small bar. Without
 * targets only what was eaten is shown, without a day only the targets. Above a target nothing
 * changes its colour: the numbers and one neutral line say it (docs/science.md). */
export function DayTotals({ eaten, targets }: { eaten: MealDay["totals"] | null; targets: NutritionTargets | null }) {
  const { t, s, locale } = useI18n();
  const number = (value: number) => formatNumber(Math.round(value), locale);
  const rows = [
    { key: "kcal" as const, label: t.food.calories, unit: t.units.kcal },
    ...MACROS.map((m) => ({ key: m.key, label: s.macroLabels[m.key], unit: t.units.g })),
  ];
  return (
    <>
      <dl className="totals">
        {rows.map(({ key, label, unit }) => {
          const target = targets?.[key];
          const amount = eaten?.[key];
          if (amount === null) return null; // held back by the server
          return (
            <div key={key}>
              <dt>{label}</dt>
              {amount !== undefined && target ? (
                <dd>
                  <span aria-hidden="true">
                    <strong>{number(amount)}</strong> / {number(target)} {unit}
                  </span>
                  <span className="visually-hidden">{t.food.eatenOf(number(amount), number(target), unit)}</span>
                  <progress max={target} value={Math.min(amount, target)} aria-hidden="true" />
                </dd>
              ) : (
                <dd>
                  <strong>{number(amount ?? target ?? 0)}</strong> {unit}
                </dd>
              )}
            </div>
          );
        })}
      </dl>
      {eaten && eaten.kcal !== null && targets && aboveTarget(eaten.kcal, targets.kcal) && <p className="muted small">{t.food.above}</p>}
    </>
  );
}

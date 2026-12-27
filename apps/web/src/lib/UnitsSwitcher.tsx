import { UNIT_SYSTEMS, type UnitSystem } from "@buddy/shared";
import { useId } from "react";

import { useI18n } from "../i18n";
import { useUnits } from "./units";

const SHORT: Record<UnitSystem, string> = { metric: "kg / km", imperial: "lb / mi" };

/** Metric or imperial display units; remembered per device. */
export function UnitsSwitcher() {
  const [units, setUnits] = useUnits();
  const { s } = useI18n();
  const name = useId();
  return (
    <fieldset className="language-switcher">
      <legend className="visually-hidden">{s.unitsLabel}</legend>
      {UNIT_SYSTEMS.map((option) => (
        <label key={option} className={units === option ? "selected" : ""}>
          <input
            type="radio"
            name={name}
            value={option}
            checked={units === option}
            onChange={() => setUnits(option)}
          />
          <span aria-hidden="true">{SHORT[option]}</span>
          <span className="visually-hidden">{s.unitSystemLabels[option]}</span>
        </label>
      ))}
    </fieldset>
  );
}

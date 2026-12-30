import type { Micronutrients } from "@buddy/api-client";
import { formatNumber } from "@buddy/shared";
import { useState, type SyntheticEvent } from "react";

import { failure, useI18n, useMessage } from "../i18n";
import { useSession } from "../lib/session";

/**
 * Collapsed-by-default adult (19–65) D-A-CH reference card at the bottom of the food diary.
 * Lazily fetches once on first expand and caches across day changes.
 */
export function MicronutrientsCard() {
  const { api } = useSession();
  const { t, s, locale } = useI18n();
  const [data, setData] = useState<Micronutrients | null | undefined>(undefined);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useMessage();

  async function onToggle(event: SyntheticEvent<HTMLDetailsElement>) {
    if (!event.currentTarget.open || data !== undefined || loading) return;
    setLoading(true);
    setError(null);
    try {
      setData(await api.getMicronutrients());
    } catch (e) {
      setError(failure(e));
    } finally {
      setLoading(false);
    }
  }

  return (
    <details className="card" onToggle={(e) => void onToggle(e)}>
      <summary>
        <strong>{s.micronutrients.title}</strong>
      </summary>
      <div className="stack">
        <p className="muted small">{s.micronutrients.intro}</p>
        {loading && <p className="muted">{t.loading}</p>}
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        {data === null && !loading && !error && <p className="muted">{s.micronutrients.unavailable}</p>}
        {data && (
          <ul className="entries">
            {data.items.map((item) => {
              const scope =
                item.upper_limit_scope === "supplements_only"
                  ? s.micronutrients.limitSupp
                  : item.upper_limit_scope === "all_sources"
                    ? s.micronutrients.limitAll
                    : null;
              return (
                <li key={item.nutrient}>
                  <div>
                    <strong>{s.micronutrients.names[item.nutrient]}</strong>
                    <div className="small">
                      {s.micronutrients.refLabel}: {formatNumber(item.daily_reference, locale)} {item.unit}
                      {item.upper_limit !== null && scope !== null && (
                        <>
                          {" · "}
                          {s.micronutrients.limitLabel}: {formatNumber(item.upper_limit, locale)} {item.unit} ({scope})
                        </>
                      )}
                    </div>
                    <div className="muted small">
                      {s.micronutrients.foodLabel}: {s.micronutrients.sources[item.nutrient]}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </details>
  );
}

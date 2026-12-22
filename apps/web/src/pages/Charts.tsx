import { daysBefore, formatDate, formatNumber, type SeriesPoint } from "@buddy/shared";
import { useCallback, useState, type PointerEvent, type ReactNode } from "react";

import { useI18n } from "../i18n";

const HEIGHT = 200;
/** Room for the axis texts: numbers on the left, the unit above, the days below. */
const EDGE = { left: 44, right: 10, top: 26, bottom: 28 };
const DAY_MS = 86_400_000;

type Tone = "accent" | "warm" | "muted";

export interface Series {
  name: string;
  points: readonly SeriesPoint[];
  /** CSS class for the colour (see styles/components.css). */
  tone: Tone;
}

const dayNumber = (day: string) => Date.parse(`${day}T00:00:00Z`) / DAY_MS;

/** Round axis values around a range: 3 to 5 of them, in steps of 1, 2 or 5 (times a power of 10). */
export function axisTicks(low: number, high: number): number[] {
  const rough = Math.max(1, high - low) / 3;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((n) => n * power).find((n) => n >= rough)!;
  const first = Math.floor(low / step);
  const last = Math.max(first + 1, Math.ceil(high / step));
  return Array.from({ length: last - first + 1 }, (_, i) => (first + i) * step);
}

interface Scale {
  x: (day: string) => number;
  y: (value: number) => number;
  /** The width of one day. */
  dayWidth: number;
  /** The bottom of the plot. */
  base: number;
}

/**
 * The frame of every chart: drawn at the width it has on the page, so its texts keep their size
 * on phones; grid lines with values, the first, middle and last day (with the year when it
 * changes), and the values of one day: the nearest to the pointer or finger, or picked with the
 * arrow keys (a slider for assistive technology).
 */
function Chart({
  label,
  days,
  series,
  unit,
  low,
  high,
  children,
}: {
  label: string;
  days: readonly [string, string];
  series: readonly Series[];
  unit: string;
  low: number;
  high: number;
  children: (scale: Scale) => ReactNode;
}) {
  const { t, locale } = useI18n();
  const [width, setWidth] = useState(640);
  const [picked, setPicked] = useState<string | null>(null);

  const measure = useCallback((box: HTMLDivElement | null) => {
    if (!box || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      const next = Math.round(entry?.contentRect.width ?? 0);
      if (next > 0) setWidth(next);
    });
    observer.observe(box);
    return () => observer.disconnect();
  }, []);

  const ticks = axisTicks(low, high);
  const bottom = ticks[0]!;
  const top = ticks[ticks.length - 1]!;
  const digits = ticks[1]! - bottom < 1 ? 1 : 0;
  const first = dayNumber(days[0]);
  const total = Math.max(1, dayNumber(days[1]) - first);
  const dayWidth = (width - EDGE.left - EDGE.right) / (total + 1);
  const base = HEIGHT - EDGE.bottom;
  const scale: Scale = {
    x: (day) => EDGE.left + (dayNumber(day) - first + 0.5) * dayWidth,
    y: (value) => base - ((value - bottom) / (top - bottom)) * (base - EDGE.top),
    dayWidth,
    base,
  };

  const known = [...new Set(series.flatMap((s) => s.points.map((p) => p.day)))].sort();
  const values = (day: string) =>
    series.flatMap((s) => {
      const point = s.points.find((p) => p.day === day);
      return point ? [{ ...s, value: point.value }] : [];
    });
  // One decimal where the values have any (78.0 kg), none otherwise (2,310 kcal).
  const decimals = series.some((s) => s.points.some((p) => !Number.isInteger(p.value))) ? 1 : 0;
  const valueText = (value: number) => `${formatNumber(value, locale, decimals)} ${unit}`.trim();
  const dayText = (day: string) =>
    `${formatDate(day, locale, "medium")}: ${values(day)
      .map((s) => `${s.name} ${valueText(s.value)}`)
      .join(", ")}`;
  const active = picked !== null && known.includes(picked) ? picked : null;

  function pick(event: PointerEvent<HTMLDivElement>) {
    const x = event.clientX - event.currentTarget.getBoundingClientRect().left;
    setPicked(known.reduce((best, day) => (Math.abs(scale.x(day) - x) < Math.abs(scale.x(best) - x) ? day : best)));
  }

  const dates = days[0].slice(0, 4) === days[1].slice(0, 4) ? "short" : "medium";
  const middle = daysBefore(days[1], Math.round(total / 2));
  return (
    <div
      ref={measure}
      className="chart-plot"
      onPointerDown={pick}
      onPointerMove={pick}
      onPointerLeave={(e) => e.pointerType === "mouse" && setPicked(null)}
    >
      <svg className="chart" width={width} height={HEIGHT} role="img" aria-label={label}>
        {unit && (
          <text x={EDGE.left - 8} y={12} className="axis" textAnchor="end">
            {unit}
          </text>
        )}
        {ticks.map((value) => (
          <g key={value}>
            <line className="grid-line" x1={EDGE.left} x2={width - EDGE.right} y1={scale.y(value)} y2={scale.y(value)} />
            <text x={EDGE.left - 8} y={scale.y(value) + 4} className="axis" textAnchor="end">
              {formatNumber(value, locale, digits)}
            </text>
          </g>
        ))}
        <text x={EDGE.left} y={HEIGHT - 6} className="axis">
          {formatDate(days[0], locale, dates)}
        </text>
        {total >= 2 && (
          <text x={(EDGE.left + width - EDGE.right) / 2} y={HEIGHT - 6} className="axis" textAnchor="middle">
            {formatDate(middle, locale, dates)}
          </text>
        )}
        <text x={width - EDGE.right} y={HEIGHT - 6} className="axis" textAnchor="end">
          {formatDate(days[1], locale, dates)}
        </text>
        {active && <line className="cursor" x1={scale.x(active)} x2={scale.x(active)} y1={EDGE.top} y2={base} />}
        {children(scale)}
        {active &&
          values(active).map((s) => (
            <g key={s.name} className={`tone-${s.tone}`}>
              <circle className="picked" cx={scale.x(active)} cy={scale.y(s.value)} r={5} />
            </g>
          ))}
      </svg>
      <input
        type="range"
        className="visually-hidden"
        aria-label={`${label}: ${t.progress.pickDay}`}
        min={0}
        max={known.length - 1}
        value={active ? known.indexOf(active) : known.length - 1}
        aria-valuetext={dayText(active ?? known[known.length - 1]!)}
        onChange={(e) => setPicked(known[Number(e.target.value)]!)}
        onFocus={() => setPicked((day) => day ?? known[known.length - 1]!)}
        onBlur={() => setPicked(null)}
      />
      {active && (
        <div
          className="chart-tip"
          aria-hidden="true"
          // Beside the day, on the side with more room; its texts wrap at the chart's edge.
          style={
            scale.x(active) > width / 2
              ? { right: width - scale.x(active) + 12 }
              : { left: scale.x(active) + 12 }
          }
        >
          <span className="muted">{formatDate(active, locale, "medium")}</span>
          {values(active).map((s) => (
            <span key={s.name} className={`key tone-${s.tone}`}>
              {s.name} <strong>{valueText(s.value)}</strong>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

/** Lines over a shared day range. */
export function LineChart({
  label,
  days,
  series,
  unit,
  values,
}: {
  label: string;
  days: readonly [string, string];
  series: readonly Series[];
  unit: string;
  values?: readonly [number, number];
}) {
  const all = series.flatMap((s) => s.points.map((p) => p.value));
  if (all.length === 0) return null;
  const [low, high] = values ?? [Math.min(...all), Math.max(...all)];
  return (
    <figure className="chart-figure">
      <Chart label={label} days={days} series={series} unit={unit} low={low} high={high}>
        {({ x, y }) =>
          series.map((s) => {
            const points = [...s.points].sort((a, b) => a.day.localeCompare(b.day));
            const path = points.map((p, i) => `${i ? "L" : "M"}${x(p.day).toFixed(1)} ${y(p.value).toFixed(1)}`);
            return (
              <g key={s.name} className={`tone-${s.tone}`}>
                <path d={path.join(" ")} />
                {points.length <= 60 &&
                  points.map((p) => <circle key={p.day} cx={x(p.day)} cy={y(p.value)} r={2.5} />)}
              </g>
            );
          })
        }
      </Chart>
      {series.length > 1 && (
        <figcaption className="legend">
          {series.map((s) => (
            <span key={s.name} className={`key tone-${s.tone}`}>
              {s.name}
            </span>
          ))}
        </figcaption>
      )}
    </figure>
  );
}

/** One bar per day over a day range, with an optional target line named in the legend. */
export function BarChart({
  label,
  name,
  days,
  points,
  target,
  unit,
}: {
  label: string;
  /** What the bars show. */
  name: string;
  days: readonly [string, string];
  points: readonly SeriesPoint[];
  target: number | null;
  unit: string;
}) {
  const { t, locale } = useI18n();
  if (points.length === 0) return null;
  const high = Math.max(1, target ?? 0, ...points.map((p) => p.value));
  return (
    <figure className="chart-figure">
      <Chart label={label} days={days} series={[{ name, points, tone: "accent" }]} unit={unit} low={0} high={high}>
        {({ x, y, dayWidth, base }) => {
          const width = Math.max(1, dayWidth * 0.7);
          return (
            <>
              {points.map((p) => (
                <rect key={p.day} x={x(p.day) - width / 2} y={y(p.value)} width={width} height={base - y(p.value)} />
              ))}
              {target !== null && (
                <line className="target" x1={x(days[0])} x2={x(days[1])} y1={y(target)} y2={y(target)} />
              )}
            </>
          );
        }}
      </Chart>
      {target !== null && (
        <figcaption className="legend">
          <span className="key tone-accent">{name}</span>
          <span className="key tone-warm dashed">
            {t.progress.target} {formatNumber(target, locale)} {unit}
          </span>
        </figcaption>
      )}
    </figure>
  );
}

import { formatDate } from "@buddy/shared";
import { useId, type InputHTMLAttributes, type ReactNode } from "react";

import { useI18n } from "../i18n";

/** A date to pick or type. The browser's own field (keyboard, calendar) orders day and month by the
 * browser's language, not the app's, so the chosen date also stands below it in words. */
export function DateField({
  label,
  value,
  ...input
}: Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "value"> & { label: ReactNode; value: string }) {
  const { locale } = useI18n();
  const words = useId();
  return (
    <div className="date-field">
      <label>
        {label}
        <input {...input} type="date" value={value} aria-describedby={value ? words : undefined} />
      </label>
      {value && (
        <p id={words} className="muted small">
          {formatDate(value, locale, "full")}
        </p>
      )}
    </div>
  );
}

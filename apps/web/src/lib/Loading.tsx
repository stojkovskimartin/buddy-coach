import { useI18n } from "../i18n";

/** A busy indicator (an indeterminate progress bar to assistive technology). */
export function Loading() {
  const { t } = useI18n();
  return (
    <div role="progressbar" aria-label={t.loading.replace("…", "")} className="loading">
      <span className="skeleton" />
      <span className="skeleton short" />
    </div>
  );
}

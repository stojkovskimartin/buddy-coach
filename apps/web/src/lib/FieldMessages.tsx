import { formatDate, type Locale } from "@buddy/shared";
import { useEffect } from "react";

import { useI18n } from "../i18n";
import type { Messages } from "../i18n/messages";

type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

const isField = (target: unknown): target is Field =>
  target instanceof HTMLInputElement || target instanceof HTMLSelectElement || target instanceof HTMLTextAreaElement;

/** What is wrong with a field, in the app's words. */
function messageFor(field: Field, texts: Messages["fields"], locale: Locale): string {
  const { validity } = field;
  if (validity.valueMissing) {
    if (field instanceof HTMLSelectElement || field.type === "radio") return texts.unchosen;
    return field.type === "checkbox" ? texts.unchecked : texts.missing;
  }
  if (!(field instanceof HTMLInputElement)) return texts.other;
  if (validity.typeMismatch && field.type === "email") return texts.email;
  if (validity.patternMismatch) return texts.code; // only the 6-digit codes have a pattern
  if (validity.tooShort) return texts.tooShort(field.minLength);
  if (field.type === "date" && validity.rangeUnderflow) return texts.dateMin(formatDate(field.min, locale, "medium"));
  if (field.type === "date" && validity.rangeOverflow) return texts.dateMax(formatDate(field.max, locale, "medium"));
  return texts.other;
}

/** The browser checks required and limited fields and shows its message at the field, but in its
 * own language; this gives it the app's text. */
export function FieldMessages() {
  const { t, locale } = useI18n();
  useEffect(() => {
    const onInvalid = ({ target }: Event) => {
      if (!isField(target)) return;
      target.setCustomValidity("");
      if (!target.validity.valid) target.setCustomValidity(messageFor(target, t.fields, locale));
    };
    // A text once set counts as a mistake until it is cleared: when the field changes, and before
    // every new check (also of a field the app itself has filled in; Enter "clicks" the button too).
    const onChange = ({ target }: Event) => {
      if (isField(target)) target.setCustomValidity("");
    };
    const onClick = ({ target }: Event) => {
      const button = target instanceof Element ? target.closest<HTMLButtonElement>("button[type=submit]") : null;
      for (const field of button?.form?.elements ?? []) if (isField(field)) field.setCustomValidity("");
    };
    const listeners = [["invalid", onInvalid], ["input", onChange], ["change", onChange], ["click", onClick]] as const;
    for (const [type, listener] of listeners) document.addEventListener(type, listener, { capture: true });
    return () => {
      for (const [type, listener] of listeners) document.removeEventListener(type, listener, { capture: true });
    };
  }, [t, locale]);
  return null;
}

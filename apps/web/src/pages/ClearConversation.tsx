import { useEffect, useRef, useState } from "react";

import { failure, useI18n, useMessage } from "../i18n";
import { keepFocus } from "../lib/focus";
import { useSession } from "../lib/session";

/** Deletes the conversation with the coach after a confirmation: on the coach page, and in
 * Settings, where it also works without the health-data consent. */
export function ClearConversation({
  label,
  disabled = false,
  onBusy,
  onCleared,
}: {
  label: string;
  disabled?: boolean;
  /** While the conversation is being deleted. */
  onBusy?: (busy: boolean) => void;
  onCleared?: () => void;
}) {
  const { api } = useSession();
  const { t } = useI18n();
  const [step, setStep] = useState<"idle" | "confirm" | "busy">("idle");
  const [message, setMessage] = useMessage();
  const cancel = useRef<HTMLButtonElement>(null);
  const open = useRef<HTMLButtonElement>(null);
  const reopened = useRef(false);

  useEffect(() => {
    if (step === "confirm") cancel.current?.focus();
    if (step === "idle" && reopened.current) keepFocus(open.current);
    reopened.current = step !== "idle";
  }, [step]);

  async function clear() {
    setStep("busy");
    onBusy?.(true);
    setMessage(null);
    try {
      await api.clearCoachConversation();
      setStep("idle");
      setMessage(({ t: texts }) => texts.coach.cleared);
      onCleared?.();
    } catch (e) {
      setStep("idle");
      setMessage(failure(e));
    } finally {
      onBusy?.(false);
    }
  }

  return (
    <div className="clear-conversation">
      {step === "idle" ? (
        <button
          ref={open}
          type="button"
          className="secondary small-button"
          disabled={disabled}
          onClick={() => {
            setMessage(null);
            setStep("confirm");
          }}
        >
          {label}
        </button>
      ) : (
        <div role="group" aria-label={label} className="confirm">
          <p>{t.coach.clearConfirm}</p>
          <div className="actions">
            <button type="button" className="danger small-button" disabled={disabled || step === "busy"} onClick={() => void clear()}>
              {t.delete}
            </button>
            <button
              ref={cancel}
              type="button"
              className="ghost small-button"
              disabled={step === "busy"}
              onClick={() => setStep("idle")}
            >
              {t.cancel}
            </button>
          </div>
        </div>
      )}
      {message && (
        <p role="status" className="muted small">
          {message}
        </p>
      )}
    </div>
  );
}

import type { RedFlag } from "@buddy/api-client";
import { useEffect, useRef, useState } from "react";

import { failure, useI18n, useMessage } from "../i18n";

/** Says that the coach pauses because of a red flag, with the button to go on: the only way to
 * release it (besides a day's wait or deleting the conversation). After an emergency it asks once
 * more. */
export function RedFlagBar({ flag, release }: { flag: RedFlag; release: () => Promise<void> }) {
  const { t } = useI18n();
  const [step, setStep] = useState<"idle" | "confirm" | "busy">("idle");
  const [error, setError] = useMessage();
  const cancel = useRef<HTMLButtonElement>(null);
  const emergency = flag.safety_category === "emergency";
  const doctor = emergency || flag.safety_category === "injury";

  useEffect(() => {
    if (step === "confirm") cancel.current?.focus();
  }, [step]);

  async function go() {
    setStep("busy");
    setError(null);
    try {
      await release();
    } catch (e) {
      setError(failure(e));
      setStep("idle");
    }
  }

  return (
    <section className="red-flag" aria-label={doctor ? t.coach.pausedDoctor : t.coach.pausedOther}>
      <p>{step === "confirm" ? t.coach.releaseConfirm : doctor ? t.coach.pausedDoctor : t.coach.pausedOther}</p>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <div className="actions">
        {step === "confirm" ? (
          <>
            <button type="button" className="small-button" onClick={() => void go()}>
              {t.coach.releaseYes}
            </button>
            <button ref={cancel} type="button" className="ghost small-button" onClick={() => setStep("idle")}>
              {t.cancel}
            </button>
          </>
        ) : (
          <button
            type="button"
            className="secondary small-button"
            disabled={step === "busy"}
            onClick={() => (emergency ? setStep("confirm") : void go())}
          >
            {doctor ? t.coach.releaseDoctor : t.coach.releaseOther}
          </button>
        )}
      </div>
    </section>
  );
}

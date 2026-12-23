import type { RedFlag } from "@buddy/api-client";
import { useEffect, useId, useRef, useState } from "react";

import { failure, useI18n, useMessage } from "../i18n";
import { keepFocus } from "../lib/focus";

/** Emergencies and injuries go on after a doctor's check, the others once they are sorted. */
export function needsDoctor(flag: RedFlag): boolean {
  return flag.safety_category === "emergency" || flag.safety_category === "injury";
}

/** Says that the coach pauses because of a red flag, with the button to go on: the only way to
 * release it (besides a day's wait or deleting the conversation). An emergency always shows the
 * numbers to call, and its button asks once more. */
export function RedFlagBar({ flag, release }: { flag: RedFlag; release: () => Promise<void> }) {
  const { t } = useI18n();
  const [step, setStep] = useState<"idle" | "confirm" | "busy">("idle");
  const [error, setError] = useMessage();
  const question = useId();
  const cancel = useRef<HTMLButtonElement>(null);
  const goOn = useRef<HTMLButtonElement>(null);
  const asked = useRef(false);
  const emergency = flag.safety_category === "emergency";
  const doctor = needsDoctor(flag);

  useEffect(() => {
    // The button pressed gives way to others: focus goes to one of them, and back.
    if (step === "confirm") cancel.current?.focus();
    else if (step === "idle" && asked.current) keepFocus(goOn.current);
    asked.current = step !== "idle";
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
      <div>
        <p id={question}>
          {step === "confirm" ? t.coach.releaseConfirm : doctor ? t.coach.pausedDoctor : t.coach.pausedOther}
        </p>
        {emergency && <p className="numbers">{t.coach.emergencyNumbers}</p>}
      </div>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <div className="actions">
        {step === "confirm" ? (
          <>
            <button type="button" className="small-button" aria-describedby={question} onClick={() => void go()}>
              {t.coach.releaseYes}
            </button>
            <button
              ref={cancel}
              type="button"
              className="ghost small-button"
              aria-describedby={question}
              onClick={() => setStep("idle")}
            >
              {t.cancel}
            </button>
          </>
        ) : (
          <button
            ref={goOn}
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

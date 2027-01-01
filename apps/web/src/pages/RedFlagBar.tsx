import type { RedFlag } from "@buddy/api-client";
import { flagNumbers, tapGuard } from "@buddy/shared";
import { useEffect, useId, useLayoutEffect, useRef, useState, type MouseEvent } from "react";

import { failure, useI18n, useMessage } from "../i18n";
import { keepFocus } from "../lib/focus";

/** Emergencies and injuries go on after a doctor's check, the others once they are sorted. */
function needsDoctor(flag: RedFlag): boolean {
  return flag.safety_category === "emergency" || flag.safety_category === "injury";
}

/** The text that says why the coach pauses. */
export function pausedText(flag: RedFlag): "pausedDoctor" | "pausedCrisis" | "pausedOther" {
  if (needsDoctor(flag)) return "pausedDoctor";
  return flag.safety_category === "mental_health" ? "pausedCrisis" : "pausedOther";
}

/** Says that the coach pauses because of a red flag, with the button to go on: the only way to
 * release it (besides a day's wait or deleting the conversation). An emergency and a crisis always
 * show the numbers to call, both when a message named both; each is released on its own, and their
 * buttons ask once more. A tap right after the bar appeared or changed counts for nothing. */
export function RedFlagBar({ flag, release }: { flag: RedFlag; release: () => Promise<void> }) {
  const { t, s } = useI18n();
  const [step, setStep] = useState<"idle" | "confirm" | "busy">("idle");
  const [error, setError] = useMessage();
  const question = useId();
  const cancel = useRef<HTMLButtonElement>(null);
  const goOn = useRef<HTMLButtonElement>(null);
  const asked = useRef(false);
  const emergency = flag.safety_category === "emergency";
  const crisis = flag.safety_category === "mental_health";
  const numbers = flagNumbers(flag);
  const paused = t.coach[pausedText(flag)];
  const [guard] = useState(() => tapGuard(() => performance.now()));
  useLayoutEffect(() => guard.changed(), [guard, step, flag.turn_id, flag.safety_category]);
  /** `detail` is 0 for a key or a screen reader: these never press by accident. */
  const meant = (action: () => void) => (event: MouseEvent) => {
    if (event.detail === 0 || !guard.early()) action();
  };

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
    <section className="red-flag" aria-label={paused}>
      <div>
        <p id={question}>
          {step !== "confirm" ? paused : crisis ? s.safeQuestion : t.coach.releaseConfirm}
        </p>
        {numbers && <p className="numbers">{numbers === "allNumbers" ? s.allNumbers : t.coach[numbers]}</p>}
      </div>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <div className="actions">
        {step === "confirm" ? (
          <>
            <button type="button" className="small-button" aria-describedby={question} onClick={meant(() => void go())}>
              {crisis ? s.safeYes : t.coach.releaseYes}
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
            onClick={meant(() => (emergency || crisis ? setStep("confirm") : void go()))}
          >
            {needsDoctor(flag) ? t.coach.releaseDoctor : crisis ? t.coach.releaseCrisis : t.coach.releaseOther}
          </button>
        )}
      </div>
    </section>
  );
}

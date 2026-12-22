import { ApiError, type Recognition, type RecognitionStatus } from "@buddy/api-client";
import { useCallback, useEffect, useRef, useState } from "react";

import { useI18n } from "../i18n";
import { errorMessage, useSession } from "../lib/session";
import { ConsentCard, findConsent, recipientLabel, useConsents } from "./Consent";

/** Whether this server recognises food on meal photos; null until known (or when it failed:
 * the button then stays hidden). */
export function useRecognitionStatus(): RecognitionStatus | null {
  const { api } = useSession();
  const [status, setStatus] = useState<RecognitionStatus | null>(null);
  useEffect(() => {
    let active = true;
    api.recognitionStatus().then(
      (s) => active && setStatus(s),
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [api]);
  return status;
}

/** A recognised food as the user edits it. */
interface Row {
  name: string;
  grams: string;
}

type Phase =
  | { step: "starting" }
  | { step: "consent" }
  | { step: "running" }
  | { step: "done"; result: Recognition; rows: Row[] }
  | { step: "failed"; message: string };

/**
 * Recognises the food on one meal photo: asks for the consent first (naming who receives the
 * photo), waits with a Cancel button, then lists the foods as editable estimates. Nothing is
 * logged here: each row leads to the food search or the typed-in form, where the user adds it.
 */
export function PhotoRecognition({
  photoId,
  recipient,
  addedRows,
  onFind,
  onType,
  onClose,
}: {
  photoId: string;
  /** The status's `provider_label`. */
  recipient: string | null;
  /** The foods (by place in the list) already logged. */
  addedRows: readonly number[];
  onFind: (row: number, name: string, grams: string) => void;
  onType: (row: number, name: string, grams: string) => void;
  onClose: () => void;
}) {
  const { api } = useSession();
  const { t } = useI18n();
  const r = t.recognition;
  const { consents, error: consentsError, set } = useConsents();
  const [phase, setPhase] = useState<Phase>({ step: "starting" });
  const controller = useRef<AbortController | null>(null);
  /** Set once the user closed the panel (or left): no photo is sent after that. */
  const closed = useRef(false);

  const run = useCallback(async () => {
    if (closed.current) return;
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    setPhase({ step: "running" });
    try {
      const result = await api.recognisePhoto(photoId, current.signal);
      if (current.signal.aborted) return;
      setPhase({ step: "done", result, rows: result.items.map((i) => ({ name: i.name, grams: String(i.grams) })) });
    } catch (e) {
      if (current.signal.aborted) return;
      // Only this purpose is asked here; a missing health-data consent has its own screen.
      if (e instanceof ApiError && e.code === "consent_required" && e.purpose === "food_photos_ai") {
        return setPhase({ step: "consent" });
      }
      const code = e instanceof ApiError ? e.code : "";
      const message =
        code === "provider_error"
          ? r.failed
          : code === "recognition_busy"
            ? r.busy
            : code === "recognition_unavailable"
              ? r.unavailable
              : errorMessage(e);
      setPhase({ step: "failed", message });
    }
  }, [api, photoId, r]);

  // Leaving (or picking another photo) stops waiting for the answer, and a consent still being
  // saved then sends nothing. Declared before the effect that starts, so it is open by then
  // (also after StrictMode's extra unmount and mount).
  useEffect(() => {
    closed.current = false;
    return () => {
      closed.current = true;
      controller.current?.abort();
    };
  }, []);

  const known = consents !== null || consentsError !== null;
  const allowed = findConsent(consents, "food_photos_ai")?.current === true;
  useEffect(() => {
    if (phase.step !== "starting" || !known) return;
    // Unknown consent (loading failed): ask the server, which refuses without consent.
    if (consents && !allowed) setPhase({ step: "consent" });
    else void run();
  }, [phase.step, known, consents, allowed, run]);

  function cancel() {
    closed.current = true;
    controller.current?.abort();
    onClose();
  }

  function edit(index: number, change: Partial<Row>) {
    setPhase((p) =>
      p.step === "done" ? { ...p, rows: p.rows.map((row, i) => (i === index ? { ...row, ...change } : row)) } : p,
    );
  }

  const label = recipient === null ? t.privacy.photoRecipientUnknown : recipientLabel(recipient, t);

  return (
    <section className="drawer recognition" aria-labelledby="recognition-title" aria-busy={phase.step === "running"}>
      <h3 id="recognition-title">{phase.step === "done" ? phase.result.dish : r.title}</h3>
      {phase.step === "consent" && (
        <ConsentCard
          id="photo-consent-title"
          title={r.consentTitle}
          text={r.consentText(label)}
          stillOff={r.stillOff}
          onAllow={async () => {
            await set("food_photos_ai", true);
            if (closed.current) return; // closed while the consent was saved
            await run();
          }}
        />
      )}
      {(phase.step === "starting" || phase.step === "running") && (
        <div className="recognition-wait" role="status">
          <span className="spinner" aria-hidden="true" />
          <p>
            {r.running}
            <br />
            <span className="muted small">{r.slow}</span>
          </p>
        </div>
      )}
      {phase.step === "failed" && (
        <>
          <p role="alert" className="error">
            {phase.message}
          </p>
          <button type="button" className="secondary" onClick={() => void run()}>
            {t.tryAgain}
          </button>
        </>
      )}
      {phase.step === "done" && (
        <>
          {phase.result.provider === "dev" && <p className="muted small">{r.devNote}</p>}
          <p className="muted small">{r.intro}</p>
          <ul className="recognised">
            {phase.rows.map((row, index) => (
              <li key={index}>
                <label>
                  {r.name}
                  <input maxLength={60} value={row.name} onChange={(e) => edit(index, { name: e.target.value })} />
                </label>
                <label>
                  {r.grams}
                  <input inputMode="decimal" maxLength={8} value={row.grams} onChange={(e) => edit(index, { grams: e.target.value })} />
                </label>
                <div className="actions">
                  <button
                    type="button"
                    className="secondary"
                    disabled={!row.name.trim()}
                    aria-label={r.findEntry(row.name)}
                    onClick={() => onFind(index, row.name.trim(), row.grams)}
                  >
                    {r.find}
                  </button>
                  <button
                    type="button"
                    className="link"
                    aria-label={r.typeEntry(row.name)}
                    onClick={() => onType(index, row.name.trim(), row.grams)}
                  >
                    {r.type}
                  </button>
                  {addedRows.includes(index) && <span className="badge connected">✓ {r.added}</span>}
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
      <button type="button" className="link" onClick={cancel}>
        {phase.step === "running" || phase.step === "starting" ? t.cancel : t.close}
      </button>
    </section>
  );
}

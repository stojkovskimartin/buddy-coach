/**
 * Food recognition on meal photos (ADR-0012): the server's status, and the consent helpers the
 * Food and Profile screens share with the coach's consent card.
 */
import type { Consent, ConsentPurpose, Consents, RecognitionStatus } from "@buddy/api-client";
import { useCallback, useEffect, useRef, useState } from "react";

import type { Messages } from "../i18n/messages";
import { errorMessage, useSession } from "./session";

/** Whether this server recognises food on meal photos; null until known (or when it failed:
 * the Recognise button then stays hidden). */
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

/** The user's consents: `null` until loaded (or when loading failed, with `error` set). `reload`
 * asks again (an earlier answer still on its way is then ignored); `set` gives or withdraws one
 * consent and updates the list. */
export function useConsents() {
  const { api } = useSession();
  const [consents, setConsents] = useState<Consents | null>(null);
  const [error, setError] = useState<string | null>(null);
  const request = useRef(0);

  const reload = useCallback(() => {
    const id = ++request.current; // only the newest answer counts, and none after leaving
    api.getConsents().then(
      (c) => {
        if (id !== request.current) return;
        setConsents(c);
        setError(null);
      },
      (e: unknown) => {
        if (id === request.current) setError(errorMessage(e));
      },
    );
  }, [api]);

  useEffect(() => {
    reload();
    return () => {
      request.current++;
    };
  }, [reload]);

  const set = useCallback(
    async (purpose: ConsentPurpose, granted: boolean) => {
      const updated = await api.setConsent(purpose, granted);
      setConsents((c) =>
        c ? { ...c, consents: c.consents.map((x) => (x.purpose === purpose ? updated : x)) } : c,
      );
      return updated;
    },
    [api],
  );

  return { consents, error, reload, set };
}

export function findConsent(consents: Consents | null, purpose: ConsentPurpose): Consent | undefined {
  return consents?.consents.find((c) => c.purpose === purpose);
}

/** The server's fixed recipient values, by catalog key; any other value is a host name. */
const RECIPIENTS: Record<string, keyof Messages["recipients"]> = {
  "none: answers come from the app itself": "dev",
  "none: a model on this server": "local",
  "Anthropic (USA)": "anthropic",
  "the AI provider this server uses": "unknown",
};

/** Who receives the data (`ai_recipient` or the recognition's `provider_label`), translated. */
export function recipientLabel(value: string, t: Messages): string {
  const key = RECIPIENTS[value];
  return key ? t.recipients[key] : value;
}

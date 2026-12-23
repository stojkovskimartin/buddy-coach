import type { Photo, PhotoKind } from "@buddy/api-client";
import { formatDate } from "@buddy/shared";
import { useCallback, useEffect, useRef, useState, type ChangeEvent, type ReactNode } from "react";

import { failure, useI18n, useMessage } from "../i18n";
import { keepFocus } from "../lib/focus";
import { useSession } from "../lib/session";

const ACCEPT = "image/jpeg,image/png,image/webp";
const MAX_BYTES = 10 * 1024 * 1024;

/** A private photo: fetched with the session as a blob and shown through a short-lived URL. */
function PhotoImage({ photo, size, alt }: { photo: Photo; size: "full" | "thumb"; alt: string }) {
  const { api } = useSession();
  const { t } = useI18n();
  const [url, setUrl] = useState<string | "failed" | null>(null);
  useEffect(() => {
    let objectUrl: string | null = null;
    let active = true;
    api.photoImage(photo.id, size).then(
      (blob) => {
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      },
      () => active && setUrl("failed"),
    );
    return () => {
      active = false;
      setUrl(null);
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [api, photo.id, size]);
  if (url && url !== "failed") return <img src={url} alt={alt} />;
  const state = url === "failed" ? t.photos.failedState : t.photos.loadingState;
  return <span className="photo-placeholder" role="img" aria-label={`${alt} (${state})`} />;
}

/** Picks one photo and uploads it. */
export function PhotoUpload({
  kind,
  label,
  className = "secondary",
  icon,
  onUploaded,
}: {
  kind: PhotoKind;
  label: string;
  className?: string;
  icon?: ReactNode;
  onUploaded: (photo: Photo) => void | Promise<void>;
}) {
  const { api } = useSession();
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useMessage();

  async function pick(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = ""; // the same file can be picked again
    if (!file) return;
    if (!ACCEPT.split(",").includes(file.type)) return setError(({ t }) => t.photos.wrongType);
    if (file.size > MAX_BYTES) return setError(({ t }) => t.photos.tooBig);
    setBusy(true);
    setError(null);
    try {
      await onUploaded(await api.uploadPhoto(kind, file));
    } catch (e) {
      setError(failure(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <label className={`upload button ${className}`}>
        {icon}
        {busy ? t.photos.uploading : label}
        <input type="file" accept={ACCEPT} disabled={busy} onChange={(e) => void pick(e)} />
      </label>
    </>
  );
}

/**
 * Photos of one kind (meal, progress or avatar) in a period, with upload and delete. Photos are
 * shrunk and stripped of location data by the server; only their owner can see them.
 */
export function PhotoStrip({
  kind,
  title,
  range,
  canAdd = true,
  action,
  version = 0,
}: {
  kind: PhotoKind;
  title: string;
  range?: { from: string; to: string };
  canAdd?: boolean;
  /** Something to offer under each photo (e.g. "Recognise"); `n` counts from 1. */
  action?: ((photo: Photo, n: number) => ReactNode) | undefined;
  /** Another number loads the list again (a photo was added elsewhere on the page). */
  version?: number;
}) {
  const { api } = useSession();
  const { t, locale } = useI18n();
  const [photos, setPhotos] = useState<Photo[] | null>(null); // null until loaded
  const [open, setOpen] = useState<Photo | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useMessage();
  const request = useRef(0);
  const group = useRef<HTMLDivElement>(null);
  const openers = useRef(new Map<string, HTMLButtonElement>());
  const from = range?.from;
  const to = range?.to;

  const load = useCallback(async () => {
    const id = ++request.current;
    try {
      const list = await api.listPhotos({ kind, ...(from && to ? { from, to } : {}) });
      if (id === request.current) setPhotos(list);
    } catch (e) {
      if (id === request.current) setError(failure(e));
    }
  }, [api, kind, from, to]);

  useEffect(() => {
    void load();
  }, [load, version]);

  /** The buttons of the open photo go with it: focus goes back to its place in the list. Escape
   * closes it from anywhere on the page, without taking the focus from there. */
  const close = useCallback((photo: Photo) => {
    setOpen(null);
    keepFocus(openers.current.get(photo.id) ?? group.current, group.current);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close(open);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, close]);

  async function change(action: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await action();
      setOpen(null);
      keepFocus(group.current, group.current?.querySelector("figure"));
      await load();
    } catch (e) {
      setError(failure(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="photos" role="group" aria-label={title} ref={group} tabIndex={-1}>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {!canAdd && photos?.length === 0 && <p className="muted">{t.photos.none}</p>}
      {photos && photos.length > 0 && (
        <ul className="photo-grid">
          {photos.map((p, index) => (
            <li key={p.id}>
              <button
                type="button"
                className="photo"
                ref={(button) => {
                  if (button) openers.current.set(p.id, button);
                  else openers.current.delete(p.id);
                }}
                aria-label={t.photos.open(title, formatDate(p.day, locale, "medium"))}
                onClick={() => setOpen(p)}
              >
                <PhotoImage photo={p} size="thumb" alt={t.photos.alt(title, formatDate(p.day, locale, "medium"))} />
              </button>
              {action?.(p, index + 1)}
            </li>
          ))}
        </ul>
      )}
      {open && (
        <figure className="photo-open">
          <PhotoImage photo={open} size="full" alt={t.photos.alt(title, formatDate(open.day, locale, "medium"))} />
          <figcaption>
            {formatDate(open.day, locale, "medium")}
            <button type="button" className="link" onClick={() => close(open)}>
              {t.close}
            </button>
            <button
              type="button"
              className="link"
              disabled={busy}
              onClick={() => void change(() => api.deletePhoto(open.id))}
            >
              {t.photos.delete}
            </button>
          </figcaption>
        </figure>
      )}
      {canAdd && (
        <PhotoUpload
          kind={kind}
          label={kind === "avatar" ? t.photos.chooseAvatar : t.photos.add}
          onUploaded={() => {
            setOpen(null);
            return load();
          }}
        />
      )}
    </div>
  );
}

import { dayMark, formatDate } from "@buddy/shared";
import { ApiError, newMessageId, type Photo, type PhotoKind } from "@buddy/api-client";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Alert, Image, Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { useI18n } from "../i18n";
import { useForeground } from "../lib/phone";
import { errorMessage, useSession } from "../lib/session";
import { dataUri, pickPhoto, type PhotoSource } from "../lib/photos";
import { font, radius, space, themed } from "../theme";
import { Button, ErrorBanner } from "./ui";

/** A private photo: downloaded with the session and shown from memory, never by URL. */
function PhotoImage({ photo, size, label }: { photo: Photo; size: "full" | "thumb"; label: string }) {
  const styles = useStyles();
  const { api } = useSession();
  const { t } = useI18n();
  const [uri, setUri] = useState<string | "failed" | null>(null);
  useEffect(() => {
    let active = true;
    api
      .photoImage(photo.id, size)
      .then(dataUri)
      .then(
        (u) => active && setUri(u),
        () => active && setUri("failed"),
      );
    return () => {
      active = false;
    };
  }, [api, photo.id, size]);
  const style = size === "thumb" ? styles.thumb : styles.full;
  if (uri && uri !== "failed")
    return <Image source={{ uri }} style={style} resizeMode={size === "thumb" ? "cover" : "contain"} accessible accessibilityLabel={label} />;
  const state = uri === "failed" ? t.photos.failedState : t.photos.loadingState;
  return (
    <View style={[style, styles.placeholder]} accessible accessibilityLabel={`${label} (${state})`}>
      {size === "full" && <Text style={styles.state}>{uri === "failed" ? t.photos.failed : t.loading}</Text>}
    </View>
  );
}

/** Errors from uploading a photo that sending the same bytes again cannot fix. */
function isPermanentUploadError(error: unknown): boolean {
  if (!(error instanceof ApiError)) return false;
  if (error.code === "photo_quota_exceeded") return true;
  return error.status === 400 || error.status === 413 || error.status === 415 || error.status === 422;
}

/** "Take a photo" and "Choose from photos": uploads the photo and hands it over. One whose upload
 * failed stays in memory only, for "Try again", until it is uploaded, another one is picked, these
 * buttons go (logout) or its day is over: the server files a photo under the day it arrives. */
export function PhotoButtons({
  kind,
  purpose,
  onUploaded,
  onUnseen,
  takePhoto = false,
  onTakePhoto,
}: {
  kind: PhotoKind;
  /** Spoken before each button's label, where a screen has these buttons twice. */
  purpose?: string;
  onUploaded: (photo: Photo) => void | Promise<void>;
  /** Gets the error of an upload that failed after these buttons were gone. */
  onUnseen?: ((message: string) => void) | undefined;
  /** Open the camera now (a quick action); `onTakePhoto` is called as it opens. */
  takePhoto?: boolean;
  onTakePhoto?: (() => void) | undefined;
}) {
  const styles = useStyles();
  const { api } = useSession();
  const { t } = useI18n();
  const [busy, setBusy] = useState<PhotoSource | "again" | null>(null);
  const [failed, setFailed] = useState<{ id: string; image: Blob; ofAnotherDay: () => boolean } | null>(null);
  const again = useRef(false); // a second tap before the busy state shows sends nothing twice
  const [error, setError] = useState<string | null>(null);
  const gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
    };
  }, []);

  /** Whether the failed photo's day is over; then it is dropped, and said why. */
  function dropOld(): boolean {
    if (!failed?.ofAnotherDay()) return false;
    setFailed(null);
    setError(t.photos.ofAnotherDay);
    return true;
  }
  useForeground(() => void (busy === null && dropOld()));

  async function add(from: PhotoSource | "again") {
    if (from === "again") {
      if (again.current || dropOld()) return;
      again.current = true;
    }
    setBusy(from);
    if (!failed) setError(null); // else it says why there is "Try again", also when no other is picked
    try {
      const image = from === "again" ? failed?.image : await pickPhoto(from);
      if (!image) return;
      const id = from === "again" ? failed?.id : newMessageId();
      if (!id) return;
      setError(null);
      if (from !== "again") {
        const picked = dayMark();
        picked.set();
        setFailed({ id, image, ofAnotherDay: kind === "avatar" ? () => false : picked.past });
      }
      const photo = await api.uploadPhoto(kind, image, id);
      setFailed(null);
      await onUploaded(photo);
    } catch (e) {
      if (gone.current) onUnseen?.(errorMessage(e));
      else {
        if (isPermanentUploadError(e)) setFailed(null);
        setError(errorMessage(e));
      }
    } finally {
      if (from === "again") again.current = false;
      setBusy(null);
    }
  }

  useEffect(() => {
    if (!takePhoto) return;
    onTakePhoto?.();
    void add("camera");
    // `add` is a new function each render; only a new request opens the camera.
  }, [takePhoto, onTakePhoto]);

  const avatar = kind === "avatar";
  const spoken = (label: string) => (purpose ? `${purpose}: ${label}` : label);
  const take = avatar ? t.photos.takeAvatar : t.photos.take;
  const choose = avatar ? t.photos.chooseAvatar : t.photos.choose;
  return (
    <View style={styles.actions}>
      <ErrorBanner message={error} />
      {failed && (error || busy === "again") && (
        <Button
          label={t.tryAgain}
          accessibilityLabel={spoken(t.tryAgain)}
          busy={busy === "again"}
          disabled={busy !== null}
          onPress={() => void add("again")}
        />
      )}
      <Button
        variant="secondary"
        label={take}
        accessibilityLabel={spoken(take)}
        busy={busy === "camera"}
        disabled={busy !== null}
        onPress={() => void add("camera")}
      />
      <Button
        variant="secondary"
        label={choose}
        accessibilityLabel={spoken(choose)}
        busy={busy === "library"}
        disabled={busy !== null}
        onPress={() => void add("library")}
      />
    </View>
  );
}

/** Photos of one kind (meal, progress or avatar) in a period: take one with the camera or pick
 * one, open it, delete it. Shrunk on the phone and again on the server; only their owner sees them. */
export function PhotoStrip({
  kind,
  title,
  one,
  range,
  canAdd = true,
  reloadKey = 0,
  action,
  takePhoto = false,
  onTakePhoto,
  onUnseen,
}: {
  kind: PhotoKind;
  title: string;
  /** Item name for one photo, e.g. "meal photo". */
  one: string;
  range?: { from: string; to: string };
  canAdd?: boolean;
  /** A new value reloads the list. */
  reloadKey?: number;
  /** Something to offer under each photo (e.g. "Recognise"); `n` counts from 1. */
  action?: ((photo: Photo, n: number) => ReactNode) | undefined;
  /** Open the camera now (a quick action); `onTakePhoto` is called as it opens. */
  takePhoto?: boolean;
  onTakePhoto?: () => void;
  /** Gets the error of an upload that failed after the strip was gone. */
  onUnseen?: (message: string) => void;
}) {
  const styles = useStyles();
  const { api } = useSession();
  const { t, locale } = useI18n();
  const [photos, setPhotos] = useState<Photo[] | null>(null); // null until loaded
  const [open, setOpen] = useState<Photo | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const request = useRef(0);
  const from = range?.from;
  const to = range?.to;

  const load = useCallback(async () => {
    const id = ++request.current;
    try {
      const list = await api.listPhotos({ kind, ...(from && to ? { from, to } : {}) });
      if (id !== request.current) return;
      setPhotos(list);
      setError(null);
    } catch (e) {
      if (id === request.current) setError(errorMessage(e));
    }
  }, [api, kind, from, to]);

  useEffect(() => {
    void load();
  }, [load, reloadKey]);

  async function removeNow(photo: Photo) {
    setDeleting(true);
    setError(null);
    try {
      await api.deletePhoto(photo.id);
      setOpen(null);
      await load();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setDeleting(false);
    }
  }

  const remove = (photo: Photo) =>
    Alert.alert(t.photos.confirmDelete, undefined, [
      { text: t.cancel, style: "cancel" },
      {
        text: t.delete,
        style: "destructive",
        onPress: () => void removeNow(photo),
      },
    ]);

  return (
    <View style={styles.strip}>
      <ErrorBanner message={error} />
      {!canAdd && photos?.length === 0 && <Text style={styles.none}>{t.photos.none}</Text>}
      {photos && photos.length > 0 && (
        <View style={styles.grid}>
          {photos.map((p, index) => (
            <View key={p.id} style={styles.item}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t.photos.open(one, formatDate(p.day, locale, "medium"))}
                onPress={() => setOpen(p)}
              >
                <PhotoImage photo={p} size="thumb" label={t.photos.label(title, formatDate(p.day, locale, "medium"))} />
              </Pressable>
              {action?.(p, index + 1)}
            </View>
          ))}
        </View>
      )}
      {canAdd && (
        <PhotoButtons
          kind={kind}
          onUploaded={load}
          onUnseen={onUnseen}
          takePhoto={takePhoto}
          onTakePhoto={onTakePhoto}
        />
      )}
      <Modal visible={open !== null} animationType="fade" onRequestClose={() => setOpen(null)}>
        <SafeAreaView style={styles.viewer}>
          {open && <PhotoImage photo={open} size="full" label={t.photos.label(title, formatDate(open.day, locale, "medium"))} />}
          {open && <Text style={styles.day}>{formatDate(open.day, locale, "medium")}</Text>}
          <ErrorBanner message={error} />
          <Button label={t.close} onPress={() => setOpen(null)} />
          {open && <Button variant="secondary" label={t.photos.delete} busy={deleting} onPress={() => remove(open)} />}
        </SafeAreaView>
      </Modal>
    </View>
  );
}

const useStyles = themed((colors) => StyleSheet.create({
  strip: { gap: space.md },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  item: { width: 96, gap: space.xs },
  thumb: { width: 96, height: 96, borderRadius: radius.sm },
  full: { width: "100%", flex: 1, borderRadius: radius.md },
  placeholder: { backgroundColor: colors.border },
  actions: { gap: space.sm },
  viewer: { flex: 1, padding: space.lg, gap: space.md, backgroundColor: colors.background },
  day: { fontSize: font.body, color: colors.text, textAlign: "center" },
  none: { fontSize: font.small, color: colors.muted },
  state: { margin: space.lg, fontSize: font.body, color: colors.text },
}));

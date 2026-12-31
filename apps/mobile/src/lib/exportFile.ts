/**
 * Writes a downloaded file (the data export, the planned week or workout) into the app's cache folder and opens the OS share sheet.
 *
 * Kept apart from screens so tests replace this adapter. On Android `Sharing.shareAsync` resolves
 * when the share sheet hands off the `FileProvider` URI, before the target app finishes reading
 * it, so a successful share leaves the single file in `Paths.cache` (`allowBackup: false`, never
 * backed up to the cloud). `cleanupStaleExports` sweeps it before the next export, on startup and
 * on logout; a failed write or share deletes the file immediately.
 */
import { File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";

const EXPORT_PREFIX = "buddy-coach-";
/** What the share sheet is told about a file, by the end of its name. */
const FILE_TYPES = {
  ".zip": { mimeType: "application/zip", UTI: "public.zip-archive" },
  ".ics": { mimeType: "text/calendar", UTI: "com.apple.ical.ics" },
  ".zwo": { mimeType: "application/xml", UTI: "public.xml" },
};
type ExportName = `${string}${keyof typeof FILE_TYPES}`;

function fileType(name: string) {
  return Object.entries(FILE_TYPES).find(([suffix]) => name.endsWith(suffix))?.[1];
}

function isExportFile(entry: unknown): entry is File {
  return entry instanceof File && entry.name.startsWith(EXPORT_PREFIX) && fileType(entry.name) !== undefined;
}

/** Deletes any leftover exported files from `Paths.cache`. Best-effort; never throws. */
export async function cleanupStaleExports(): Promise<void> {
  try {
    for (const entry of Paths.cache.list()) {
      if (!isExportFile(entry)) continue;
      try {
        entry.delete();
      } catch {
        // Ignore a single file that cannot be deleted; other stale exports are still swept.
      }
    }
  } catch {
    // Ignore listing failures on startup or logout.
  }
}

/** Reads a Blob as raw base64 using `FileReader.readAsDataURL` (React Native lacks
 * `readAsArrayBuffer`). */
function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const value = String(reader.result ?? "");
      const comma = value.indexOf(",");
      resolve(comma >= 0 ? value.slice(comma + 1) : value);
    };
    reader.onerror = () => reject(reader.error ?? new Error("read failed"));
    reader.readAsDataURL(blob);
  });
}

/** Saves `blob` as `filename` in `Paths.cache` and hands it to the system share sheet.
 * Returns `false` if sharing is not available on this device/build (without writing a file). */
export async function saveAndShareFile(blob: Blob, filename: ExportName): Promise<boolean> {
  if (!(await Sharing.isAvailableAsync())) return false;
  await cleanupStaleExports();
  const file = new File(Paths.cache, filename);
  try {
    file.create({ overwrite: true });
    const withBuffer = blob as Blob & { arrayBuffer?: () => Promise<ArrayBuffer> };
    if (typeof withBuffer.arrayBuffer === "function") {
      await file.write(new Uint8Array(await withBuffer.arrayBuffer()));
    } else {
      await file.write(await blobToBase64(blob), { encoding: "base64" });
    }
    await Sharing.shareAsync(file.uri, {
      ...fileType(filename),
      dialogTitle: filename,
    });
    return true;
  } catch (error) {
    try {
      if (file.exists) file.delete();
    } catch {
      // Best-effort cleanup after a failed write or share.
    }
    throw error;
  }
}

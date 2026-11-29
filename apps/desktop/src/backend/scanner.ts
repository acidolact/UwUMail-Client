// Reading the QR codes of a settings transfer with the camera (tauri-plugin-barcode-scanner, Android).
// What a code says is untrusted and may carry passwords: it goes to Rust as it is, never into a log.
import { nativeAndroid } from "./mobile";

/** How far scanning got (`transfer::Progress` in uwumail-core). */
export interface ScanProgress {
  received: number;
  total: number;
}

/**
 * How scanning ended: every code is there, stopped through the signal, no permission to use the
 * camera (`openCameraSettings` leads to where it can be given), or not the Android app.
 */
export type ScanOutcome = "complete" | "cancelled" | "denied" | "unavailable";

export interface TransferScan {
  /** Hands a scanned text to the engine; resolves to the progress, rejects a code it doesn't take. */
  addFrame: (frame: string) => Promise<ScanProgress>;
  /** Stops scanning and closes the camera. */
  signal: AbortSignal;
  onProgress?: (progress: ScanProgress) => void;
  /** A code `addFrame` didn't take; scanning goes on. */
  onRejected?: (error: unknown) => void;
}

/** Pause after a code that wasn't taken: it is usually still in view. */
export const RETRY_PAUSE_MS = 1000;
/** The plugin can start the camera just after it was told to stop, so it is told once more. */
export const SECOND_CANCEL_MS = 1500;

/** Counts the scans, so a late second cancel never stops a newer one. */
let scans = 0;

/**
 * Scans one QR code after the other until the engine has the whole transfer. The plugin reads one
 * code per call and skips nothing; codes seen twice are the engine's to ignore. The camera shows
 * behind the page, so whoever calls this makes the page see-through meanwhile and offers a way to
 * abort the signal. Rejects when the camera fails.
 */
export async function scanTransfer({ addFrame, signal, onProgress, onRejected }: TransferScan): Promise<ScanOutcome> {
  if (!nativeAndroid) return "unavailable";
  const scanner = await import("@tauri-apps/plugin-barcode-scanner");
  if (signal.aborted) return "cancelled";
  let permission = await scanner.checkPermissions();
  if (permission !== "granted") permission = await scanner.requestPermissions();
  if (signal.aborted) return "cancelled";
  if (permission !== "granted") return "denied";

  const session = ++scans;
  // The plugin never settles a scan it was told to cancel, so the signal ends the wait itself.
  let stop: () => void = () => undefined;
  const stopped = new Promise<null>((resolve) => {
    stop = () => resolve(null);
  });
  const onAbort = () => {
    const cancel = () => void scanner.cancel().catch(() => undefined);
    cancel();
    setTimeout(() => {
      if (session === scans) cancel();
    }, SECOND_CANCEL_MS);
    stop();
  };
  signal.addEventListener("abort", onAbort, { once: true });
  try {
    while (!signal.aborted) {
      const scanned = await Promise.race([
        scanner.scan({ windowed: true, cameraDirection: "back", formats: [scanner.Format.QRCode] }),
        stopped,
      ]);
      if (scanned === null || signal.aborted) break;
      let progress: ScanProgress;
      try {
        progress = await addFrame(scanned.content);
      } catch (error) {
        if (signal.aborted) break;
        onRejected?.(error);
        await Promise.race([new Promise((resolve) => setTimeout(resolve, RETRY_PAUSE_MS)), stopped]);
        continue;
      }
      if (signal.aborted) break;
      onProgress?.(progress);
      if (progress.received === progress.total) return "complete";
    }
    return "cancelled";
  } catch (error) {
    if (signal.aborted) return "cancelled";
    throw error;
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
}

/**
 * Asks for the camera before a photo is taken with Android's camera app (the file input in
 * PictureField): since the manifest declares CAMERA, Android wants the permission for that too, and
 * after a refusal the file chooser ends without a word. False only when it wasn't given; if the
 * plugin can't say, true, and the file chooser asks on its own.
 */
export async function allowCamera(): Promise<boolean> {
  if (!nativeAndroid) return true;
  try {
    const { checkPermissions, requestPermissions } = await import("@tauri-apps/plugin-barcode-scanner");
    if ((await checkPermissions()) === "granted") return true;
    return (await requestPermissions()) === "granted";
  } catch {
    return true;
  }
}

/** UwUMail's page in Android's settings, where the camera permission can be given later. */
export async function openCameraSettings(): Promise<void> {
  if (!nativeAndroid) return;
  const { openAppSettings } = await import("@tauri-apps/plugin-barcode-scanner");
  await openAppSettings();
}

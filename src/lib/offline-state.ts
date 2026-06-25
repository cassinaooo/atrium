// Per-snippet offline-download state — which passages the user has downloaded
// for offline listening, and at WHICH content version, so a later edit/refine
// (which bumps the version) is recognised as stale.
//
// Device-local (localStorage): a download is inherently per-browser-profile /
// per-PWA-install — the bytes live in this device's Cache Storage. Mirrors
// playback-progress.ts: all access is guarded so SSR and storage-blocked
// contexts degrade to "not downloaded" instead of throwing.

export interface DownloadRecord {
  /** The whole-snippet audioVersion at download time (content fingerprint). */
  audioVersion: string;
  /** True once the warm completed; false while a download is mid-flight. */
  completed: boolean;
}

const keyFor = (id: string) => `offline:download:${id}`;

function store(): Storage | null {
  try {
    if (typeof localStorage !== "undefined") return localStorage;
  } catch {
    /* sandboxed / blocked */
  }
  return null;
}

function isValid(v: unknown): v is DownloadRecord {
  if (!v || typeof v !== "object") return false;
  const r = v as Record<string, unknown>;
  return typeof r.audioVersion === "string" && typeof r.completed === "boolean";
}

export function loadDownload(id: string): DownloadRecord | null {
  const s = store();
  if (!s || !id) return null;
  try {
    const raw = s.getItem(keyFor(id));
    if (!raw) return null;
    const v: unknown = JSON.parse(raw);
    return isValid(v) ? { audioVersion: v.audioVersion, completed: v.completed } : null;
  } catch {
    return null;
  }
}

export function saveDownload(id: string, audioVersion: string, completed: boolean): void {
  const s = store();
  if (!s || !id) return;
  try {
    s.setItem(keyFor(id), JSON.stringify({ audioVersion, completed }));
  } catch {
    /* full / blocked — best-effort */
  }
}

export function clearDownload(id: string): void {
  const s = store();
  if (!s || !id) return;
  try {
    s.removeItem(keyFor(id));
  } catch {
    /* no-op */
  }
}

// "Available offline" = a COMPLETED download whose version still matches the
// passage's current content. A stale record (older version) reads as not
// downloaded, which is exactly what the bust-on-edit flow wants.
export function isDownloaded(id: string, currentAudioVersion: string): boolean {
  const rec = loadDownload(id);
  return !!rec && rec.completed && rec.audioVersion === currentAudioVersion;
}

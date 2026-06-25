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

export const OFFLINE_KEY_PREFIX = "offline:download:";
const keyFor = (id: string) => `${OFFLINE_KEY_PREFIX}${id}`;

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

// Every snippet id with a COMPLETED download record — the manifest the service
// worker gates its offline serving on (see offline-manifest.ts). Version-agnostic:
// a stale record's audio URLs just miss the cache and pass through, and the record
// is cleared on edit/refine anyway.
export function downloadedIds(): string[] {
  const s = store();
  if (!s) return [];
  const ids: string[] = [];
  try {
    for (let i = 0; i < s.length; i++) {
      const k = s.key(i);
      if (!k || !k.startsWith(OFFLINE_KEY_PREFIX)) continue;
      try {
        const v: unknown = JSON.parse(s.getItem(k) ?? "");
        if (isValid(v) && v.completed) ids.push(k.slice(OFFLINE_KEY_PREFIX.length));
      } catch {
        /* skip malformed */
      }
    }
  } catch {
    /* storage iteration blocked */
  }
  return ids;
}

// "Available offline" = a COMPLETED download whose version still matches the
// passage's current content. A stale record (older version) reads as not
// downloaded, which is exactly what the bust-on-edit flow wants.
export function isDownloaded(id: string, currentAudioVersion: string): boolean {
  const rec = loadDownload(id);
  return !!rec && rec.completed && rec.audioVersion === currentAudioVersion;
}

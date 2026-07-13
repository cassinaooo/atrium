"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { isAlignmentEnabled } from "@/lib/alignment-flag";
import { readerPropsFromSnippet, type ReaderSnippet } from "@/lib/reader-props";
import { runDownload } from "@/lib/offline-download";
import { openOfflineCache, clearSnippetFromCache } from "@/lib/offline-cache";
import { isDownloaded, saveDownload, clearDownload } from "@/lib/offline-state";
import { postManifestToSW } from "@/lib/offline-manifest";
import { trackEvent, captureError } from "@/lib/telemetry";
import { useVoice } from "@/context/VoiceProvider";

export type OfflineStatus = "idle" | "downloading" | "available" | "error";

export interface OfflineDownload {
  status: OfflineStatus;
  /** 0..1 while downloading; 1 when available. */
  progress: number;
  available: boolean;
  /** Start (or resume) warming the offline cache for this passage. */
  start: () => void;
  cancel: () => void;
  /** Remove the offline copy (bytes + record). Also used to bust on edit/refine. */
  remove: () => Promise<void>;
}

// Owns the offline-download state for ONE passage: reflects the persisted record,
// drives the warmer, and exposes start/cancel/remove. The heavy lifting is the
// pure runDownload orchestrator; this is just the React + real-I/O shell.
export function useOfflineDownload(snippet: ReaderSnippet): OfflineDownload {
  const id = snippet.id;
  const { voice } = useVoice();
  // The passage's current content fingerprint — a download is "available" only
  // while this still matches what was downloaded (an edit/refine bumps it).
  const audioVersion = readerPropsFromSnippet(snippet).audioVersion;

  const [status, setStatus] = useState<OfflineStatus>("idle");
  const [progress, setProgress] = useState(0);
  const abortRef = useRef<AbortController | null>(null);
  // Live mirror of status so `start` can guard against a double-fire (StrictMode /
  // a rapid double-tap) WITHOUT putting side effects in a setState updater.
  const statusRef = useRef(status);
  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  // Reflect the persisted record on mount and whenever the content version moves.
  // (Nested fn to dodge react-hooks/set-state-in-effect — same pattern as the
  // InboxNotificationGate / continue-playback localStorage reads.)
  useEffect(() => {
    const sync = () => {
      const done = isDownloaded(id, audioVersion);
      setStatus(done ? "available" : "idle");
      setProgress(done ? 1 : 0);
    };
    sync();
  }, [id, audioVersion]);

  // Abort an in-flight download on unmount.
  useEffect(() => () => abortRef.current?.abort(), []);

  const start = useCallback(() => {
    if (statusRef.current === "downloading" || statusRef.current === "available") return;
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    statusRef.current = "downloading";
    setStatus("downloading");
    setProgress(0);
    saveDownload(id, audioVersion, false); // in-flight marker → resumable
    trackEvent("offline.download.start", { id });

    void (async () => {
        const cache = await openOfflineCache();
        if (!cache) {
          setStatus("error");
          return;
        }
        try {
          const res = await runDownload(snippet, {
            alignmentEnabled: isAlignmentEnabled(),
            voice,
            fetch: (url, init) => fetch(url, init),
            cacheHas: async (url) => (await cache.match(url)) !== undefined,
            cachePut: (url, r) => cache.put(url, r),
            onProgress: (d, t) => setProgress(t > 0 ? d / t : 0),
            signal: ctrl.signal,
          });
          if (res.aborted) {
            setStatus("idle");
            return;
          }
          if (res.ok) {
            saveDownload(id, audioVersion, true);
            postManifestToSW(); // let the SW serve this snippet offline now
            setProgress(1);
            setStatus("available");
            trackEvent("offline.download.done", { id, align: res.alignComplete });
          } else {
            setStatus("error");
            trackEvent("offline.download.error", { id });
          }
        } catch (err) {
          captureError(err, { context: "offline.download", id });
          setStatus("error");
        }
    })();
  }, [snippet, id, audioVersion, voice]);

  const cancel = useCallback(() => {
    abortRef.current?.abort();
    clearDownload(id);
    setStatus("idle");
    setProgress(0);
  }, [id]);

  const remove = useCallback(async () => {
    abortRef.current?.abort();
    clearDownload(id);
    await clearSnippetFromCache(id);
    postManifestToSW(); // stop the SW serving this snippet
    setStatus("idle");
    setProgress(0);
    trackEvent("offline.download.removed", { id });
  }, [id]);

  return { status, progress, available: status === "available", start, cancel, remove };
}

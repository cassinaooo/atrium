"use client";

import { useEffect } from "react";
import { startManifestSync } from "@/lib/offline-manifest";

// Mounts the page→service-worker offline manifest sync (which snippets are
// downloaded) for the app's lifetime. Renders nothing; no-op without a SW.
export default function OfflineManifestSync() {
  useEffect(() => startManifestSync(), []);
  return null;
}

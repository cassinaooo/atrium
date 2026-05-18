"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { Item } from "@/lib/db";
import { offlineDb } from "@/lib/offline-db";

interface Props {
  item: Item;
}

export default function FileReader({ item }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      try {
        let blob: Blob | null = null;
        const mimeType =
          item.type === "pdf" ? "application/pdf" : "application/epub+zip";

        // 1. Try IndexedDB blob first (offline)
        const local = await offlineDb.items.get(item.id);
        if (local?.file_blob) {
          blob = new Blob([local.file_blob], { type: mimeType });
        } else if (item.file_path) {
          // 2. Request signed URL from our own API (server verifies ownership)
          const res = await fetch(`/api/items/${item.id}/file-url`);
          if (!res.ok) throw new Error("Could not get file URL");
          const { url } = await res.json();

          const fileRes = await fetch(url);
          const buffer = await fileRes.arrayBuffer();

          // Store for offline access
          await offlineDb.items.update(item.id, { file_blob: buffer });

          blob = new Blob([buffer], { type: mimeType });
        }

        if (cancelled || !blob || !containerRef.current) return;

        const objectUrl = URL.createObjectURL(blob);

        if (item.type === "pdf") {
          await loadPdf(objectUrl, containerRef.current);
        } else {
          await loadEpub(objectUrl, containerRef.current, () => cancelled);
        }
      } catch (e) {
        if (!cancelled) setError((e as Error).message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    load();
    return () => {
      cancelled = true;
    };
  }, [item]);

  return (
    <div className="flex flex-col h-screen bg-gray-950">
      <header className="flex items-center gap-3 px-4 py-3 bg-gray-900 border-b border-gray-800">
        <Link href="/" className="text-gray-400 hover:text-white text-lg">
          ←
        </Link>
        <h1 className="flex-1 font-medium text-white truncate">{item.title}</h1>
        <span className="text-xs text-gray-500 uppercase">{item.type}</span>
      </header>

      <div className="flex-1 relative overflow-hidden">
        {loading && (
          <div className="absolute inset-0 flex items-center justify-center text-gray-400">
            Loading…
          </div>
        )}
        {error && (
          <div className="absolute inset-0 flex items-center justify-center text-red-400">
            {error}
          </div>
        )}
        <div ref={containerRef} className="w-full h-full" />
      </div>
    </div>
  );
}

async function loadPdf(url: string, container: HTMLElement) {
  const pdfjsLib = await import("pdfjs-dist");
  pdfjsLib.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";

  const pdf = await pdfjsLib.getDocument(url).promise;
  container.innerHTML = "";
  container.style.overflowY = "auto";
  container.style.background = "#374151";
  container.style.padding = "16px";

  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
    const page = await pdf.getPage(pageNum);
    const viewport = page.getViewport({ scale: window.devicePixelRatio || 1 });
    const canvas = document.createElement("canvas");
    canvas.style.display = "block";
    canvas.style.margin = "0 auto 16px";
    canvas.style.maxWidth = "100%";
    canvas.style.borderRadius = "4px";

    const scale = Math.min(1, (container.clientWidth - 32) / viewport.width);
    const scaledViewport = page.getViewport({ scale });

    canvas.width = scaledViewport.width;
    canvas.height = scaledViewport.height;

    await page.render({
      canvasContext: canvas.getContext("2d")!,
      viewport: scaledViewport,
      canvas,
    }).promise;

    container.appendChild(canvas);
  }
}

async function loadEpub(
  url: string,
  container: HTMLElement,
  isCancelled: () => boolean
) {
  const ePub = (await import("epubjs")).default;
  const book = ePub(url);
  container.innerHTML = "";
  container.style.overflow = "hidden";

  const rendition = book.renderTo(container, {
    width: "100%",
    height: "100%",
    allowScriptedContent: false,
  });

  await rendition.display();

  // Keyboard navigation — listener is attached inside the effect and cleaned up via isCancelled
  function handler(e: KeyboardEvent) {
    if (isCancelled()) {
      document.removeEventListener("keydown", handler);
      return;
    }
    if (e.key === "ArrowRight" || e.key === "ArrowDown") rendition.next();
    if (e.key === "ArrowLeft" || e.key === "ArrowUp") rendition.prev();
  }

  document.addEventListener("keydown", handler);
}

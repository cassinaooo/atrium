"use client";

import React, { createContext, useContext, useState, useCallback, useEffect } from "react";
import type { LibraryItem } from "@/proto/mock/types";
import { ShareSheet } from "./ShareSheet";
import { ConfirmDialog } from "./ConfirmDialog";
import { MiniPlayer } from "./MiniPlayer";

interface ConfirmOpts {
  title: string;
  body: string;
  confirmLabel: string;
  danger?: boolean;
}

interface UIValue {
  openShare: (item: LibraryItem) => void;
  confirm: (opts: ConfirmOpts) => Promise<boolean>;
}

const UIContext = createContext<UIValue | null>(null);

export function UIProvider({ children }: { children: React.ReactNode }) {
  const [shareItem, setShareItem] = useState<LibraryItem | null>(null);
  const [confirmState, setConfirmState] = useState<
    (ConfirmOpts & { resolve: (v: boolean) => void }) | null
  >(null);

  // hydration marker so screenshot tooling can wait for interactivity
  useEffect(() => {
    document.documentElement.dataset.hydrated = "1";
  }, []);

  const openShare = useCallback((item: LibraryItem) => setShareItem(item), []);

  const confirm = useCallback(
    (opts: ConfirmOpts) =>
      new Promise<boolean>((resolve) => setConfirmState({ ...opts, resolve })),
    [],
  );

  return (
    <UIContext.Provider value={{ openShare, confirm }}>
      {children}
      <MiniPlayer />
      {shareItem && <ShareSheet item={shareItem} onClose={() => setShareItem(null)} />}
      {confirmState && (
        <ConfirmDialog
          {...confirmState}
          onResolve={(v) => {
            confirmState.resolve(v);
            setConfirmState(null);
          }}
        />
      )}
    </UIContext.Provider>
  );
}

export function useUI() {
  const ctx = useContext(UIContext);
  if (!ctx) throw new Error("useUI must be used within UIProvider");
  return ctx;
}

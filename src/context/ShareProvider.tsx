"use client";

import React, { createContext, useContext, useState, useCallback } from "react";
import ShareSheet from "@/components/ShareSheet";
import type { ShareItemType } from "@/lib/share-payload";

export interface ShareTarget {
  type: ShareItemType;
  id: string;
  title: string;
}

interface ShareContextValue {
  openShare: (target: ShareTarget) => void;
}

const ShareContext = createContext<ShareContextValue | null>(null);

// Owns the share action sheet. Lives in the root layout so any card on any tab
// can open it via useShare().openShare(...) (from the card's 3-dots menu).
export function ShareProvider({ children }: { children: React.ReactNode }) {
  const [target, setTarget] = useState<ShareTarget | null>(null);
  const openShare = useCallback((t: ShareTarget) => setTarget(t), []);

  return (
    <ShareContext.Provider value={{ openShare }}>
      {children}
      {target && <ShareSheet target={target} onClose={() => setTarget(null)} />}
    </ShareContext.Provider>
  );
}

export function useShare() {
  const ctx = useContext(ShareContext);
  if (!ctx) throw new Error("useShare must be used within ShareProvider");
  return ctx;
}

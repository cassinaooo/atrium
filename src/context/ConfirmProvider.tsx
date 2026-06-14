"use client";

import React, { createContext, useCallback, useContext, useRef, useState } from "react";
import ConfirmDialog from "@/components/ConfirmDialog";

export interface ConfirmOptions {
  title: string;
  message?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  // Destructive actions render the confirm button in red (default true — every
  // caller today is a delete/reject).
  danger?: boolean;
}

interface ConfirmContextValue {
  // Resolves true if the user confirms, false if they cancel/dismiss.
  confirm: (opts: ConfirmOptions) => Promise<boolean>;
}

const ConfirmContext = createContext<ConfirmContextValue | null>(null);

// Owns a single, app-wide confirmation modal. Lives in the root layout so any
// handler on any tab can gate an irreversible action behind it:
//
//   const confirm = useConfirm();
//   if (!(await confirm({ title: "Delete link?" }))) return;
//
// Centralizing it here keeps one accessible, consistent dialog and one place to
// evolve the confirm UX, instead of a bespoke prompt at each delete site.
export function ConfirmProvider({ children }: { children: React.ReactNode }) {
  const [opts, setOpts] = useState<ConfirmOptions | null>(null);
  // The pending promise's resolver, settled by the dialog buttons.
  const resolver = useRef<((ok: boolean) => void) | null>(null);

  const settle = useCallback((ok: boolean) => {
    resolver.current?.(ok);
    resolver.current = null;
    setOpts(null);
  }, []);

  const confirm = useCallback((next: ConfirmOptions) => {
    // If a prompt is somehow already open, treat it as cancelled before opening
    // the new one — never strand a dangling promise.
    resolver.current?.(false);
    setOpts(next);
    return new Promise<boolean>((resolve) => {
      resolver.current = resolve;
    });
  }, []);

  return (
    <ConfirmContext.Provider value={{ confirm }}>
      {children}
      {opts && (
        <ConfirmDialog
          {...opts}
          onConfirm={() => settle(true)}
          onCancel={() => settle(false)}
        />
      )}
    </ConfirmContext.Provider>
  );
}

export function useConfirm() {
  const ctx = useContext(ConfirmContext);
  if (!ctx) throw new Error("useConfirm must be used within ConfirmProvider");
  return ctx.confirm;
}

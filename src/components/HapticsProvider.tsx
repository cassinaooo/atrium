"use client";

import { useEffect } from "react";
import { installGlobalTapHaptics } from "@/lib/haptics";

// Mounts the ONE global "hard on every state-changing tap" listener (fires on
// `click`, i.e. once the tap lands — see src/lib/haptics.ts). Renders nothing; a
// no-op on iOS / anywhere without navigator.vibrate.
export default function HapticsProvider(): null {
  useEffect(() => installGlobalTapHaptics(), []);
  return null;
}

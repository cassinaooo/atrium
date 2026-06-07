"use client";

import { useRouter } from "next/navigation";

// Top-bar back affordance for detail screens (the snippet view), replacing the
// "Reader" title there — a real, large tap target reads better to iOS
// VoiceOver/back-gesture users than a non-interactive title. Goes back in
// history when there is any, else falls to a sensible parent route.
export default function BackButton({ fallbackHref = "/snippets" }: { fallbackHref?: string }) {
  const router = useRouter();
  return (
    <button
      type="button"
      data-testid="back-button"
      aria-label="Go back"
      onClick={() => {
        if (typeof window !== "undefined" && window.history.length > 1) router.back();
        else router.push(fallbackHref);
      }}
      className="-ml-2 flex h-9 w-9 items-center justify-center rounded-full text-xl text-gray-700 hover:bg-gray-100"
    >
      ‹
    </button>
  );
}

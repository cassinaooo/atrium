"use client";

// Ties PostHog product events to the signed-in user via their internal, NON-PII
// user id (the same UUID the DB keys on), surfaced from the server root layout. No
// email or name is ever sent as a person property. Renders nothing.
//
// Safe by construction: no-op without PostHog configured (the seam swallows it), and
// identifyUser remembers the id so an identify that races the lazy SDK load is applied
// the moment PostHog finishes initialising. On sign-out (userId → null) it resets so a
// shared browser doesn't merge two people's analytics.
import { useEffect } from "react";
import { identifyUser, resetUser } from "@/lib/telemetry";

export default function PostHogIdentifier({ userId }: { userId: string | null }): null {
  useEffect(() => {
    if (userId) identifyUser(userId);
    else resetUser();
  }, [userId]);
  return null;
}

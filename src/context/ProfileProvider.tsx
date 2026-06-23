"use client";

import React, { createContext, useContext, useEffect, useState } from "react";
import { apiFetch } from "@/lib/api-fetch";

// The signed-in user's display identity, fetched ONCE on the client so the reading
// view's masthead (ReaderHeader → UserMenu) can show the avatar/name without a
// server component. The tab screens still get theirs server-side via AppHeader; this
// is the client mirror for the detail/overlay chrome. A no-op (null) until it loads,
// and on an unauthenticated page (login) the 401 just leaves it null — harmless.
interface ProfileValue {
  name: string;
  avatarUrl: string | null;
}

const ProfileContext = createContext<ProfileValue>({ name: "You", avatarUrl: null });

export function ProfileProvider({ children }: { children: React.ReactNode }) {
  const [profile, setProfile] = useState<ProfileValue>({ name: "You", avatarUrl: null });

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const res = await apiFetch("/api/profile");
        if (!res.ok) return;
        const { profile: p } = await res.json();
        if (cancelled || !p) return;
        setProfile({ name: p.name || p.email || "You", avatarUrl: p.avatar_url || null });
      } catch {
        /* leave the default; the avatar simply falls back to an initial */
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, []);

  return <ProfileContext.Provider value={profile}>{children}</ProfileContext.Provider>;
}

export function useProfile() {
  return useContext(ProfileContext);
}

"use server";

import { signOut } from "@/auth";

// Server action for the "Sign off" button in Settings (`<form action={…}>`).
// When a separate landing page is wired (LANDING_ORIGIN), sign-out lands on the
// apex ("/"); in standalone self-hosted deployments it goes straight to /app/login.
export async function signOutAction() {
  await signOut({ redirectTo: process.env.LANDING_ORIGIN ? "/" : "/app/login" });
}

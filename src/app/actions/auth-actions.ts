"use server";

import { signOut } from "@/auth";

// Server action for the "Sign off" button in Settings (`<form action={…}>`).
// Sign-out lands on the LANDING page (origin "/", outside the /app basePath) —
// the owner's call: log out of the app, back to the front door.
export async function signOutAction() {
  await signOut({ redirectTo: "/" });
}

"use server";

import { signOut } from "@/auth";

// Server action for the avatar menu's "Sign off" — split out of AppHeader (a server
// component that could declare it inline) so the CLIENT ReaderHeader (the reading
// view's masthead) can pass the same action to UserMenu's <form action={…}>.
// Sign-out lands on the LANDING page (origin "/", outside the /app basePath) —
// the owner's call: log out of the app, back to the front door.
export async function signOutAction() {
  await signOut({ redirectTo: "/" });
}

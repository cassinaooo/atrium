"use server";

import { signOut } from "@/auth";

// Server action for the avatar menu's "Sign off" — split out of AppHeader (a server
// component that could declare it inline) so the CLIENT ReaderHeader (the reading
// view's masthead) can pass the same action to UserMenu's <form action={…}>.
export async function signOutAction() {
  await signOut({ redirectTo: "/login" });
}

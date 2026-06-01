// Display helpers for a user's chosen name. Pure + isomorphic.

// First whitespace-delimited token of a name — used for the "Shared by …"
// attribution (per product: if the name has spaces, show only the first part).
export function firstName(name: string | null | undefined): string {
  const first = (name ?? "").trim().split(/\s+/)[0];
  return first || "Someone";
}

// Single uppercase letter for the initials avatar.
export function avatarInitial(name: string | null | undefined): string {
  const ch = (name ?? "").trim()[0];
  return ch ? ch.toUpperCase() : "?";
}

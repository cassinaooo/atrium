// Compact date for the lower-right of cards. Same-year dates omit the year
// ("May 30"); older dates include it ("May 30, 2024"). Empty string for an
// unparseable input so the UI just renders nothing.
export function formatCardDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
  });
}

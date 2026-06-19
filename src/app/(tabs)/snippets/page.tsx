import { redirect } from "next/navigation";

// The standalone Snippets tab is gone — snippets now live in the merged
// "Collection" home alongside links. Keep this route as a permanent redirect so
// old deep links / the PWA share-target landing on /snippets still work.
export default function SnippetsPage() {
  redirect("/");
}

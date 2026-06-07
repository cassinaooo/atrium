import { SnippetsProvider } from "@/context/SnippetsContext";
import SnippetList from "@/components/SnippetList";

// Snippets list. Shell provided by `(tabs)/layout.tsx`. (Detail/editor screens
// live under `app/snippets/[id]` and `app/snippets/new`, outside this group, so
// they render their own back-header without the tab bar.)
export default function SnippetsPage() {
  return (
    <SnippetsProvider initialView="active">
      <SnippetList />
    </SnippetsProvider>
  );
}

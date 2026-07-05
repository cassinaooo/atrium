import Link from "next/link";
import { ItemsProvider } from "@/context/ItemsContext";
import { SnippetsProvider } from "@/context/SnippetsContext";
import AddItemBar from "@/components/AddItemBar";
import CollectionList from "@/components/CollectionList";
import BootPrompts from "@/components/BootPrompts";
import { Pencil } from "@/components/atrium-icons";

// The merged "Collection" home — links (Articles) and snippets (Passages) in ONE
// list. The shell (masthead, bottom nav, auth guard) comes from `(tabs)/layout`;
// this page owns the add-link bar, the merged list, and the compose FAB (which
// writes a new passage via the existing snippet-create flow).
export default function Home() {
  return (
    <ItemsProvider initialView="active">
      <SnippetsProvider initialView="active">
        <h1 className="sr-only">Collection</h1>
        <AddItemBar />
        <CollectionList />

        <Link href="/snippets/new" aria-label="Write a passage" className="fab" data-testid="new-snippet-fab">
          <Pencil />
        </Link>

        {/* Boot-time prompts (install + notification explainer), sequenced so at
            most one shows per launch and they never collide. */}
        <BootPrompts />
      </SnippetsProvider>
    </ItemsProvider>
  );
}

import { ItemsProvider } from "@/context/ItemsContext";
import { SnippetsProvider } from "@/context/SnippetsContext";
import { ListsProvider } from "@/context/ListsContext";
import ArchiveView from "@/components/ArchiveView";

// Archive (links + snippets + lists, combined). Shell provided by `(tabs)/layout.tsx`.
export default function ArchivePage() {
  return (
    <ItemsProvider initialView="archived">
      <SnippetsProvider initialView="archived">
        <ListsProvider initialView="archived">
          <h1 className="sr-only">Archive</h1>
          <ArchiveView />
        </ListsProvider>
      </SnippetsProvider>
    </ItemsProvider>
  );
}

import { ItemsProvider } from "@/context/ItemsContext";
import { SnippetsProvider } from "@/context/SnippetsContext";
import ArchiveView from "@/components/ArchiveView";

// Archive (links + snippets, combined). Shell provided by `(tabs)/layout.tsx`.
export default function ArchivePage() {
  return (
    <ItemsProvider initialView="archived">
      <SnippetsProvider initialView="archived">
        <div className="flex-1 max-w-2xl w-full mx-auto">
          <ArchiveView />
        </div>
      </SnippetsProvider>
    </ItemsProvider>
  );
}

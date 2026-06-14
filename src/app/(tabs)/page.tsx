import { ItemsProvider } from "@/context/ItemsContext";
import AddItemBar from "@/components/AddItemBar";
import ItemList from "@/components/ItemList";
import NotificationExplainerGate from "@/components/NotificationExplainerGate";

// Links (reading list). The shell — top bar, tabs, auth guard — is provided by
// the shared `(tabs)/layout.tsx`; this page only owns its content + provider.
export default function Home() {
  return (
    <ItemsProvider initialView="active">
      <AddItemBar />
      <div className="flex-1 max-w-2xl w-full mx-auto">
        <ItemList />
      </div>
      {/* First, once-per-client pre-permission explainer for notifications. */}
      <NotificationExplainerGate surface="home" />
    </ItemsProvider>
  );
}

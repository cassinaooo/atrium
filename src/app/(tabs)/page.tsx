import { auth } from "@/auth";
import { getItems } from "@/lib/db";
import { ItemsProvider } from "@/context/ItemsContext";
import AddItemBar from "@/components/AddItemBar";
import ItemList from "@/components/ItemList";

// Links (reading list). The shell — top bar, tabs, auth guard — is provided by
// the shared `(tabs)/layout.tsx`; this page only owns its content + provider.
//
// Server component: fetch the active links HERE and hand them to the provider as
// initial data, so the list is in the SSR'd HTML instead of a skeleton the client
// hydrates and then re-fetches via /api/items. Kills the first-paint round trip —
// content shows immediately. (The layout already gated auth; reading the session
// again is request-cached.)
export default async function Home() {
  const session = await auth();
  const initialItems = session?.user?.id ? await getItems(session.user.id) : [];

  return (
    <ItemsProvider initialView="active" initialItems={initialItems}>
      <AddItemBar />
      <div className="flex-1 max-w-2xl w-full mx-auto">
        <ItemList />
      </div>
    </ItemsProvider>
  );
}

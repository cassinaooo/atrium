import { auth } from "@/auth";
import { redirect } from "next/navigation";
import { ItemsProvider } from "@/context/ItemsContext";
import { SnippetsProvider } from "@/context/SnippetsContext";
import AppHeader from "@/components/AppHeader";
import MainNav from "@/components/MainNav";
import ArchiveView from "@/components/ArchiveView";

export default async function ArchivePage() {
  const session = await auth();
  if (!session?.user) redirect("/login");

  return (
    <ItemsProvider initialView="archived">
      <SnippetsProvider initialView="archived">
        <div className="min-h-screen bg-gray-50 flex flex-col overflow-x-hidden">
          <AppHeader />
          <MainNav />
          <div className="flex-1 max-w-2xl w-full mx-auto">
            <ArchiveView />
          </div>
        </div>
      </SnippetsProvider>
    </ItemsProvider>
  );
}

import { auth } from "@/auth";
import { redirect } from "next/navigation";
import { SnippetsProvider } from "@/context/SnippetsContext";
import AppHeader from "@/components/AppHeader";
import MainNav from "@/components/MainNav";
import SnippetList from "@/components/SnippetList";

export default async function SnippetsPage() {
  const session = await auth();
  if (!session?.user) redirect("/login");

  return (
    <SnippetsProvider initialView="active">
      <div className="min-h-screen bg-gray-50 flex flex-col overflow-x-hidden">
        <AppHeader />
        <MainNav />
        <SnippetList />
      </div>
    </SnippetsProvider>
  );
}

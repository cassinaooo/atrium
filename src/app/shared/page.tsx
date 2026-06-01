import { auth } from "@/auth";
import { redirect } from "next/navigation";
import { SharedProvider } from "@/context/SharedContext";
import AppHeader from "@/components/AppHeader";
import MainNav from "@/components/MainNav";
import SharedList from "@/components/SharedList";

export default async function SharedPage() {
  const session = await auth();
  if (!session?.user) redirect("/login");

  return (
    <SharedProvider>
      <div className="min-h-screen bg-gray-50 flex flex-col overflow-x-hidden">
        <AppHeader />
        <MainNav />
        <div className="flex-1 max-w-2xl w-full mx-auto">
          <SharedList />
        </div>
      </div>
    </SharedProvider>
  );
}

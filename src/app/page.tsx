import { auth } from "@/auth";
import { redirect } from "next/navigation";
import { ItemsProvider } from "@/context/ItemsContext";
import AppHeader from "@/components/AppHeader";
import MainNav from "@/components/MainNav";
import AddItemBar from "@/components/AddItemBar";
import ItemList from "@/components/ItemList";

export default async function Home() {
  const session = await auth();
  if (!session?.user) redirect("/login");

  return (
    <ItemsProvider initialView="active">
      <div className="min-h-screen bg-gray-50 flex flex-col overflow-x-hidden">
        <AppHeader />
        <MainNav />
        <AddItemBar />
        <div className="flex-1 max-w-2xl w-full mx-auto">
          <ItemList />
        </div>
      </div>
    </ItemsProvider>
  );
}

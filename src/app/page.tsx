import { auth } from "@/auth";
import { redirect } from "next/navigation";
import { signOut } from "@/auth";
import { ItemsProvider } from "@/context/ItemsContext";
import AddItemBar from "@/components/AddItemBar";
import ItemList from "@/components/ItemList";

export default async function Home() {
  const session = await auth();
  if (!session?.user) redirect("/login");

  return (
    <ItemsProvider>
      <div className="min-h-screen bg-gray-50 flex flex-col overflow-x-hidden">
        {/* Top nav */}
        <nav className="bg-white border-b border-gray-200 px-4 py-3 flex items-center justify-between">
          <h1 className="font-bold text-gray-900 text-lg">Reader</h1>
          <div className="flex items-center gap-3">
            {session.user.image && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={session.user.image}
                alt={session.user.name ?? ""}
                className="w-7 h-7 rounded-full"
              />
            )}
            <form
              action={async () => {
                "use server";
                await signOut({ redirectTo: "/login" });
              }}
            >
              <button
                type="submit"
                className="text-sm text-gray-500 hover:text-gray-800"
              >
                Sign out
              </button>
            </form>
          </div>
        </nav>

        {/* URL + file input */}
        <AddItemBar />

        {/* Reading stack */}
        <div className="flex-1 max-w-2xl w-full mx-auto">
          <ItemList />
        </div>
      </div>
    </ItemsProvider>
  );
}

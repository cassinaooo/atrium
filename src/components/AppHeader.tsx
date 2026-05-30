import { signOut } from "@/auth";

// Shared top bar (app title + sign out) used across the main tab routes.
export default function AppHeader() {
  return (
    <nav className="bg-white border-b border-gray-200 px-4 py-3 flex items-center justify-between">
      <h1 className="font-bold text-gray-900 text-lg">Reader</h1>
      <div className="flex items-center gap-3">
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
  );
}

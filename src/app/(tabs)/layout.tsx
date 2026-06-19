import { auth } from "@/auth";
import { redirect } from "next/navigation";
import AppHeader from "@/components/AppHeader";
import MainNav from "@/components/MainNav";

// Shared shell for the four bottom tabs (Collection / Inbox / Archive /
// Settings). Living in the layout — NOT each page — means the App Router keeps it
// mounted across tab navigation, so the top bar (and the user avatar inside it)
// renders once and stays stable instead of remounting/re-fetching on every tab
// switch. The per-tab page only swaps the content inside `.content`.
//
// Detail screens (`/snippets/[id]`, `/snippets/new`, …) live OUTSIDE this group
// so they render their own `<AppHeader back />` with no bottom nav.
export default async function TabsLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await auth();
  if (!session?.user) redirect("/login");

  return (
    <div className="screen">
      <AppHeader />
      <main className="content">{children}</main>
      <MainNav />
    </div>
  );
}

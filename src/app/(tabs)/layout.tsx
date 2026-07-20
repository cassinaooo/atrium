import { auth } from "@/auth";
import { redirect } from "next/navigation";
import AppHeader from "@/components/AppHeader";
import MainNav from "@/components/MainNav";
import PromoNotice from "@/components/PromoNotice";

// These tabs render authenticated, per-user data — they must NEVER be statically
// prerendered at build. Normally `auth()` reads cookies (a dynamic API), which
// keeps the segment dynamic. But under DISABLE_AUTH (preview builds) the stub
// swallows the out-of-request `cookies()` throw, so Next sees no dynamic signal
// and tries to SSG these pages at build — executing DB calls (src/lib/pg.ts)
// before DATABASE_URL exists. Forcing dynamic makes that environment-independent
// (a no-op in prod, where real auth already forces it). See AGENTS.md "Database access".
export const dynamic = "force-dynamic";

// Shared shell for the four bottom tabs (Collection / Inbox / Archive /
// Settings). Living in the layout — NOT each page — means the App Router keeps it
// mounted across tab navigation, so the top bar (and the user avatar inside it)
// renders once and stays stable instead of remounting/re-fetching on every tab
// switch. The per-tab page only swaps the content inside `.content`.
//
// Detail screens (`/passages/[id]`, `/passages/new`, …) live OUTSIDE this group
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
      <a href="#main-content" className="skip-link">
        Skip to content
      </a>
      <AppHeader />
      <main id="main-content" className="content">
        {children}
      </main>
      <MainNav />
      <PromoNotice />
    </div>
  );
}

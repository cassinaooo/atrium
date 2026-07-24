import { auth } from "@/auth";
import { redirect, notFound } from "next/navigation";
import { getList } from "@/lib/lists-db";
import ListScreen from "@/components/ListScreen";

// The list detail screen (pushed route, like /passages/[id]): server does only
// auth + the list read (404s an unknown/foreign id without leaking existence);
// the children load client-side in ListScreen via GET /api/lists/[id], which is
// also what keeps remove/reorder/rename state local to the screen.
export default async function ListPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await auth();
  if (!session?.user) redirect("/login");

  const { id } = await params;
  const list = await getList(session.user.id, id);
  if (!list) notFound();

  return <ListScreen initialList={list} />;
}

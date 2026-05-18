import { auth } from "@/auth";
import { redirect } from "next/navigation";
import { getItems } from "@/lib/db";
import ArticleReader from "./ArticleReader";
import FileReader from "./FileReader";

export default async function ReadPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");

  const { id } = await params;
  const items = await getItems(session.user.id);
  const item = items.find((i) => i.id === id);

  if (!item) redirect("/");

  if (item.type === "link") {
    return <ArticleReader item={item} />;
  }

  return <FileReader item={item} />;
}

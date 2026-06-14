import { ListPageSkeleton } from "@/components/skeletons";

// Snippets tab has no top bar, so its fallback is the bare list — overriding the
// Links-specific (tabs)/loading.tsx (which reserves AddItemBar's height).
export default function Loading() {
  return <ListPageSkeleton />;
}

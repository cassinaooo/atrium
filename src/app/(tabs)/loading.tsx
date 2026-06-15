import { ListPageSkeleton } from "@/components/skeletons";

// Content fallback for the Collection (the (tabs) index) during the RSC fetch.
// The shell (masthead + bottom nav) is rendered by the persistent
// `(tabs)/layout.tsx`, so this only fills the content area. Mirrors AddItemBar's
// geometry (field + button row) + the section label so the real content doesn't
// shove the list down when it mounts.
export default function Loading() {
  return (
    <>
      <div style={{ display: "flex", gap: 8 }}>
        <div className="skeleton" style={{ height: 44, flex: 1, borderRadius: 2 }} />
        <div className="skeleton" style={{ height: 44, width: 56, borderRadius: 2 }} />
      </div>
      <div className="rule-flourish" style={{ marginTop: 14 }}>
        Collection
      </div>
      <ListPageSkeleton />
    </>
  );
}

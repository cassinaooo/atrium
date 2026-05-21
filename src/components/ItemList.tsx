"use client";

import { useItems } from "@/context/ItemsContext";
import ItemCard from "./ItemCard";

export default function ItemList() {
  const { items, loading } = useItems();

  if (loading) {
    return (
      <div className="flex flex-col gap-3 p-4">
        {[...Array(4)].map((_, i) => (
          <div key={i} className="h-20 rounded-xl bg-gray-100 animate-pulse" />
        ))}
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-24 text-gray-400">
        <p className="text-4xl mb-4">📚</p>
        <p className="text-lg font-medium">Nothing saved yet</p>
        <p className="text-sm mt-1">Paste a URL above or upload a PDF/EPUB</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3 p-4">
      {items.map((item) => (
        <ItemCard key={item.id} item={item} />
      ))}
    </div>
  );
}

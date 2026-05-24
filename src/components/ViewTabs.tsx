"use client";

import { useItems } from "@/context/ItemsContext";

export default function ViewTabs() {
  const { view, setView } = useItems();

  return (
    <div className="bg-white border-b border-gray-200 px-4">
      <div className="flex max-w-2xl mx-auto">
        <button
          data-testid="tab-active"
          onClick={() => setView("active")}
          className={`py-2.5 px-4 text-sm font-medium border-b-2 transition-colors ${
            view === "active"
              ? "border-blue-500 text-blue-600"
              : "border-transparent text-gray-500 hover:text-gray-700"
          }`}
        >
          Reading List
        </button>
        <button
          data-testid="tab-archive"
          onClick={() => setView("archived")}
          className={`py-2.5 px-4 text-sm font-medium border-b-2 transition-colors ${
            view === "archived"
              ? "border-blue-500 text-blue-600"
              : "border-transparent text-gray-500 hover:text-gray-700"
          }`}
        >
          Archive
        </button>
      </div>
    </div>
  );
}

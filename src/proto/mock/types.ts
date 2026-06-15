// Shared, design-agnostic mock data model for the UI-exploration prototypes.
// Mirrors the real app's shapes (see src/lib/db.ts + src/lib/snippets-db.ts) closely
// enough that the new UI can later bind to the real backend with minimal change.

export type ItemType = "link" | "text"; // "text" == the artifact formerly called a "snippet"
export type ArchivalStatus = "active" | "archived" | "deleted";
export type ShareStatus = "pending" | "received";

export interface LibraryItem {
  id: string;
  type: ItemType;
  title: string;
  createdAt: number; // epoch ms

  // link-only
  url?: string;
  host?: string;
  coverUrl?: string | null; // article thumbnail; null/undefined => render a glyph
  faviconColor?: string; // mock favicon: a tinted letter tile (offline, no network)
  excerpt?: string;

  // text-only
  bodyMarkdown?: string;
  refinedMarkdown?: string | null;

  // shared
  archivalStatus: ArchivalStatus;
  wordCount: number;
  durationSec: number; // estimated listen length

  position: number; // fractional index for reorder
}

export interface ReceivedShare {
  id: string;
  senderName: string;
  status: ShareStatus;
  item: LibraryItem;
  createdAt: number;
  expiresAt: number; // NEW: 30-day TTL (today the real app has none)
}

export interface NotificationType {
  key: string;
  label: string;
  description: string;
}

---
name: organizing-lists
description: Organizes a user's Atrium library by grouping saved passages into named Lists via the Atrium MCP connector — creating lists, adding or removing passages, and inspecting what's saved. Use when the user asks to create a list in Atrium, group or organize their passages, move passages into or out of a list, or asks what's in their Atrium library.
---

# Organizing passages into Lists

Requires the **Atrium MCP connector** to be connected. A List is a named group
of passages; a passage belongs to at most one List. Passages inside a List
leave the user's main Collection view — only the List card shows there.

## Workflow

1. **See what exists.** `Atrium:list_collection` returns the library as typed
   entries (`item_type`: `list` | `article` | `passage`) with metadata —
   passages carry `word_count`/`listen_minutes`, articles their `url`, lists
   their `item_count` — never passage bodies, so it's cheap to call. Pass
   `{"list_id": "…"}` to see a specific list's contents. `Atrium:list_lists`
   is the quick names-and-counts view. Use `Atrium:get_passage` only when you
   need one passage's full text.
2. **Create the list if needed.** `Atrium:create_list` with `{ "title": "…" }`
   returns the new list's id. Don't create duplicates — check step 1 first.
3. **Add passages.** `Atrium:add_passages_to_list` with
   `{ "list_id": "…", "passage_ids": ["…", "…"] }`. Adding moves a passage
   from the Collection into the List; a passage already in another List moves
   to this one. Newly added passages land at the top of the List.
4. **Remove passages.** `Atrium:remove_passages_from_list` with
   `{ "passage_ids": ["…"] }` — the passage returns to the top of the user's
   Collection (or Archive, if its List was archived). Removal never deletes
   content.
5. **Tidy titles and text.** `Atrium:rename_item`
   (`{ "item_type": "passage" | "list", "id": "…", "title": "…" }`) retitles
   without touching content. `Atrium:set_refined_markdown` edits a passage's
   refined display/speech overlay (cleanup, TTS-friendliness) — the original
   body is never modified, and `null` reverts.

## Matching passages to the user's intent

`Atrium:list_collection` metadata (titles, source URLs, list membership) is
usually enough to pick which passages the user means ("my Meditations
chapters", "everything from aeon.co"). Only fetch bodies with
`Atrium:get_passage` when titles are genuinely ambiguous, and fetch as few as
possible — bodies are large.

## What this surface deliberately cannot do

Archiving and deleting (of passages or lists) are not available to agents —
those stay in the app. If the user asks for them, say so and point them at
the Atrium app. When importing new content and organizing it in one go,
prefer the importing-passages skill's bulk path with `list_id` so passages
land in the List directly.

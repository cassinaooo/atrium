---
name: importing-passages
description: Imports text into a user's Atrium account as listenable passages via the Atrium MCP connector — single saves, batch saves, raw-URL ingestion, and zero-context bulk import of large local files (books, long documents). Use when the user asks to save text to Atrium, import a book or long document into Atrium, bulk-add passages, or send reading material to their Atrium library.
---

# Importing passages into Atrium

Requires the **Atrium MCP connector** to be connected (the user adds it once
from Atrium's Settings → Connector). Every tool writes only to the connected
user's own account.

## Choose the right path

**How much text, and where does it live?**

1. **Text is already in your context** (user pasted it, or you wrote it)
   → `Atrium:save_passages` — one or many, up to 50 per call.
2. **Content lives at a public raw text/Markdown URL** (a `.md`/`.txt` file,
   a raw gist, a Drive/Dropbox direct link)
   → `Atrium:save_passages_from_urls`. Atrium fetches server-side — the text
   never enters your context. Up to 20 URLs per call.
3. **Large local file** (a book, a long document on disk)
   → the bulk-import session below. The text never enters your context.
4. **An HTML article page** — Atrium does not crawl HTML (paywalls and bot
   walls make that unreliable). Fetch and extract the article text with your
   own tools, then save it via path 1.

## Path 1 — save text you already have

Call `Atrium:save_passages` with batches of at most 50:

```json
{ "passages": [
  { "text": "…markdown or plain text…", "title": "Optional", "source_url": "https://…" }
] }
```

Titles are optional — Atrium derives one from the text when omitted. Partial
failures are reported per item; successful items stay saved.

## Path 2 — save from raw URLs

Call `Atrium:save_passages_from_urls`:

```json
{ "urls": [ { "url": "https://example.com/chapter-1.md", "title": "Chapter 1" } ] }
```

Only `text/plain` and `text/markdown` responses are accepted, 1 MB max each.
An HTML response returns a per-URL error telling you to extract the text
yourself and use `Atrium:save_passages` instead — do that, don't retry the URL.

## Path 3 — bulk-import a large local file

Copy this checklist and track progress:

```
Import progress:
- [ ] Step 1: Split the file (run scripts/split_markdown.py)
- [ ] Step 2: Mint an import session (Atrium:begin_import_session)
- [ ] Step 3: Upload the chunks (POST batches of ≤50)
- [ ] Step 4: Verify (Atrium:list_collection)
```

**Step 1: Split.** If `scripts/split_markdown.py` isn't on disk (you're
working from the get_started guide, not an installed skill), fetch it first —
it's a local-only splitter, no network or credentials:

```bash
curl -o scripts/split_markdown.py --create-dirs \
  https://<your-atrium-host>/app/api/agents/v1/skills/importing-passages/scripts/split_markdown.py
```

Then run exactly:

```bash
python scripts/split_markdown.py BOOK.md --out-dir /tmp/atrium-import
```

It splits at chapter/part headings (falling back to size), writes one `.md`
file per passage plus `manifest.json`, and prints only titles and counts —
do not read the chunk bodies into your context.

**Step 2: Mint a session.** Call `Atrium:begin_import_session` (no arguments).
It returns JSON: `endpoint`, an ephemeral bearer credential, and `expires_at`
(30 minutes). It is insert-only and dies if the user disconnects the connector.

**Step 3: Upload.** POST the chunks in batches of at most 50, reading the
bodies from disk with `jq` so they never enter your context:

```bash
jq -n --rawfile text chunk_001.md \
  '{passages: [{text: $text, title: "Chapter 1"}]}' \
  | curl -sS -X POST "$ENDPOINT" \
      -H "Authorization: Bearer $SESSION" \
      -H "Content-Type: application/json" \
      --data-binary @- 
```

Build multi-chunk batches the same way (`--rawfile` per chunk). The response
is `{saved: [{id, title}], errors: [{index, error}]}` — retry only the failed
indexes. Pass `"list_id": "…"` in the body to land every chunk directly in a
List (create one first with `Atrium:create_list`; see the organizing-lists
skill for grouping after the fact).

**Step 4: Verify.** Call `Atrium:list_collection` — with `{"list_id": "…"}`
if you imported into a List — and confirm the expected titles are present.
If counts don't match, compare against `manifest.json` and re-upload the
missing chunks. After cleanup edits, `Atrium:rename_item` fixes titles and
`Atrium:set_refined_markdown` fixes the spoken/display text without touching
the original.

## Rate limits

Batch calls consume one rate slot each: 20 batches/min (`Atrium:save_passages`),
10 URL batches/min, 10 import POSTs/min (≈500 passages/min). If a call reports
a rate limit, wait a minute and continue — never drop remaining chunks.

import { queryOne } from "./pg";
import { logger } from "./logger";

// Server-ONLY alignment table access (pulls node-`pg`). Kept SEPARATE from alignment.ts
// because that module is client-reachable (the reading view imports ALIGNER_VERSION / the
// Alignment types from it) and `pg` is node-only — importing it there would leak `net`/`tls`
// into the client bundle. Same boundary discipline as src/lib/pg.ts vs the data modules.

// The latest streaming `alignment_ready` row for a snippet+segment. The table is
// append-only; the newest row carries the CUMULATIVE finalized sentences of a streaming
// partial (timestamps only — no transcript text), or a `done=true` nudge once the canonical
// object is written. Read via pg (the postgres owner bypasses RLS) — the caller MUST have
// already loaded the OWNED snippet (the marker stream's ownership check). Returns null on no
// row / any error so the marker stream degrades cleanly to the client poll floor.
export interface StreamingRow {
  sentences: { i: number; start: number | null; end: number | null }[] | null;
  done: boolean;
  audio_sec: number | null;
  aligner_version: number;
}

export async function getLatestAlignmentReady(snippetId: string, seg: number): Promise<StreamingRow | null> {
  try {
    return await queryOne<StreamingRow>(
      `select sentences, done, audio_sec, aligner_version
         from alignment_ready
        where snippet_id = $1 and seg = $2
        order by created_at desc
        limit 1`,
      [snippetId, seg]
    );
  } catch (err) {
    logger.warn("alignment.ready_read_failed", { error: err instanceof Error ? err.message : String(err) });
    return null;
  }
}

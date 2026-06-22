// Pure resolution of the spoken-sentence HIGHLIGHT override in the reading view —
// the sentence the highlight is PINNED to (vs. the rAF time-estimate) while a seek
// is in flight. Kept pure + unit-tested because the priority + staleness rules are
// timing-sensitive: the inputs are React state that updates a render late relative
// to the synchronous tap/seek, so a wrong rule flashes the wrong sentence.

export interface SeekTarget {
  seg: number;
  sentence: number;
}

export interface SeekOverrideInputs {
  // A deferred (cross-paragraph / cold) seek being prepared — pins the tapped
  // sentence while it renders. Highest priority.
  pendingSeek: SeekTarget | null;
  // The sentence under the scrubber while the MiniPlayer drag previews it — an
  // ACTIVE gesture beats a passive post-land hold.
  previewSentence: number | null;
  // Whether a scrub gesture is ACTUALLY in progress. The drag-preview is only
  // honoured while `seeking` — otherwise a leftover previewSentence (a gesture that
  // ended without clearing it, e.g. a pointerup the element never saw) would keep
  // pinning the highlight to the previewed sentence across paragraph auto-advances
  // (observed on preview: the highlight stuck on each paragraph's LAST sentence,
  // src=override, while seeking was already false — no src=estimate ever fired).
  seeking: boolean;
  activeSegment: number | null;
  // The just-tapped sentence we're holding post-land ("respect the click"), ALREADY
  // gated by the caller's holdActive (estimate-caught) AND holdIsCurrent (not stale).
  hold: SeekTarget | null;
}

/** The pinned highlight, in priority order (pending > active drag-preview > hold),
 *  or null to let the time-estimate drive it. */
export function resolveSeekOverride(i: SeekOverrideInputs): { segment: number; index: number } | null {
  if (i.pendingSeek) return { segment: i.pendingSeek.seg, index: i.pendingSeek.sentence };
  if (i.seeking && i.previewSentence != null && i.activeSegment != null) {
    return { segment: i.activeSegment, index: i.previewSentence };
  }
  if (i.hold) return { segment: i.hold.seg, index: i.hold.sentence };
  return null;
}

/**
 * Whether a post-seek hold belongs to the LATEST requested seek — the guard against
 * the stale-hold flash. `postSeekHold` is React state set (a render late) by the
 * seek's land(); a rapid second tap leaves the PREVIOUS tap's hold in state for a
 * frame. Once the new (e.g. backward) seek drops currentTime below that stale
 * target, the stale hold's estimate-caught test re-activates it and the highlight
 * flashes the old sentence. Requiring the hold to equal the latest requested target
 * (tracked synchronously in a ref) makes a stale hold inert until land() updates it.
 */
export function holdIsCurrent(hold: SeekTarget | null, latest: SeekTarget | null): boolean {
  return hold != null && latest != null && hold.seg === latest.seg && hold.sentence === latest.sentence;
}

// Capacity model — pure functions. Given the aligner autoscaling config and the
// per-listener synth demand, compute how many concurrent listeners (and, mapped
// through the customer-journey vocabulary, engaged users / signups) the current
// configuration serves before the aligner saturates.
//
// The aligner is the FIRST component to saturate. It is a SOFT limit: past it,
// relaySynthFmp4 returns null (Cloud Run 429 / queue) and synth spills to
// Vercel→Vertex — audio still plays, only live alignment degrades to the estimate.

import { ALIGNER, DEMAND, JOURNEY, PERSONAS, type Persona } from "./params";

// --- Aligner throughput ------------------------------------------------------

/** Serial active instance-seconds to synth+align one audio-minute (one request,
 * no overlap). Matches scripts/cost-model/model.ts cloudRunUsdPerAudioMin basis:
 * 60/3.5 + 60/5 = 29.14 s. */
export function serialActiveSecPerAudioMin(): number {
  return 60 / ALIGNER.synthRealtimeFactor.value + 60 / ALIGNER.alignRtf.value;
}

/** Align-bound active-seconds per audio-minute — the floor when concurrency=4
 * fully hides synth I/O behind alignment CPU (only the RTF5 align work remains):
 * 60/5 = 12 s. */
export function alignBoundActiveSecPerAudioMin(): number {
  return 60 / ALIGNER.alignRtf.value;
}

/** Per-instance synth+align throughput (audio-min produced per wall-minute) at a
 * given overlap efficiency η∈[0,1]: η=0 → serial (29.14s), η=1 → align-bound
 * (12s). Interpolate the occupancy, then invert to a rate. */
export function instanceAudioMinPerMin(overlapEfficiency: number): number {
  const serial = serialActiveSecPerAudioMin();
  const floor = alignBoundActiveSecPerAudioMin();
  const occupancy = serial - overlapEfficiency * (serial - floor);
  return 60 / occupancy;
}

/** Fleet synth+align throughput (audio-min/min) = per-instance × maxInstances. */
export function fleetAudioMinPerMin(overlapEfficiency: number): number {
  return instanceAudioMinPerMin(overlapEfficiency) * ALIGNER.maxInstances.value;
}

// --- Concurrent listeners ----------------------------------------------------

/** Aligner synth demand per wall-minute for one continuously-listening user on
 * fresh content = synthMinPerListenedMin × freshContentShare (1.2 × 0.95 =
 * 1.14 audio-min of synth per minute of listening). */
export function demandAudioMinPerListenerMin(): number {
  return DEMAND.synthMinPerListenedMin.value * DEMAND.freshContentShare.value;
}

/** Concurrent COLD/fresh listeners the aligner sustains at a given overlap
 * efficiency, before it saturates and spills synth to the Vercel→Vertex fallback. */
export function concurrentColdListeners(overlapEfficiency: number): number {
  return fleetAudioMinPerMin(overlapEfficiency) / demandAudioMinPerListenerMin();
}

/** Conservative / central / optimistic concurrent-listener band from the
 * overlap-efficiency assumptions. Central = midpoint of the η band. */
export function concurrentListenerBand(): { low: number; mid: number; high: number } {
  const lo = ALIGNER.overlapEfficiencyLow.value;
  const hi = ALIGNER.overlapEfficiencyHigh.value;
  return {
    low: concurrentColdListeners(lo),
    mid: concurrentColdListeners((lo + hi) / 2),
    high: concurrentColdListeners(hi),
  };
}

// --- Journey mapping: concurrent listeners -> engaged users -> signups --------

/** Average simultaneous listeners contributed by one active user of a persona =
 * (listened min/day) / (min/day). */
export function avgConcurrentPerActiveUser(persona: Persona): number {
  return persona.listenedMinPerDay / JOURNEY.minutesPerDay.value;
}

/** Peak-minute simultaneous listeners per active user (diurnal peaking). */
export function peakConcurrentPerActiveUser(persona: Persona): number {
  return avgConcurrentPerActiveUser(persona) * JOURNEY.peakToAverage.value;
}

/** Active (audio-enabled: demo/trial/full) users of a persona supported at a
 * given concurrent-listener ceiling, sized so peak concurrency = the ceiling. */
export function activeUsersSupported(persona: Persona, concurrentCeiling: number): number {
  return concurrentCeiling / peakConcurrentPerActiveUser(persona);
}

/** Illustrative total signups implied by the active/engaged base (most signups
 * are cold/interested/free and add ~zero aligner load). */
export function signupsSupported(persona: Persona, concurrentCeiling: number): number {
  return activeUsersSupported(persona, concurrentCeiling) / JOURNEY.engagedShareOfSignups.value;
}

// --- Report row assembly (consumed by run.mjs + the doc-sync test) -----------

export interface PersonaRow {
  persona: string;
  listenedMinPerDay: number;
  peakConcurrentPerUser: number;
  activeUsersLow: number;
  activeUsersHigh: number;
  signupsLow: number;
  signupsHigh: number;
}

export function personaRows(): PersonaRow[] {
  const band = concurrentListenerBand();
  return PERSONAS.map((p) => ({
    persona: p.name,
    listenedMinPerDay: p.listenedMinPerDay,
    peakConcurrentPerUser: peakConcurrentPerActiveUser(p),
    activeUsersLow: activeUsersSupported(p, band.low),
    activeUsersHigh: activeUsersSupported(p, band.high),
    signupsLow: signupsSupported(p, band.low),
    signupsHigh: signupsSupported(p, band.high),
  }));
}

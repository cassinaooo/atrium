// Short public ids for shareable URLs (/p/<short>, /i/<short>) — the point is
// minimum link char count (an atrm.app link should fit a tweet/SMS cleanly).
// 7 chars of nanoid's url-safe 64-symbol alphabet ≈ 4×10^12 values: collisions
// are effectively impossible at this app's scale, and the unique index makes
// one loud (the create paths retry once) rather than silent.
//
// Existing rows were backfilled with 7-char hex by the migration — alphabet
// consistency doesn't matter, only uniqueness does.
import { nanoid } from "nanoid";

export const SHORT_ID_LENGTH = 7;

export function mintShortId(): string {
  return nanoid(SHORT_ID_LENGTH);
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Distinguish a canonical uuid from a short id in a route param. */
export function isUuid(value: string): boolean {
  return UUID_RE.test(value);
}

// nanoid's url-safe alphabet (A–Z a–z 0–9 _ -); the migration's hex backfill is a
// subset, so this matches both. Exactly SHORT_ID_LENGTH chars.
const SHORT_ID_RE = new RegExp(`^[A-Za-z0-9_-]{${SHORT_ID_LENGTH}}$`);

/** True if a value has the SHAPE of a short id. Lets an unauthenticated lookup
 *  (the landing's share-title fetch) reject garbage cheaply — no DB round-trip
 *  for ids that can't exist. */
export function isShortId(value: string): boolean {
  return SHORT_ID_RE.test(value);
}

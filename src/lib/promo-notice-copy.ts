// User-facing copy for a promo code that didn't apply at signup. One friendly
// line for every reason — the user doesn't need capped-vs-expired-vs-disabled
// ("expired" reads as the universal "no longer valid"); the precise reason is
// kept server-side on the attribution.promo_rejected event for analytics.
// Plain, separate sentences (owner copy style). Pure — unit-testable.
export function promoNoticeCopy(code: string): { title: string; message: string } {
  return {
    title: "Promo expired",
    message: `The code ${code.toUpperCase()} has expired. Your account is all set on the standard plan.`,
  };
}

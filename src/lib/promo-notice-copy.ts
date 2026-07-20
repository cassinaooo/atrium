import type { PromoRejectReason } from "./attribution";

// User-facing copy for a promo code that didn't apply at signup. Plain,
// separate sentences (owner copy style); the headline names the outcome, the
// body reassures that signup still worked. Pure so it's unit-testable.
export function promoNoticeCopy(code: string, reason: PromoRejectReason): { title: string; message: string } {
  const c = code.toUpperCase();
  switch (reason) {
    case "expired":
      return { title: "Promo expired", message: `The code ${c} has expired, so it wasn't applied. Your account is all set on the standard plan.` };
    case "capped":
      return { title: "Promo fully claimed", message: `The code ${c} has been fully claimed, so it wasn't applied. Your account is all set on the standard plan.` };
    case "disabled":
      return { title: "Promo no longer active", message: `The code ${c} is no longer active, so it wasn't applied. Your account is all set on the standard plan.` };
    case "not_found":
    default:
      return { title: "Code not recognized", message: `We couldn't find the code ${c}, so it wasn't applied. Your account is all set on the standard plan.` };
  }
}

// Single source of truth for the facts that appear in the legal documents
// (Privacy Policy + Terms of Service). The prose in `src/components/LegalDocument`
// and the two pages reference these so the entity, contact, jurisdiction and
// effective date can never drift between the two documents — and so the unit
// tests can assert on the real values instead of hard-coding copies.
//
// The owner's decisions (2026-07-14):
//   • Operator named by PRODUCT only ("Atrium", atriumreader.com) — no personal
//     name or registered company.
//   • Contact for privacy / data-subject requests: privacy@atriumreader.com
//   • Governing law: Brazil (LGPD framing for data-subject rights).
//   • Account/data deletion is SELF-SERVE (Settings → Account → Delete account),
//     backed by DELETE /api/account. Keep this file in step with that feature.

export const LEGAL_ENTITY = process.env.NEXT_PUBLIC_APP_NAME || "Atrium";
export const LEGAL_DOMAIN = process.env.NEXT_PUBLIC_APP_DOMAIN || "example.com";
export const LEGAL_CONTACT_EMAIL =
  process.env.NEXT_PUBLIC_LEGAL_CONTACT_EMAIL || `privacy@${LEGAL_DOMAIN}`;

// Governing jurisdiction (defaults to Brazil / LGPD; override via env for self-hosted deployments).
export const LEGAL_JURISDICTION = process.env.NEXT_PUBLIC_LEGAL_JURISDICTION || "Brazil";
export const LEGAL_DATA_LAW = process.env.NEXT_PUBLIC_LEGAL_DATA_LAW || "LGPD";

// Displayed at the top of each document. Bump when the substance of either
// document changes (not for typo fixes). ISO for machines, human string for the
// rendered header.
export const LEGAL_EFFECTIVE_DATE_ISO = "2026-07-14";
export const LEGAL_EFFECTIVE_DATE = "July 14, 2026";

// The external services user data is processed by ("subprocessors"). Rendered as
// a table in the Privacy Policy; enumerated here so the doc stays accurate to the
// real system (see the data inventory that grounded these docs). Each entry names
// the vendor, what it does, what data reaches it, and — importantly — whether that
// provider can identify you from what it receives (the owner asked this be
// explicit: only PostHog receives data that does not identify you).
export interface Subprocessor {
  name: string;
  purpose: string;
  data: string;
  // Plain-language answer to "can this provider identify you from what it gets?"
  identifies: string;
}

export const SUBPROCESSORS: Subprocessor[] = [
  {
    name: "Google (OAuth + Vertex AI)",
    purpose: "Sign-in, and text-to-speech / passage refinement (Gemini).",
    data: "Your Google account email, name and profile picture at sign-in; the text of a passage when you play it aloud or refine it.",
    identifies:
      "Yes at sign-in (it is your Google account). Text-to-speech and refine requests carry only the passage text, under our service account, not linked to your Atrium profile.",
  },
  {
    name: "Supabase",
    purpose: "Database and file storage.",
    data: "Everything you save (passages, links, files, shares, notification subscriptions) and your generated audio.",
    identifies: "Yes. It holds your account record and all your content.",
  },
  {
    name: "Vercel",
    purpose: "Application hosting.",
    data: "Requests to the app, plus operational server logs.",
    identifies: "Yes. It processes your requests, so logs can include identifiers.",
  },
  {
    name: "Sentry",
    purpose: "Error and crash diagnostics.",
    data: "Error reports, which may include the content of a failed request (for example a passage that failed to save) and your email, so a broken save is debuggable.",
    identifies: "Yes. Reports can include your email and request content.",
  },
  {
    name: "PostHog",
    purpose: "Product analytics (which features are used).",
    data: "A small, fixed set of usage events keyed to a random internal account identifier. Never your passages, links, email or name.",
    identifies:
      "No. From PostHog's point of view the data is anonymous: it sees only a random identifier, never your name, email or content.",
  },
];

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

export const LEGAL_ENTITY = "Atrium";
export const LEGAL_DOMAIN = "atriumreader.com";
export const LEGAL_CONTACT_EMAIL = "privacy@atriumreader.com";

// Governing jurisdiction. LGPD = Lei Geral de Proteção de Dados (Brazil's GDPR
// analogue) — the data-subject rights language in the Privacy Policy is framed
// around it.
export const LEGAL_JURISDICTION = "Brazil";
export const LEGAL_DATA_LAW = "LGPD";

// Displayed at the top of each document. Bump when the substance of either
// document changes (not for typo fixes). ISO for machines, human string for the
// rendered header.
export const LEGAL_EFFECTIVE_DATE_ISO = "2026-07-14";
export const LEGAL_EFFECTIVE_DATE = "July 14, 2026";

// The external services user data is processed by ("subprocessors"). Rendered as
// a table in the Privacy Policy; enumerated here so the doc stays accurate to the
// real system (see the data inventory that grounded these docs). Each entry names
// the vendor, what it does, and what data reaches it.
export interface Subprocessor {
  name: string;
  purpose: string;
  data: string;
}

export const SUBPROCESSORS: Subprocessor[] = [
  {
    name: "Google (OAuth + Vertex AI)",
    purpose: "Sign-in, and text-to-speech / passage refinement (Gemini).",
    data: "Your Google account email, name and profile picture at sign-in; the text of a passage when you play it aloud or refine it.",
  },
  {
    name: "Supabase",
    purpose: "Database and file storage.",
    data: "Everything you save (passages, links, files, shares, notification subscriptions) and your generated audio.",
  },
  {
    name: "Vercel",
    purpose: "Application hosting.",
    data: "Requests to the app, plus operational server logs.",
  },
  {
    name: "Sentry",
    purpose: "Error and crash diagnostics.",
    data: "Error reports, which may include the content of a failed request (for example a passage that failed to save) and your email, so a broken save is debuggable.",
  },
  {
    name: "PostHog",
    purpose: "Product analytics (which features are used).",
    data: "A small, fixed set of usage events keyed to a random internal account identifier. Never your passages, links, email or name.",
  },
];

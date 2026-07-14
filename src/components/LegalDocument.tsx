import Link from "next/link";
import { LEGAL_EFFECTIVE_DATE } from "@/lib/legal";

// Shared chrome for the public legal documents (Privacy Policy + Terms of
// Service). Both pages are plain server components rendered outside the (tabs)
// shell, so they carry their own lightweight masthead + a warm-serif `.prose`
// body. Reachable signed-out (linked from /app/login) and signed-in (Settings).
//
// `href` for the two documents uses app-relative paths ("/privacy", "/terms"),
// which Next prefixes with the /app basePath; the masthead wordmark links to the
// origin root ("/") = the landing front door, regardless of basePath.
export default function LegalDocument({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="legal">
      <header className="legal-head">
        {/* Front door. Plain anchor so it targets the apex landing, not /app/. */}
        <a href="/" className="legal-home" aria-label="Atrium home">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/app/atrium-mark.svg" alt="" width={28} height={28} />
          <span className="wordmark">Atrium</span>
        </a>
      </header>
      <main className="prose legal-body">
        <h1>{title}</h1>
        <p className="legal-meta">Effective {LEGAL_EFFECTIVE_DATE}</p>
        {children}
        <hr className="legal-rule" />
        <p className="legal-foot">
          <Link href="/privacy">Privacy Policy</Link>
          {" · "}
          <Link href="/terms">Terms of Service</Link>
        </p>
      </main>
    </div>
  );
}

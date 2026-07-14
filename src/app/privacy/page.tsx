import type { Metadata } from "next";
import LegalDocument from "@/components/LegalDocument";
import {
  LEGAL_CONTACT_EMAIL,
  LEGAL_DOMAIN,
  LEGAL_DATA_LAW,
  LEGAL_JURISDICTION,
  SUBPROCESSORS,
} from "@/lib/legal";

export const metadata: Metadata = {
  title: "Privacy Policy · Atrium",
  description:
    "How Atrium collects, uses, shares and protects your data, and how to exercise your rights.",
};

// Public route: no auth() call, so it renders signed-out (linked from the login
// screen, which Google's OAuth consent requires) and signed-in (Settings). The
// content is grounded in the app's real data handling — keep it accurate to the
// system, not boilerplate.
export default function PrivacyPolicyPage() {
  const mail = `mailto:${LEGAL_CONTACT_EMAIL}`;
  return (
    <LegalDocument title="Privacy Policy">
      <p>
        This policy explains what data Atrium ({LEGAL_DOMAIN}) collects when you
        use it, why, who it is shared with, and the choices and rights you have.
        Atrium is a reading application: you save passages and links, and it reads
        them aloud. We keep the amount of personal data we handle small and we do
        not sell it.
      </p>
      <p>
        Atrium is an independent product. For any privacy question or request,
        contact <a href={mail}>{LEGAL_CONTACT_EMAIL}</a>.
      </p>

      <h2>Information we collect</h2>
      <h3>Account information</h3>
      <p>
        You sign in with Google. We receive and store your Google account{" "}
        <strong>email address</strong>, <strong>name</strong>, and{" "}
        <strong>profile picture URL</strong>. We do not receive your Google
        password. We also store a text-to-speech voice preference and the date
        your account was created.
      </p>
      <h3>Content you create</h3>
      <p>
        We store the content you put into Atrium so we can show it back to you and
        read it aloud: the <strong>passages</strong> you write, paste or save
        (including any original formatting we keep for your reference), the{" "}
        <strong>links</strong> and files you save, and the{" "}
        <strong>shares</strong> you send (a copy of the shared item plus the
        recipient email address you type).
      </p>
      <h3>Usage and diagnostics</h3>
      <p>
        To keep Atrium working and understand which features are used, we collect
        a limited set of <strong>product-usage events</strong> (for example, that
        a passage was played or a share was sent) and{" "}
        <strong>error diagnostics</strong> when something goes wrong. See{" "}
        <a href="#analytics">Analytics and error diagnostics</a> below for exactly
        what these contain.
      </p>
      <h3>On your device only</h3>
      <p>
        Some preferences stay in your browser and are never sent to us: playback
        speed, your position in a passage, display font size, and notification
        prompt state.
      </p>

      <h2>How we use your information</h2>
      <ul>
        <li>To provide the app: store and display your passages, links and shares.</li>
        <li>To read text aloud and, when you ask, to refine a passage for listening.</li>
        <li>To sign you in and keep you signed in.</li>
        <li>To send you a notification when someone shares content with you, if you opt in.</li>
        <li>To fix bugs, keep the service secure, and understand which features are used.</li>
      </ul>
      <p>
        We do not sell your personal data, and we do not use your saved passages
        or links to build advertising profiles.
      </p>

      <h2>Text to speech and audio</h2>
      <p>
        When you play a passage, its text is sent to Google&apos;s Vertex AI
        (Gemini) to generate speech, and, if you use the refine feature, to
        rewrite the passage for listening. The generated audio is cached so
        repeat plays are fast. The audio cache is addressed by the content of the
        text, not by your identity, so identical text produces the same cache
        entry regardless of who requested it.
      </p>

      <h2 id="analytics">Analytics and error diagnostics</h2>
      <p>
        <strong>Product analytics (PostHog).</strong> We record a small, fixed set
        of usage events tied to a random internal account identifier. Analytics is
        locked down: it does not scrape the content of your passages, does not
        record your screen, and respects your browser&apos;s &quot;Do Not
        Track&quot; setting. Your email and name are never sent to analytics.
      </p>
      <p>
        <strong>Error diagnostics (Sentry).</strong> When a request fails, we
        capture an error report so we can fix it. To make a failure debuggable,
        that report can include the content of the failed request (for example,
        the passage that failed to save) and your email address. These reports are
        used only for diagnosing and fixing problems.
      </p>

      <h2>Cookies and local storage</h2>
      <p>
        We use one <strong>essential cookie</strong> to keep you signed in. It is
        required for the app to function; there are no advertising or third-party
        tracking cookies. We also use your browser&apos;s local storage for the
        on-device preferences listed above.
      </p>

      <h2>Who we share data with</h2>
      <p>
        We share data with the service providers below so Atrium can operate. They
        process data on our behalf and only for the purposes shown. Several are
        based in the United States, so using Atrium involves transferring data
        internationally.
      </p>
      <p>
        The last column is deliberate: it says whether each provider can identify
        you from what it receives. <strong>Only our analytics provider (PostHog)
        receives data that is anonymous from its point of view</strong> — a random
        identifier with none of your name, email or content. The others necessarily
        handle data that can identify you in order to do their job.
      </p>
      <table className="legal-table">
        <thead>
          <tr>
            <th>Provider</th>
            <th>Purpose</th>
            <th>Data</th>
            <th>Can it identify you?</th>
          </tr>
        </thead>
        <tbody>
          {SUBPROCESSORS.map((s) => (
            <tr key={s.name}>
              <td>{s.name}</td>
              <td>{s.purpose}</td>
              <td>{s.data}</td>
              <td>{s.identifies}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p>
        We may also disclose information if required by law, or to protect the
        rights, safety and security of Atrium and its users.
      </p>

      <h2>Sharing with other people</h2>
      <p>
        When you share a passage or link with someone, we store the recipient
        email address you enter and a copy of the shared item so we can deliver it.
        If the recipient does not have an account yet, the pending share waits
        until they sign in with that email. A share is a one-time copy: editing or
        deleting the original does not change what the recipient received.
      </p>

      <h2>Data retention and deletion</h2>
      <p>
        We keep your data while your account exists. Deleting a passage or link
        removes it from your lists.
      </p>
      <p>
        You can <strong>delete your entire account at any time</strong> from{" "}
        Settings, under Account. Deleting your account permanently removes your
        profile, passages, links, shares, files, notification subscriptions and
        connected-app tokens. This cannot be undone. Cached generated audio is
        addressed by content rather than by your identity and is not personal
        data; it may be retained.
      </p>

      <h2>Your rights</h2>
      <p>
        Under Brazil&apos;s {LEGAL_DATA_LAW} (Lei Geral de Proteção de Dados), and
        comparable laws elsewhere, you have the right to access the personal data
        we hold about you, to correct it, to delete it, to obtain a copy, and to
        ask about how it is shared. You can exercise most of these directly:
        update your profile in Settings, and delete your account in Settings under
        Account. For anything else, email{" "}
        <a href={mail}>{LEGAL_CONTACT_EMAIL}</a> and we will respond.
      </p>

      <h2>Children</h2>
      <p>
        Atrium is not directed to children under 13, and we do not knowingly
        collect personal data from them. If you believe a child has provided us
        personal data, contact us and we will delete it.
      </p>

      <h2>Security</h2>
      <p>
        We use reputable infrastructure providers, encrypt data in transit, and
        restrict access to your data. No online service can be perfectly secure,
        but we take reasonable measures to protect your information.
      </p>

      <h2>Changes to this policy</h2>
      <p>
        We may update this policy as the app evolves. When we do, we will change
        the effective date at the top, and we will notify you by email in advance
        of any significant change.
      </p>

      <h2>Contact</h2>
      <p>
        Questions or requests: <a href={mail}>{LEGAL_CONTACT_EMAIL}</a>. Atrium is
        operated from {LEGAL_JURISDICTION}.
      </p>
    </LegalDocument>
  );
}

import type { Metadata } from "next";
import Link from "next/link";
import LegalDocument from "@/components/LegalDocument";
import {
  LEGAL_CONTACT_EMAIL,
  LEGAL_DOMAIN,
  LEGAL_JURISDICTION,
} from "@/lib/legal";

export const metadata: Metadata = {
  title: "Terms of Service · Atrium",
  description: "The terms that govern your use of Atrium.",
};

// Public route (no auth() call): rendered signed-out from the login screen and
// signed-in from Settings.
export default function TermsOfServicePage() {
  const mail = `mailto:${LEGAL_CONTACT_EMAIL}`;
  return (
    <LegalDocument title="Terms of Service">
      <p>
        These terms govern your use of Atrium ({LEGAL_DOMAIN}). By signing in and
        using Atrium, you agree to them. If you do not agree, do not use the app.
      </p>

      <h2>What Atrium is</h2>
      <p>
        Atrium is an independent reading application. You save passages and links,
        and it reads them aloud using text-to-speech. It is offered as-is and may
        change over time.
      </p>

      <h2>Your account</h2>
      <p>
        You sign in with a Google account. You are responsible for the activity on
        your account and for keeping access to your Google account secure. You must
        be at least 13 years old to use Atrium.
      </p>

      <h2>Your content</h2>
      <p>
        You keep ownership of the passages, links and other content you add to
        Atrium. You grant us the permission needed to store, process, display and
        convert that content to speech for the purpose of providing the service to
        you (including sending text to our providers, as described in the{" "}
        <Link href="/privacy">Privacy Policy</Link>).
      </p>
      <p>
        You are responsible for the content you add and share. You confirm that you
        have the right to use it, and you agree not to add or share content that is
        illegal, infringes someone else&apos;s rights, or that you are not
        permitted to copy.
      </p>

      <h2>Acceptable use</h2>
      <p>You agree not to:</p>
      <ul>
        <li>Use Atrium for anything unlawful, or to infringe others&apos; rights.</li>
        <li>Attempt to break, overload, probe or disrupt the service or its security.</li>
        <li>Access other users&apos; data, or use the service to send unwanted messages.</li>
        <li>Misuse the sharing feature to harass or spam other people.</li>
      </ul>

      <h2>Third-party services</h2>
      <p>
        Atrium relies on third-party providers (including Google, for sign-in and
        text-to-speech) to operate. Your use of the app is also subject to those
        providers&apos; terms where applicable. We are not responsible for
        third-party services we do not control.
      </p>

      <h2>Availability and changes</h2>
      <p>
        Atrium is an independent project provided on an &quot;as is&quot; and
        &quot;as available&quot; basis, without warranties of any kind. We may
        change, suspend or discontinue features, or the whole service, at any time.
        We do not guarantee that it will be uninterrupted or error-free.
      </p>

      <h2>Limitation of liability</h2>
      <p>
        To the maximum extent permitted by law, Atrium and its operator are not
        liable for any indirect, incidental or consequential damages, or for loss
        of data, arising from your use of the app.
      </p>

      <h2>Ending your use</h2>
      <p>
        You can stop using Atrium and delete your account at any time from Settings,
        under Account. We may suspend or terminate access that violates these terms
        or that we reasonably believe harms the service or other users.
      </p>

      <h2>Changes to these terms</h2>
      <p>
        We may update these terms as the app evolves. When we do, we will change the
        effective date at the top, and we will notify you by email in advance of any
        significant change. Continuing to use Atrium after a change takes effect means
        you accept the updated terms.
      </p>

      <h2>Governing law</h2>
      <p>
        These terms are governed by the laws of {LEGAL_JURISDICTION}, without regard
        to its conflict-of-laws rules. Disputes will be subject to the competent
        courts of {LEGAL_JURISDICTION}, unless mandatory local law provides
        otherwise.
      </p>

      <h2>Contact</h2>
      <p>
        Questions about these terms: <a href={mail}>{LEGAL_CONTACT_EMAIL}</a>.
      </p>
    </LegalDocument>
  );
}

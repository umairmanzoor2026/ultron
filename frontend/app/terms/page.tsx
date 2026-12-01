import type { Metadata } from "next";
import Link from "next/link";
import { ContactLink, ExternalLink, LegalPage } from "@/components/LegalPage";

export const metadata: Metadata = {
  title: "Terms and Conditions · ULTRON",
  description: "The terms for using the ULTRON personal voice AI assistant.",
};

export default function TermsPage() {
  return (
    <LegalPage title="Terms and Conditions">
      <p>
        These terms apply to your use of ULTRON, a personal voice AI assistant. “We” means the operator of this ULTRON
        deployment. By using ULTRON you agree to these terms and to the <Link href="/privacy">Privacy Policy</Link>. If you do
        not agree, do not use it.
      </p>

      <h2>1. The service</h2>
      <p>
        ULTRON answers questions by voice or text and can work with your Google Calendar, Gmail and YouTube, record and
        summarise meetings, keep memories and reminders, show prayer times and run a limited set of actions on your computer
        through an optional desktop helper.
      </p>

      <h2>2. Eligibility and access</h2>
      <p>
        You must be at least 13, and old enough to agree to these terms where you live. Access is limited to approved Google
        accounts. Keep your account and devices secure; you are responsible for activity under your sign-in.
      </p>

      <h2>3. Third-party services</h2>
      <p>
        ULTRON relies on services including Google, ElevenLabs, Vercel, Upstash and Aladhan. Their terms apply too, and they
        may change or become unavailable. YouTube features use YouTube API Services, so by using them you agree to the{" "}
        <ExternalLink href="https://www.youtube.com/t/terms">YouTube Terms of Service</ExternalLink>. The{" "}
        <ExternalLink href="https://policies.google.com/privacy">Google Privacy Policy</ExternalLink> also applies.
      </p>

      <h2>4. Your actions and approvals</h2>
      <p>
        Review calendar events, email drafts, comment replies and computer actions. You are responsible for anything you ask
        ULTRON to create, approve for posting or allow it to do on your device. You keep ownership of your content, and allow
        us to process it only to provide the service.
      </p>

      <h2>5. Acceptable use</h2>
      <ul>
        <li>Do not break the law or infringe other people’s rights.</li>
        <li>Do not record or film people without the notice and consent the law requires.</li>
        <li>Do not send spam, harass anyone or create harmful or deceptive content.</li>
        <li>Do not try to bypass access controls, disrupt the service or use it on accounts or devices you may not use.</li>
      </ul>

      <h2>6. AI answers and information</h2>
      <p>
        AI output can be wrong, incomplete or out of date. Check anything important. Market notes are general information, not
        investment advice. Nothing from ULTRON is financial, legal or medical advice, or a religious ruling. Confirm prayer, Sehri and
        Iftar times with your local mosque or authority. Do not rely on reminders for emergencies or critical deadlines.
      </p>

      <h2>7. Availability and changes</h2>
      <p>We may change, suspend or stop ULTRON, or remove access, at any time.</p>

      <h2>8. Disclaimer</h2>
      <p>
        ULTRON is provided “as is” and “as available”, without warranties of any kind, to the fullest extent the law allows.
      </p>

      <h2>9. Limitation of liability</h2>
      <p>
        To the fullest extent the law allows, we are not liable for indirect or consequential losses, or for loss of data,
        profit or opportunity, arising from your use of ULTRON. Nothing in these terms limits liability that cannot legally be
        limited.
      </p>

      <h2>10. Ending use</h2>
      <p>
        You can stop at any time and revoke Google access from Settings or your Google Account. The Privacy Policy explains
        how to have stored data deleted.
      </p>

      <h2>11. Updates to these terms</h2>
      <p>We will post changes here and update the date above. Continuing to use ULTRON means you accept them.</p>

      <h2>12. Contact</h2>
      <p>
        <ContactLink />
      </p>
    </LegalPage>
  );
}

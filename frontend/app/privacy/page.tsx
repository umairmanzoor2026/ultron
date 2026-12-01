import type { Metadata } from "next";
import { ContactLink, ExternalLink, LegalPage } from "@/components/LegalPage";

export const metadata: Metadata = {
  title: "Privacy Policy · ULTRON",
  description: "How ULTRON accesses, uses, stores and shares your data, including Google user data.",
};

export default function PrivacyPage() {
  return (
    <LegalPage title="Privacy Policy">
      <p>
        ULTRON is a personal voice AI assistant. This policy explains what ULTRON accesses, how it uses it, where it is kept
        and who it is shared with. “We” means the operator of this ULTRON deployment. Access is limited to Google accounts
        the operator has approved.
      </p>

      <h2>1. Google user data we access</h2>
      <p>
        You sign in with Google. At sign-in ULTRON asks for your basic profile and read-only access to your calendar events
        and YouTube account. The other permissions are requested only when you use the feature that needs them.
      </p>
      <ul>
        <li>
          <b>Name, email address and profile picture</b> (openid, email, profile): to sign you in, check that your account is
          approved and show who is signed in.
        </li>
        <li>
          <b>Calendar events, read</b> (calendar.events.readonly): to answer questions about your schedule and prepare your
          daily brief.
        </li>
        <li>
          <b>Calendar events, write</b> (calendar.events): to create events you ask for, and remove them if you tap Undo.
        </li>
        <li>
          <b>YouTube, read</b> (youtube.readonly): to show channel and video statistics and comments, and to suggest video
          ideas.
        </li>
        <li>
          <b>YouTube, write</b> (youtube.force-ssl): to post a comment reply, only after you approve it.
        </li>
        <li>
          <b>Gmail, read</b> (gmail.readonly): to find and summarise emails you ask about.
        </li>
        <li>
          <b>Gmail, drafts</b> (gmail.compose): to save drafts you ask for. ULTRON has no function that sends email.
        </li>
      </ul>

      <h2>2. Other information ULTRON processes</h2>
      <ul>
        <li>Messages you type or say, and ULTRON’s replies.</li>
        <li>
          Screen or camera images, only while you have screen or camera sharing turned on, or when you ask ULTRON to look at
          your computer screen through the optional desktop helper.
        </li>
        <li>Meeting audio you choose to record, with its transcript and summary.</li>
        <li>Memories, to-dos, reminders, a stock watchlist, and the city and calculation settings used for prayer times.</li>
      </ul>

      <h2>3. How we use information</h2>
      <p>
        We use information only to provide and secure the features you use. We do not sell it, use it for advertising, or
        use it to build profiles for anyone else.
      </p>

      <h2>4. Where information is stored</h2>
      <ul>
        <li>
          <b>Google access and refresh tokens, and your profile</b> are kept in an encrypted (AES-256-GCM), HttpOnly cookie in
          your browser that lasts up to 180 days.
        </li>
        <li>
          <b>Server database:</b> memories, to-dos, settings, YouTube statistics used to show changes over time, and the
          summaries and transcripts of your most recent 30 meetings. ULTRON saves memories automatically from your
          conversations and meetings, so they can include details taken from Google data that appeared in a reply.
        </li>
        <li>
          <b>Temporary desktop data:</b> commands for the optional desktop helper and their results pass through the server
          database.
        </li>
        <li>
          <b>Your device:</b> chat history, preferences and unposted reply drafts are kept in your browser’s local storage.
        </li>
        <li>
          Emails, calendar events and comments are fetched from Google when needed. ULTRON does not keep a copy of your
          mailbox or calendar. Raw meeting audio is not saved by ULTRON after it is transcribed.
        </li>
        <li>Server logs may record technical errors.</li>
      </ul>

      <h2>5. Who information is shared with</h2>
      <p>We share only what is needed to run a feature, with these service providers:</p>
      <ul>
        <li>
          <b>Google Gemini API:</b> your messages, relevant memories, shared images, meeting audio and the calendar, Gmail or
          YouTube content needed to answer you. Market notes also use Google Search.
        </li>
        <li>
          <b>ElevenLabs:</b> the text of replies and briefs, to turn it into speech. That text can include details from your
          Google data. Not used when voice replies are off.
        </li>
        <li>
          <b>Vercel</b> (hosting) and <b>Upstash</b> (database storage).
        </li>
        <li>
          <b>Aladhan:</b> the city, country, date and calculation settings, to get prayer times.
        </li>
        <li>
          <b>Your browser’s speech recognition service</b> (for example from Google or Apple) processes microphone audio when
          you use voice input.
        </li>
      </ul>
      <p>
        Each provider handles data under its own terms and may process it in other countries. We may also disclose
        information if the law requires it.
      </p>

      <h2>6. Google API Services: Limited Use</h2>
      <p>
        ULTRON’s use and transfer to any other app of information received from Google APIs adheres to the{" "}
        <ExternalLink href="https://developers.google.com/terms/api-services-user-data-policy">
          Google API Services User Data Policy
        </ExternalLink>
        , including the Limited Use requirements. In particular:
      </p>
      <ul>
        <li>Google user data is used only to provide the user-facing features described here.</li>
        <li>It is not sold, and not used or transferred for advertising, credit assessment or lending.</li>
        <li>It is not used to develop, improve or train generalised AI or machine learning models.</li>
        <li>
          People do not read it, unless you give permission for specific data, it is needed for security reasons, or the law
          requires it.
        </li>
      </ul>

      <h2>7. Security</h2>
      <p>
        Connections to the hosted app and to service providers use HTTPS. API keys stay on the server, and access is limited
        to approved accounts. No system is completely secure.
      </p>

      <h2>8. Keeping and deleting data</h2>
      <ul>
        <li>Delete memories, to-dos and meetings inside the app, and clear chat history in Settings.</li>
        <li>
          “Disconnect” in Settings signs you out and revokes ULTRON’s Google access. You can also revoke it at{" "}
          <ExternalLink href="https://myaccount.google.com/permissions">your Google Account permissions page</ExternalLink>.
        </li>
        <li>
          Signing out or revoking access does not erase saved data. To have all stored data deleted, email <ContactLink />.
        </li>
        <li>Saved data is kept until you delete it or ask us to. Only the latest 30 meetings are retained.</li>
      </ul>
      <p>Depending on where you live, you may also have rights to access or correct your data. Email us to use them.</p>

      <h2>9. Recording other people</h2>
      <p>Tell participants and get any consent the law requires before you record a meeting or point a camera at anyone.</p>

      <h2>10. Children</h2>
      <p>ULTRON is not intended for children under 13.</p>

      <h2>11. Changes</h2>
      <p>We will post changes on this page and update the date above.</p>

      <h2>12. Contact</h2>
      <p>
        Questions or deletion requests: <ContactLink />
      </p>
    </LegalPage>
  );
}

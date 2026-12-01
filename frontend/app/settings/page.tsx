"use client";

import { Check, Cpu, Download, KeyRound, LogIn, LogOut, Mic, ShieldCheck, Smartphone, Trash2, TriangleAlert, X } from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";
import { DesktopSettings } from "@/components/DesktopSettings";
import { FaithSettings } from "@/components/FaithSettings";
import { LegalLinks } from "@/components/LegalPage";
import { Badge, Button, PageHeader, Panel, SectionTitle, Toggle, cx } from "@/components/ui";
import { googleAuthUrl } from "@/lib/api";
import { clearChat, engine, updatePrefs } from "@/lib/assistant";
import type { RecognitionLang } from "@/lib/prefs";
import { refreshSession, session, signOut } from "@/lib/session";
import { useStore } from "@/lib/store";
import { toast } from "@/lib/toast";
import { player } from "@/lib/tts-player";

interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

const LANGS: { id: RecognitionLang; label: string }[] = [
  { id: "en-IN", label: "English + Hinglish (India)" },
  { id: "ur-PK", label: "Urdu (اردو) — Pakistan" },
  { id: "hi-IN", label: "Hindi (हिन्दी)" },
  { id: "en-US", label: "English (US)" },
  { id: "en-GB", label: "English (UK)" },
];

function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (notify) => {
      const mql = window.matchMedia(query);
      mql.addEventListener("change", notify);
      return () => mql.removeEventListener("change", notify);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}

function Row({ ok, label, hint }: { ok: boolean; label: string; hint?: string }) {
  return (
    <li className="flex items-start justify-between gap-3 py-2">
      <span>
        <span className="block text-sm text-text">{label}</span>
        {hint && <span className="block font-mono text-[11px] text-muted">{hint}</span>}
      </span>
      {ok ? <Check className="size-4 shrink-0 text-ok" /> : <X className="size-4 shrink-0 text-red" />}
    </li>
  );
}

export default function SettingsPage() {
  const { me, status } = useStore(session, (s) => s);
  const prefs = useStore(engine, (s) => s.prefs);
  const speech = useStore(engine, (s) => s.speechSupported);
  const [installEvent, setInstallEvent] = useState<InstallPromptEvent | null>(null);
  const standalone = useMediaQuery("(display-mode: standalone)");

  useEffect(() => {
    void refreshSession();
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setInstallEvent(e as InstallPromptEvent);
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    return () => window.removeEventListener("beforeinstallprompt", onPrompt);
  }, []);

  const grant = (perm: string) => window.location.assign(googleAuthUrl({ perm, returnTo: "/settings" }));
  const perms = me?.permissions;

  return (
    <div className="fade-in space-y-5">
      <PageHeader title="Settings" subtitle="Account, permissions, voice and system status." />

      <Panel edge className="p-4">
        <SectionTitle icon={<ShieldCheck className="size-3.5 text-cyan" />}>Google account</SectionTitle>
        {me?.authenticated && me.user ? (
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-3">
              {me.user.picture && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={me.user.picture} alt="" className="size-10 rounded-full border border-line-strong" referrerPolicy="no-referrer" />
              )}
              <div>
                <p className="text-sm text-text">{me.user.name}</p>
                <p className="font-mono text-xs text-muted">{me.user.email}</p>
              </div>
            </div>
            <div className="flex gap-2">
              <Button size="sm" icon={<LogOut className="size-3.5" />} onClick={() => void signOut(false)}>
                Sign out
              </Button>
              <Button
                size="sm"
                variant="danger"
                onClick={() => window.confirm("Sign out and revoke Ultron's Google access?") && void signOut(true)}
              >
                Disconnect
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-muted">Connect Google for Calendar and YouTube (read-only to start).</p>
            <Button variant="cyan" icon={<LogIn className="size-4" />} disabled={!me?.googleConfigured} onClick={() => window.location.assign(googleAuthUrl({ returnTo: "/settings" }))}>
              Connect Google
            </Button>
          </div>
        )}

        {me?.authenticated && perms && (
          <ul className="mt-4 divide-y divide-white/5 border-t border-line pt-2">
            {(
              [
                ["Read calendar", perms.calendarRead, "calendar_read"],
                ["Create calendar events", perms.calendarWrite, "calendar_write"],
                ["Read YouTube channel", perms.youtubeRead, "youtube_read"],
                ["Post approved comment replies", perms.youtubeWrite, "youtube_write"],
                ["Read Gmail", perms.gmailRead, "gmail_read"],
                ["Write Gmail drafts (never sends)", perms.gmailCompose, "gmail_compose"],
              ] as const
            ).map(([label, ok, perm]) => (
              <li key={perm} className="flex items-center justify-between gap-3 py-2.5">
                <span className="flex items-center gap-2 text-sm text-text">
                  <KeyRound className={cx("size-3.5", ok ? "text-ok" : "text-faint")} /> {label}
                </span>
                {ok ? (
                  <Badge tone="ok">Granted</Badge>
                ) : (
                  <Button size="sm" variant="cyan" onClick={() => grant(perm)}>
                    Grant
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <FaithSettings />

      <DesktopSettings />

      <Panel className="p-4">
        <SectionTitle icon={<Mic className="size-3.5 text-red" />}>Voice</SectionTitle>
        {!speech && (
          <p className="mb-3 flex items-start gap-2 rounded-lg border border-warn/40 bg-warn/10 px-3 py-2 text-xs text-text">
            <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-warn" />
            This browser has no speech recognition. Use Chrome or Edge on desktop/Android, or Safari on iPhone.
          </p>
        )}
        <label className="mb-2 block">
          <span className="mb-1 block text-sm text-text">Recognition language</span>
          <select
            value={prefs.lang}
            onChange={(e) => updatePrefs({ lang: e.target.value as RecognitionLang })}
            className="h-11 w-full rounded-xl border border-line-strong bg-black/60 px-3 text-sm text-text"
          >
            {LANGS.map((l) => (
              <option key={l.id} value={l.id}>
                {l.label}
              </option>
            ))}
          </select>
        </label>
        <div className="divide-y divide-white/5">
          <Toggle checked={prefs.wakeWord} onChange={(v) => updatePrefs({ wakeWord: v })} label="Wake word “Hey Ultron”" hint="Listens while the app is open and in front." />
          <Toggle checked={prefs.voiceReplies} onChange={(v) => updatePrefs({ voiceReplies: v })} label="Voice replies" hint="Ultron speaks with your ElevenLabs voice." />
          <Toggle checked={prefs.conversationMode} onChange={(v) => updatePrefs({ conversationMode: v })} label="Conversation mode" hint="After a spoken reply, listen for a follow-up without the wake word." />
          <Toggle checked={prefs.bargeIn} onChange={(v) => updatePrefs({ bargeIn: v })} label="Interrupt by talking" hint="Start speaking while Ultron talks to cut in. Works best with headphones." />
        </div>
        {player.usingFallback && (
          <p className="mt-2 text-xs text-warn">Using the browser voice: {player.fallbackReason}</p>
        )}
      </Panel>

      <Panel className="p-4">
        <SectionTitle icon={<Smartphone className="size-3.5 text-cyan" />}>Install on your phone</SectionTitle>
        {standalone ? (
          <p className="text-sm text-ok">Installed — you&apos;re running Ultron as an app.</p>
        ) : installEvent ? (
          <Button
            variant="cyan"
            icon={<Download className="size-4" />}
            onClick={async () => {
              await installEvent.prompt();
              const choice = await installEvent.userChoice;
              if (choice.outcome === "accepted") toast("Ultron installed.", "success");
              setInstallEvent(null);
            }}
          >
            Install Ultron
          </Button>
        ) : (
          <ul className="space-y-1 text-sm text-muted">
            <li>
              <b className="text-text">iPhone (Safari):</b> Share → Add to Home Screen.
            </li>
            <li>
              <b className="text-text">Android (Chrome):</b> ⋮ menu → Install app / Add to Home screen.
            </li>
          </ul>
        )}
      </Panel>

      <Panel className="p-4">
        <SectionTitle icon={<Cpu className="size-3.5 text-red" />}>System</SectionTitle>
        {status ? (
          <ul className="divide-y divide-white/5">
            <Row ok={status.gemini} label={`Gemini brain · ${status.model}`} hint={status.gemini ? undefined : "Set GEMINI_API_KEY"} />
            <Row ok={status.elevenlabs} label={`ElevenLabs voice · ${status.ttsModel}`} hint={status.elevenlabs ? undefined : "Set ELEVENLABS_API_KEY and ELEVENLABS_VOICE_ID"} />
            <Row ok={status.googleOAuth} label="Google OAuth" hint={status.googleOAuth ? undefined : "Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET"} />
            <Row ok={status.sessionSecret} label="Session encryption" hint={status.sessionSecret ? undefined : "Set SESSION_SECRET"} />
            <Row
              ok={status.storage !== "ephemeral"}
              label={`Memory storage · ${status.storage === "redis" ? "Upstash Redis" : status.storage === "file" ? "local file (dev)" : "temporary!"}`}
              hint={status.storage === "ephemeral" ? "Connect Upstash Redis in Vercel → Storage" : undefined}
            />
            <Row ok={!status.authRequired || status.allowlist} label={status.authRequired ? "Locked to ALLOWED_EMAILS" : "Open (local dev)"} hint={status.authRequired && !status.allowlist ? "Set ALLOWED_EMAILS" : undefined} />
          </ul>
        ) : (
          <p className="text-sm text-muted">Backend status unavailable.</p>
        )}
        <p className="mt-3 text-[11px] text-faint">API keys live only on the server (.env.local / Vercel env vars). This page only shows whether they are set.</p>
      </Panel>

      <Panel className="p-4">
        <SectionTitle>Data</SectionTitle>
        <Button
          variant="danger"
          icon={<Trash2 className="size-4" />}
          onClick={() => {
            if (window.confirm("Clear the chat history on this device? (Memories are kept.)")) {
              clearChat();
              toast("Chat cleared.", "success");
            }
          }}
        >
          Clear chat history
        </Button>
      </Panel>

      <LegalLinks />
    </div>
  );
}

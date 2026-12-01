"use client";

import { AudioLines, Brain, CirclePlay, House, LogIn, Settings, ShieldCheck, Sunrise, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { googleAuthUrl } from "@/lib/api";
import { engine, hydrate, resumePending, setNavigator } from "@/lib/assistant";
import { startReminders } from "@/lib/reminders";
import { LEGAL_PATHS } from "@/lib/legal";
import { refreshSession, session, signOut } from "@/lib/session";
import { useStore } from "@/lib/store";
import { toast, toasts } from "@/lib/toast";
import type { Phase } from "@/lib/types";
import { LegalLinks } from "./LegalPage";
import { Button, cx } from "./ui";

const NAV = [
  { href: "/", label: "Core", icon: House },
  { href: "/brief", label: "Brief", icon: Sunrise },
  { href: "/meeting", label: "Meeting", icon: AudioLines },
  { href: "/youtube", label: "YouTube", icon: CirclePlay },
  { href: "/memory", label: "Memory", icon: Brain },
];

const PHASE_LABEL: Record<Phase, string> = {
  inactive: "Standby",
  idle: "Online",
  wake: "Armed",
  listening: "Listening",
  thinking: "Processing",
  speaking: "Speaking",
};

const GOOGLE_MESSAGES: Record<string, [string, "success" | "error" | "info"]> = {
  connected: ["Google connected. Read-only access, Boss.", "success"],
  granted: ["Permission granted.", "success"],
  denied: ["Google permission was declined.", "info"],
  not_allowed: ["That Google account isn't on ALLOWED_EMAILS.", "error"],
  expired: ["Sign-in took too long. Try again.", "error"],
  error: ["Google sign-in failed. Check your OAuth settings.", "error"],
  not_configured: ["Google OAuth isn't configured yet (see Settings → System).", "error"],
};

function StatusPill() {
  const phase = useStore(engine, (s) => s.phase);
  const suspended = useStore(engine, (s) => s.suspended);
  const liveMode = useStore(engine, (s) => s.live);
  const active = phase === "listening" || phase === "speaking" || phase === "thinking";
  const tone = phase === "listening" || phase === "wake" ? "cyan" : active ? "red" : "muted";
  return (
    <span
      className={cx(
        "inline-flex items-center gap-2 rounded-full border px-3 py-1 font-mono text-[10px] uppercase tracking-[0.2em]",
        tone === "cyan" && "border-cyan/40 text-cyan",
        tone === "red" && "border-red/50 text-red",
        tone === "muted" && "border-line-strong text-muted",
      )}
      aria-live="polite"
    >
      <span
        className={cx(
          "size-1.5 rounded-full",
          tone === "cyan" && "bg-cyan shadow-[0_0_8px_var(--cyan)]",
          tone === "red" && "animate-pulse bg-red shadow-[0_0_8px_var(--red)]",
          tone === "muted" && "bg-muted",
        )}
      />
      {suspended ? "Meeting" : liveMode ? `Live · ${PHASE_LABEL[phase]}` : PHASE_LABEL[phase]}
    </span>
  );
}

function Toasts() {
  const items = useStore(toasts, (s) => s.items);
  return (
    <div className="pointer-events-none fixed inset-x-0 top-[calc(env(safe-area-inset-top)+64px)] z-50 flex flex-col items-center gap-2 px-4">
      {items.map((t) => (
        <div
          key={t.id}
          role="status"
          className={cx(
            "fade-in pointer-events-auto max-w-md rounded-xl border px-4 py-2.5 text-sm shadow-2xl backdrop-blur-xl",
            t.kind === "error" && "border-red/40 bg-[#1a0508]/90 text-text",
            t.kind === "success" && "border-cyan/40 bg-[#03151a]/90 text-text",
            t.kind === "info" && "border-line-strong bg-black/80 text-text",
          )}
        >
          {t.text}
        </div>
      ))}
    </div>
  );
}

function Gate({ children }: { children: ReactNode }) {
  const { me, loaded } = useStore(session, (s) => s);
  if (!loaded || !me) return <>{children}</>;
  if (me.authRequired && !me.authenticated) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-6 px-6 text-center">
        <div className="relative size-40 rounded-full bg-[radial-gradient(circle,rgba(255,48,70,0.9)_0%,rgba(255,48,70,0.25)_35%,transparent_70%)] shadow-[0_0_80px_rgba(255,48,70,0.4)]" />
        <div>
          <h1 className="font-display text-3xl font-semibold uppercase tracking-[0.35em] text-red glow-text">Ultron</h1>
          <p className="mt-3 max-w-sm text-sm text-muted">Identify yourself, Boss. Sign in with your Google account to wake me up.</p>
        </div>
        {me.googleConfigured ? (
          <Button variant="primary" size="lg" icon={<LogIn className="size-5" />} onClick={() => window.location.assign(googleAuthUrl({ returnTo: "/" }))}>
            Sign in with Google
          </Button>
        ) : (
          <p className="max-w-sm text-sm text-warn">
            Google OAuth isn&apos;t configured on the server. Set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and SESSION_SECRET.
          </p>
        )}
        <p className="flex items-center gap-1.5 text-xs text-faint">
          <ShieldCheck className="size-3.5" /> Read-only access first. Nothing is posted without your approval.
        </p>
        <LegalLinks />
      </div>
    );
  }
  if (me.authenticated && !me.allowed) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-4 px-6 text-center">
        <TriangleAlert className="size-10 text-red" />
        <h1 className="font-display text-xl uppercase tracking-[0.2em]">Access denied</h1>
        <p className="max-w-sm text-sm text-muted">
          {me.user?.email} isn&apos;t allowed to use this Ultron. Add it to <code className="text-cyan">ALLOWED_EMAILS</code> and redeploy.
        </p>
        <Button onClick={() => void signOut()}>Sign out</Button>
      </div>
    );
  }
  return <>{children}</>;
}

export function AppShell({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const me = useStore(session, (s) => s.me);
  const backendDown = useStore(session, (s) => s.backendDown);

  useEffect(() => {
    hydrate();
    setNavigator((path) => router.push(path));
  }, [router]);

  useEffect(() => startReminders(), []);

  useEffect(() => {
    void refreshSession();
    const onAuth = () => void refreshSession();
    window.addEventListener("ultron:auth-changed", onAuth);

    const params = new URLSearchParams(window.location.search);
    const google = params.get("google");
    if (google) {
      const [text, kind] = GOOGLE_MESSAGES[google] ?? GOOGLE_MESSAGES.error;
      toast(text, kind);
      const perm = params.get("perm");
      if (google === "granted" && perm) void resumePending(perm);
      params.delete("google");
      params.delete("perm");
      const qs = params.toString();
      window.history.replaceState(null, "", `${window.location.pathname}${qs ? `?${qs}` : ""}`);
    }

    if ("serviceWorker" in navigator && process.env.NODE_ENV === "production") {
      navigator.serviceWorker.register("/sw.js").catch(() => undefined);
    }
    return () => window.removeEventListener("ultron:auth-changed", onAuth);
  }, []);

  // Legal pages are public documents: no sign-in gate, header or navigation.
  if (LEGAL_PATHS.includes(pathname)) return <>{children}</>;

  return (
    <>
      <div className="hud-backdrop" aria-hidden="true" />
      <div className="relative z-10 mx-auto flex min-h-dvh w-full max-w-3xl flex-col">
        <header className="safe-top sticky top-0 z-30 border-b border-white/[0.04] bg-black/55 backdrop-blur-xl">
          <div className="flex h-14 items-center justify-between gap-3 px-4">
            <Link href="/" className="flex items-center gap-2.5" aria-label="Ultron home">
              <span className="relative inline-flex size-6 items-center justify-center">
                <span className="absolute inset-0 rounded-full border border-red/60 shadow-[0_0_12px_rgba(255,48,70,0.6)]" />
                <span className="size-2.5 rounded-full bg-red shadow-[0_0_10px_var(--red)]" />
              </span>
              <span className="font-display text-lg font-semibold tracking-[0.38em] text-red glow-text">ULTRON</span>
            </Link>
            <div className="flex items-center gap-2">
              <StatusPill />
              <Link
                href="/settings"
                aria-label="Settings"
                className={cx(
                  "inline-flex size-9 items-center justify-center overflow-hidden rounded-full border transition-colors",
                  pathname === "/settings" ? "border-cyan/60 text-cyan" : "border-line-strong text-muted hover:text-text",
                )}
              >
                {me?.user?.picture ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={me.user.picture} alt="" className="size-full object-cover" referrerPolicy="no-referrer" />
                ) : (
                  <Settings className="size-4" />
                )}
              </Link>
            </div>
          </div>
          {backendDown && (
            <div className="border-t border-red/30 bg-red-soft px-4 py-1.5 text-center text-xs text-text">
              Can&apos;t reach the Python backend. Run <code className="text-cyan">npm run dev</code> from the project root.
            </div>
          )}
        </header>

        <main className="flex flex-1 flex-col px-4 pb-[calc(7rem+env(safe-area-inset-bottom))] pt-4">
          <Gate>{children}</Gate>
        </main>

        <nav
          aria-label="Main"
          className="safe-bottom fixed inset-x-0 bottom-0 z-30 mx-auto w-full max-w-3xl px-3 pb-3"
        >
          <div className="mx-auto flex max-w-md items-center justify-between rounded-2xl border border-line bg-black/70 px-2 py-1.5 shadow-[0_-8px_40px_rgba(0,0,0,0.6)] backdrop-blur-xl">
            {NAV.map(({ href, label, icon: Icon }) => {
              const active = href === "/" ? pathname === "/" : pathname.startsWith(href);
              return (
                <Link
                  key={href}
                  href={href}
                  className={cx(
                    "flex min-w-14 flex-col items-center gap-0.5 rounded-xl px-2 py-1.5 text-[10px] font-medium uppercase tracking-wider transition-colors",
                    active ? "text-red" : "text-muted hover:text-text",
                  )}
                  aria-current={active ? "page" : undefined}
                >
                  <Icon className={cx("size-5", active && "drop-shadow-[0_0_6px_rgba(255,48,70,0.8)]")} />
                  {label}
                </Link>
              );
            })}
          </div>
        </nav>
      </div>
      <Toasts />
    </>
  );
}

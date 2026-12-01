import Link from "next/link";
import type { ReactNode } from "react";
import { LEGAL } from "@/lib/legal";

export function LegalLinks({ className = "" }: { className?: string }) {
  return (
    <nav aria-label="Legal" className={`flex items-center justify-center gap-4 text-xs text-muted ${className}`}>
      <Link href="/privacy" className="underline underline-offset-4 hover:text-text">
        Privacy Policy
      </Link>
      <Link href="/terms" className="underline underline-offset-4 hover:text-text">
        Terms and Conditions
      </Link>
    </nav>
  );
}

export function ExternalLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  );
}

export function ContactLink() {
  return <a href={`mailto:${LEGAL.contactEmail}`}>{LEGAL.contactEmail}</a>;
}

export function LegalPage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="mx-auto min-h-dvh w-full max-w-3xl px-5 pb-12 pt-[calc(env(safe-area-inset-top)+24px)]">
      <Link href="/" className="font-display text-lg font-semibold tracking-[0.38em] text-red glow-text">
        ULTRON
      </Link>
      <main className="mt-8">
        <h1 className="font-display text-2xl font-semibold uppercase tracking-[0.12em] text-text">{title}</h1>
        <p className="mt-2 font-mono text-xs text-muted">Last updated: {LEGAL.updated}</p>
        <article className="mt-6 text-sm leading-relaxed text-text/85 [&_a]:text-cyan [&_a]:underline [&_a]:underline-offset-2 [&_h2]:mb-2 [&_h2]:mt-8 [&_h2]:text-base [&_h2]:font-semibold [&_h2]:text-text [&_li]:mt-1.5 [&_p]:mt-3 [&_ul]:mt-3 [&_ul]:list-disc [&_ul]:pl-5">
          {children}
        </article>
      </main>
      <footer className="mt-12 border-t border-line pt-5">
        <LegalLinks />
      </footer>
    </div>
  );
}

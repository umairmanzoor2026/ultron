"use client";

import { LoaderCircle } from "lucide-react";
import type { ButtonHTMLAttributes, ReactNode } from "react";

export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(" ");
}

type Variant = "primary" | "ghost" | "cyan" | "danger";

const VARIANTS: Record<Variant, string> = {
  primary:
    "bg-red/90 text-white shadow-[0_0_24px_rgba(255,48,70,0.45)] hover:bg-red hover:shadow-[0_0_32px_rgba(255,48,70,0.65)]",
  ghost: "border border-line-strong bg-panel text-text hover:border-white/25 hover:bg-panel-strong",
  cyan: "border border-cyan/50 bg-cyan-soft text-cyan hover:bg-cyan/20 shadow-[0_0_18px_rgba(46,230,255,0.18)]",
  danger: "border border-red/40 bg-red-soft text-red hover:bg-red/25",
};

export function Button({
  variant = "ghost",
  size = "md",
  loading,
  icon,
  className,
  children,
  disabled,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: Variant;
  size?: "sm" | "md" | "lg";
  loading?: boolean;
  icon?: ReactNode;
}) {
  const sizes = { sm: "h-8 px-3 text-xs gap-1.5", md: "h-10 px-4 text-sm gap-2", lg: "h-12 px-6 text-base gap-2.5" };
  return (
    <button
      type="button"
      disabled={disabled || loading}
      className={cx(
        "inline-flex select-none items-center justify-center rounded-xl font-medium transition-all duration-200 active:scale-[0.97] disabled:pointer-events-none disabled:opacity-45",
        sizes[size],
        VARIANTS[variant],
        className,
      )}
      {...rest}
    >
      {loading ? <LoaderCircle className="size-4 animate-spin" /> : icon}
      {children}
    </button>
  );
}

export function IconButton({
  label,
  active,
  className,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; active?: boolean }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={active}
      className={cx(
        "inline-flex size-11 items-center justify-center rounded-full border transition-all duration-200 active:scale-95",
        active ? "border-cyan/60 bg-cyan-soft text-cyan cyan-ring" : "border-line-strong bg-panel text-muted hover:text-text",
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
}

export function Panel({ className, children, edge }: { className?: string; children: ReactNode; edge?: boolean }) {
  return <div className={cx("panel", edge && "panel-edge", className)}>{children}</div>;
}

export function SectionTitle({ icon, children, right }: { icon?: ReactNode; children: ReactNode; right?: ReactNode }) {
  return (
    <div className="mb-3 flex items-center justify-between gap-3">
      <h2 className="hud-label flex items-center gap-2 text-text/80">
        {icon}
        {children}
      </h2>
      {right}
    </div>
  );
}

export function Badge({ tone = "muted", children }: { tone?: "muted" | "red" | "cyan" | "ok" | "warn"; children: ReactNode }) {
  const tones = {
    muted: "border-line-strong text-muted",
    red: "border-red/40 text-red bg-red-soft",
    cyan: "border-cyan/40 text-cyan bg-cyan-soft",
    ok: "border-ok/40 text-ok bg-ok/10",
    warn: "border-warn/40 text-warn bg-warn/10",
  };
  return (
    <span className={cx("inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider", tones[tone])}>
      {children}
    </span>
  );
}

export function Spinner({ className }: { className?: string }) {
  return <LoaderCircle className={cx("size-4 animate-spin text-cyan", className)} />;
}

export function Toggle({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-4 py-2">
      <span>
        <span className="block text-sm text-text">{label}</span>
        {hint && <span className="block text-xs text-muted">{hint}</span>}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={cx(
          "relative h-6 w-11 shrink-0 rounded-full border transition-colors",
          checked ? "border-red/70 bg-red/40" : "border-line-strong bg-white/5",
        )}
      >
        <span
          className={cx(
            "absolute top-0.5 size-[18px] rounded-full transition-all",
            checked ? "left-[22px] bg-red shadow-[0_0_10px_rgba(255,48,70,0.9)]" : "left-0.5 bg-muted",
          )}
        />
      </button>
    </label>
  );
}

export function ErrorNote({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-red/30 bg-red-soft px-4 py-3 text-sm text-text sm:flex-row sm:items-center sm:justify-between">
      <span>{children}</span>
      {action}
    </div>
  );
}

export function PageHeader({ title, subtitle, right }: { title: string; subtitle?: string; right?: ReactNode }) {
  return (
    <div className="mb-5 flex items-end justify-between gap-3">
      <div>
        <h1 className="font-display text-2xl font-semibold uppercase tracking-[0.18em] text-text">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-muted">{subtitle}</p>}
      </div>
      {right}
    </div>
  );
}

export function formatNumber(n: number | null | undefined): string {
  if (n === null || n === undefined) return "—";
  return new Intl.NumberFormat(undefined, { notation: n >= 100_000 ? "compact" : "standard", maximumFractionDigits: 1 }).format(n);
}

export function signed(n: number | null | undefined): string {
  if (n === null || n === undefined) return "";
  const s = formatNumber(Math.abs(n));
  return n > 0 ? `+${s}` : n < 0 ? `−${s}` : "±0";
}

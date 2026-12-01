"use client";

import { Moon } from "lucide-react";
import type { PrayerInfo } from "@/lib/types";
import { cx } from "./ui";

const ORDER = ["Fajr", "Dhuhr", "Asr", "Maghrib", "Isha"] as const;

/** "15:22" -> "3:22 PM" in the viewer's locale. */
export function clock12(hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return hhmm;
  const d = new Date(2000, 0, 1, h, m);
  return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

export function inLabel(minutes: number): string {
  if (minutes < 1) return "now";
  if (minutes < 60) return `in ${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `in ${h}h ${m}m` : `in ${h}h`;
}

function prayerName(name: (typeof ORDER)[number], info: PrayerInfo): string {
  return name === "Dhuhr" && info.isFriday ? "Jumu'ah" : name;
}

export function PrayerTimes({ info, compact = false }: { info: PrayerInfo; compact?: boolean }) {
  return (
    <div className={cx("rounded-xl border border-ok/25 bg-ok/[0.04]", compact ? "px-3 py-2.5" : "p-4")}>
      <div className="flex items-start justify-between gap-3">
        <p className="hud-label flex items-center gap-1.5 text-[10px] text-ok">
          <Moon className="size-3.5" /> Namaz · {info.city}
        </p>
        <p className="text-right font-mono text-[11px] text-muted">{info.hijri.text}</p>
      </div>
      <p className="mt-1.5 text-sm text-text">
        Next: <span className="font-semibold text-ok">{info.next.name}</span> at {clock12(info.next.time)}{" "}
        <span className="text-muted">({inLabel(info.next.inMinutes)})</span>
      </p>
      <div className="mt-2.5 grid grid-cols-5 gap-1.5 text-center">
        {ORDER.map((name) => {
          const label = prayerName(name, info);
          const isNext = info.next.name === label;
          return (
            <div
              key={name}
              className={cx(
                "rounded-lg border px-1 py-1.5",
                isNext ? "border-ok/60 bg-ok/10 shadow-[0_0_12px_rgba(62,240,160,0.25)]" : "border-line bg-black/30",
              )}
            >
              <p className={cx("text-[10px] uppercase tracking-wider", isNext ? "text-ok" : "text-muted")}>{label}</p>
              <p className="font-mono text-[12px] text-text">{clock12(info.times[name])}</p>
            </div>
          );
        })}
      </div>
      {info.ramadan && (
        <p className="mt-2.5 rounded-lg border border-warn/30 bg-warn/10 px-2.5 py-1.5 text-xs text-text">
          Ramadan Mubarak — Sehri ends {clock12(info.imsak)} · Iftar {clock12(info.times.Maghrib)}
        </p>
      )}
      {!compact && (
        <p className="mt-2 text-[10px] text-faint">
          {info.method} · Asr: {info.school}
        </p>
      )}
    </div>
  );
}

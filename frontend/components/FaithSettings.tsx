"use client";

import { Moon } from "lucide-react";
import { useEffect, useState } from "react";
import { ApiError, api } from "@/lib/api";
import { toast } from "@/lib/toast";
import type { PrayerInfo } from "@/lib/types";
import { PrayerTimes } from "./PrayerTimes";
import { Button, Panel, SectionTitle, cx } from "./ui";

interface FaithForm {
  prayerCity: string;
  prayerCountry: string;
  prayerMethod: string;
  asrSchool: "hanafi" | "standard";
}

const EMPTY: FaithForm = { prayerCity: "", prayerCountry: "", prayerMethod: "auto", asrSchool: "hanafi" };

export function FaithSettings() {
  const [form, setForm] = useState<FaithForm>(EMPTY);
  const [methods, setMethods] = useState<Record<string, string>>({ auto: "Automatic (nearest authority)" });
  const [preview, setPreview] = useState<PrayerInfo | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    api<FaithForm>("/api/settings")
      .then((s) => {
        if (!alive) return;
        setForm({ prayerCity: s.prayerCity, prayerCountry: s.prayerCountry, prayerMethod: s.prayerMethod, asrSchool: s.asrSchool });
        if (s.prayerCity) api<PrayerInfo>("/api/prayer").then((p) => alive && setPreview(p)).catch(() => undefined);
      })
      .catch(() => undefined);
    api<{ methods: Record<string, string> }>("/api/prayer/methods")
      .then((m) => alive && setMethods(m.methods))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await api("/api/settings", { method: "PUT", body: form });
      if (form.prayerCity.trim()) {
        setPreview(await api<PrayerInfo>("/api/prayer"));
        toast("Namaz settings saved, Boss.", "success");
      } else {
        setPreview(null);
      }
    } catch (err) {
      setPreview(null);
      setError(err instanceof ApiError ? err.message : "Couldn't save.");
    } finally {
      setSaving(false);
    }
  };

  const input =
    "h-11 w-full rounded-xl border border-line-strong bg-black/60 px-3 text-sm text-text placeholder:text-faint focus:border-ok/50 focus:outline-none";

  return (
    <Panel className="p-4">
      <div id="faith" className="scroll-mt-24" />
      <SectionTitle icon={<Moon className="size-3.5 text-ok" />}>Faith & prayer</SectionTitle>
      <p className="mb-3 text-xs text-muted">
        Used for namaz times, the next-prayer reminder, the Hijri date and Ramadan Sehri/Iftar. Ultron also greets you
        with salaam and never suggests anything haram.
      </p>
      <div className="grid gap-2 sm:grid-cols-2">
        <input
          className={input}
          placeholder="City (e.g. Lahore)"
          aria-label="City"
          value={form.prayerCity}
          maxLength={60}
          onChange={(e) => setForm({ ...form, prayerCity: e.target.value })}
        />
        <input
          className={input}
          placeholder="Country (e.g. Pakistan)"
          aria-label="Country"
          value={form.prayerCountry}
          maxLength={60}
          onChange={(e) => setForm({ ...form, prayerCountry: e.target.value })}
        />
      </div>
      <label className="mt-2 block">
        <span className="mb-1 block text-sm text-text">Calculation method</span>
        <select className={input} value={form.prayerMethod} onChange={(e) => setForm({ ...form, prayerMethod: e.target.value })}>
          {Object.entries(methods).map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <div className="mt-3">
        <span className="mb-1 block text-sm text-text">Asr time</span>
        <div className="flex gap-2" role="radiogroup" aria-label="Asr juristic method">
          {(
            [
              ["hanafi", "Hanafi"],
              ["standard", "Shafi'i / Maliki / Hanbali"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={form.asrSchool === id}
              onClick={() => setForm({ ...form, asrSchool: id })}
              className={cx(
                "flex-1 rounded-xl border px-3 py-2 text-sm transition-colors",
                form.asrSchool === id ? "border-ok/60 bg-ok/10 text-text" : "border-line-strong text-muted hover:text-text",
              )}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <Button variant="cyan" className="mt-4" loading={saving} onClick={() => void save()}>
        Save
      </Button>
      {error && <p className="mt-3 text-sm text-red">{error}</p>}
      {preview && (
        <div className="mt-4">
          <PrayerTimes info={preview} />
        </div>
      )}
    </Panel>
  );
}

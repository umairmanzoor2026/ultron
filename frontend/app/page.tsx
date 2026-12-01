"use client";

import { AudioLines, CalendarDays, CirclePlay, Ear, EarOff, Mic, Moon, SendHorizontal, Square, Sunrise, Trash2, Volume2, VolumeX } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { ChatList } from "@/components/Chat";
import { clock12, inLabel } from "@/components/PrayerTimes";
import { UltronCore } from "@/components/UltronCore";
import { VisionControls } from "@/components/VisionControls";
import { IconButton, cx } from "@/components/ui";
import { api } from "@/lib/api";
import { clearChat, corePressed, engine, micPressed, send, toggleLive, updatePrefs } from "@/lib/assistant";
import { useStore } from "@/lib/store";
import type { Phase, PrayerInfo } from "@/lib/types";

function caption(phase: Phase, interim: string, speech: boolean): string {
  switch (phase) {
    case "inactive":
      return "Tap the core to wake Ultron";
    case "idle":
      return speech ? "Tap the mic and speak, Boss" : "Type below — this browser has no voice input";
    case "wake":
      return "Say “Hey Ultron”";
    case "listening":
      return interim || "Listening…";
    case "thinking":
      return "Processing…";
    case "speaking":
      return "Speaking — tap to interrupt";
  }
}

function MicButton() {
  const phase = useStore(engine, (s) => s.phase);
  const live = phase === "listening";
  const busy = phase === "speaking" || phase === "thinking";
  return (
    <button
      type="button"
      onClick={() => void micPressed()}
      data-live={live}
      aria-label={live ? "Stop listening" : busy ? "Stop Ultron" : "Talk to Ultron"}
      className={cx(
        "mic-ring relative inline-flex size-[76px] items-center justify-center rounded-full transition-transform duration-200 active:scale-95",
        live ? "bg-red text-white" : "bg-[radial-gradient(circle_at_30%_30%,#3a0a12,#0b0002)] text-red",
      )}
    >
      {busy ? <Square className="size-7 fill-current" /> : <Mic className="size-8" strokeWidth={2.2} />}
    </button>
  );
}

function NextPrayerChip() {
  const router = useRouter();
  const [info, setInfo] = useState<PrayerInfo | null>(null);
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    let alive = true;
    const load = () =>
      api<PrayerInfo & { configured: boolean }>("/api/prayer")
        .then((p) => {
          if (!alive) return;
          setMissing(!p.configured);
          setInfo(p.configured ? p : null);
        })
        .catch(() => undefined);
    void load();
    const timer = window.setInterval(load, 5 * 60_000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, []);

  if (missing) {
    return (
      <button
        type="button"
        onClick={() => router.push("/settings#faith")}
        className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-ok/30 bg-ok/[0.06] px-3 py-1.5 text-xs text-ok"
      >
        <Moon className="size-3.5" /> Set namaz city
      </button>
    );
  }
  if (!info) return null;
  return (
    <button
      type="button"
      onClick={() => void send("Aaj ki namaz ke times batao", "text")}
      className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-ok/40 bg-ok/[0.08] px-3 py-1.5 text-xs text-text"
      title={info.hijri.text}
    >
      <Moon className="size-3.5 text-ok" />
      {info.next.name} {clock12(info.next.time)} <span className="text-muted">· {inLabel(info.next.inMinutes)}</span>
    </button>
  );
}

function LiveButton() {
  const live = useStore(engine, (s) => s.live);
  return (
    <button
      type="button"
      onClick={toggleLive}
      aria-pressed={live}
      className={cx(
        "inline-flex items-center gap-2 rounded-full border px-4 py-1.5 font-display text-[11px] uppercase tracking-[0.25em] transition-all",
        live
          ? "border-red bg-red/20 text-red shadow-[0_0_20px_rgba(255,48,70,0.5)]"
          : "border-line-strong text-muted hover:border-red/50 hover:text-text",
      )}
    >
      <span className={cx("size-2 rounded-full", live ? "animate-pulse bg-red" : "bg-muted")} />
      {live ? "Live — say “bas” to stop" : "Go live"}
    </button>
  );
}

function Composer() {
  const [text, setText] = useState("");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const value = text.trim();
    if (!value) return;
    setText("");
    void send(value, "text");
  };
  return (
    <form onSubmit={submit} className="flex items-center gap-2 rounded-2xl border border-line bg-black/60 p-1.5 pl-4 backdrop-blur-xl focus-within:border-red/50">
      <input
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="Type to Ultron…  (English / Hinglish)"
        aria-label="Message Ultron"
        enterKeyHint="send"
        autoComplete="off"
        className="min-w-0 flex-1 bg-transparent py-2 text-text placeholder:text-faint focus:outline-none"
      />
      <button
        type="submit"
        aria-label="Send"
        disabled={!text.trim()}
        className="inline-flex size-10 items-center justify-center rounded-xl bg-red/90 text-white transition-all hover:bg-red disabled:bg-white/5 disabled:text-faint"
      >
        <SendHorizontal className="size-5" />
      </button>
    </form>
  );
}

export default function Home() {
  const router = useRouter();
  const phase = useStore(engine, (s) => s.phase);
  const interim = useStore(engine, (s) => s.interim);
  const notice = useStore(engine, (s) => s.notice);
  const prefs = useStore(engine, (s) => s.prefs);
  const speech = useStore(engine, (s) => s.speechSupported);
  const hasMessages = useStore(engine, (s) => s.messages.length > 0);

  const coreLabel =
    phase === "inactive" ? "Activate Ultron" : phase === "speaking" || phase === "thinking" ? "Interrupt Ultron" : "Talk to Ultron";

  const chips = [
    { label: "Morning brief", icon: Sunrise, run: () => router.push("/brief?go=1") },
    { label: "Today's schedule", icon: CalendarDays, run: () => void send("What's on my calendar today?", "text") },
    { label: "Channel stats", icon: CirclePlay, run: () => void send("How is my YouTube channel doing?", "text") },
    { label: "Meeting mode", icon: AudioLines, run: () => router.push("/meeting") },
  ];

  return (
    <div className="flex h-[calc(100dvh-56px-env(safe-area-inset-top)-16px-7rem-env(safe-area-inset-bottom))] min-h-[520px] flex-col">
      <section className="flex flex-none flex-col items-center">
        <div className="relative">
          <UltronCore onPress={() => void corePressed()} label={coreLabel} compact={hasMessages} />
          {phase === "inactive" && (
            <span className="pointer-events-none absolute inset-x-0 bottom-[14%] text-center font-display text-[10px] uppercase tracking-[0.4em] text-white/70">
              Tap to activate
            </span>
          )}
        </div>

        <p
          className={cx(
            "mt-1 line-clamp-2 max-w-md px-4 text-center text-sm",
            hasMessages ? "min-h-5" : "min-h-10",
            phase === "listening" && interim ? "text-text" : "text-muted",
            phase === "listening" && "text-cyan",
          )}
          aria-live="polite"
        >
          {notice && phase !== "listening" ? <span className="text-warn">{notice}</span> : caption(phase, interim, speech)}
        </p>

        <div className="mt-2 flex items-center gap-6">
          <IconButton
            label={prefs.wakeWord ? "Wake word on (Hey Ultron)" : "Wake word off"}
            active={prefs.wakeWord}
            onClick={() => updatePrefs({ wakeWord: !prefs.wakeWord })}
          >
            {prefs.wakeWord ? <Ear className="size-5" /> : <EarOff className="size-5" />}
          </IconButton>
          <MicButton />
          <IconButton
            label={prefs.voiceReplies ? "Voice replies on" : "Voice replies muted"}
            active={prefs.voiceReplies}
            onClick={() => updatePrefs({ voiceReplies: !prefs.voiceReplies })}
          >
            {prefs.voiceReplies ? <Volume2 className="size-5" /> : <VolumeX className="size-5" />}
          </IconButton>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
          <LiveButton />
          <VisionControls />
        </div>

        <div className="scrollbar-thin -mx-4 mt-4 flex w-[calc(100%+2rem)] gap-2 overflow-x-auto px-4 pb-1">
          <NextPrayerChip />
          {chips.map(({ label, icon: Icon, run }) => (
            <button
              key={label}
              type="button"
              onClick={run}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-line-strong bg-panel px-3 py-1.5 text-xs text-muted transition-colors hover:border-red/40 hover:text-text"
            >
              <Icon className="size-3.5 text-red" />
              {label}
            </button>
          ))}
          {hasMessages && (
            <button
              type="button"
              onClick={clearChat}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-line px-3 py-1.5 text-xs text-faint hover:text-red"
            >
              <Trash2 className="size-3.5" /> Clear
            </button>
          )}
        </div>
      </section>

      <section className="scrollbar-thin mt-3 min-h-0 flex-1 overflow-y-auto pr-1">
        <ChatList />
      </section>

      <div className="mt-3 flex-none">
        <Composer />
      </div>
    </div>
  );
}

"use client";

import {
  Brain,
  CalendarCheck,
  CalendarDays,
  CirclePlay,
  ExternalLink,
  Eye,
  KeyRound,
  LogIn,
  Mail,
  Mic,
  Monitor,
  TriangleAlert,
  Undo2,
  Video,
} from "lucide-react";
import { useEffect, useRef } from "react";
import { googleAuthUrl } from "@/lib/api";
import { approveDesktop, engine, formatEventTime, requestPermission, undoEvent } from "@/lib/assistant";
import { useStore } from "@/lib/store";
import type { CalendarEvent, Card, ChatMessage } from "@/lib/types";
import { PrayerTimes } from "./PrayerTimes";
import { RichText } from "./RichText";
import { Button, cx, formatNumber, signed } from "./ui";

function EventRow({ event }: { event: CalendarEvent }) {
  return (
    <li className="flex items-start justify-between gap-3 py-2">
      <div className="min-w-0">
        <p className="truncate text-sm text-text">{event.title}</p>
        <p className="font-mono text-[11px] text-muted">{formatEventTime(event)}</p>
      </div>
      {(event.meetLink || event.htmlLink) && (
        <a
          href={event.meetLink || event.htmlLink || "#"}
          target="_blank"
          rel="noreferrer"
          className="shrink-0 rounded-lg border border-line-strong p-1.5 text-muted hover:text-cyan"
          aria-label={event.meetLink ? "Join meeting" : "Open in Google Calendar"}
        >
          {event.meetLink ? <Video className="size-3.5" /> : <ExternalLink className="size-3.5" />}
        </a>
      )}
    </li>
  );
}

function CardView({ card, message }: { card: Card; message: ChatMessage }) {
  switch (card.kind) {
    case "prayer":
      return <PrayerTimes info={card.prayer} compact />;
    case "emails":
      return (
        <div className="rounded-xl border border-line bg-black/40 px-3 py-2">
          <p className="hud-label flex items-center gap-1.5 text-[10px]">
            <Mail className="size-3.5 text-cyan" /> Gmail · {card.emails.length} email{card.emails.length === 1 ? "" : "s"}
          </p>
          {card.emails.length ? (
            <ul className="divide-y divide-white/5">
              {card.emails.slice(0, 8).map((e) => (
                <li key={e.id} className="py-2">
                  <a href={e.link} target="_blank" rel="noreferrer" className="block hover:opacity-80">
                    <p className={cx("truncate text-sm", e.unread ? "font-semibold text-text" : "text-text/80")}>{e.subject}</p>
                    <p className="truncate text-[11px] text-muted">
                      {e.from.replace(/<.*>/, "").trim()} — {e.snippet}
                    </p>
                  </a>
                </li>
              ))}
            </ul>
          ) : (
            <p className="py-2 text-sm text-muted">No matching emails.</p>
          )}
        </div>
      );
    case "gmail_draft":
      return (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-cyan/40 bg-cyan-soft px-3 py-2.5">
          <div className="min-w-0">
            <p className="hud-label flex items-center gap-1.5 text-[10px] text-cyan">
              <Mail className="size-3.5" /> Draft saved — not sent
            </p>
            <p className="truncate text-sm text-text">{card.draft.subject}</p>
            <p className="truncate font-mono text-[11px] text-muted">to {card.draft.to}</p>
          </div>
          <a href={card.draft.link} target="_blank" rel="noreferrer" className="shrink-0 rounded-lg border border-line-strong px-2.5 py-1 text-xs text-text hover:border-cyan/50">
            Review in Gmail
          </a>
        </div>
      );
    case "desktop_approval": {
      const state = card.state ?? "pending";
      return (
        <div className="rounded-xl border border-warn/40 bg-warn/[0.06] px-3 py-2.5">
          <p className="hud-label flex items-center gap-1.5 text-[10px] text-warn">
            <Monitor className="size-3.5" /> Action on your Mac
          </p>
          <p className="mt-1 break-words text-sm text-text">{card.summary}</p>
          {state === "pending" ? (
            <div className="mt-2 flex gap-2">
              <Button size="sm" variant="primary" onClick={() => void approveDesktop(message.id, card.task, true)}>
                Approve
              </Button>
              <Button size="sm" onClick={() => void approveDesktop(message.id, card.task, false)}>
                Deny
              </Button>
            </div>
          ) : (
            <p className={cx("mt-1 text-xs", state === "done" ? "text-ok" : state === "running" ? "text-cyan dot-pulse" : "text-muted")}>
              {state === "running" ? "Running" : state === "denied" ? "Denied — nothing was done." : card.result}
            </p>
          )}
        </div>
      );
    }
    case "calendar_events":
      return (
        <div className="rounded-xl border border-line bg-black/40 px-3 py-2">
          <p className="hud-label flex items-center gap-1.5 text-[10px]">
            <CalendarDays className="size-3.5 text-cyan" /> {card.days > 1 ? `Next ${card.days} days` : "Schedule"}
          </p>
          {card.events.length ? (
            <ul className="divide-y divide-white/5">
              {card.events.slice(0, 8).map((e) => (
                <EventRow key={e.id} event={e} />
              ))}
            </ul>
          ) : (
            <p className="py-2 text-sm text-muted">Nothing scheduled.</p>
          )}
        </div>
      );
    case "calendar_created":
      return (
        <div className={cx("flex items-center justify-between gap-3 rounded-xl border px-3 py-2.5", card.undone ? "border-line opacity-60" : "border-cyan/40 bg-cyan-soft")}>
          <div className="flex min-w-0 items-center gap-2.5">
            <CalendarCheck className="size-5 shrink-0 text-cyan" />
            <div className="min-w-0">
              <p className={cx("truncate text-sm text-text", card.undone && "line-through")}>{card.event.title}</p>
              <p className="font-mono text-[11px] text-muted">{card.undone ? "Removed" : formatEventTime(card.event)}</p>
            </div>
          </div>
          {!card.undone && (
            <div className="flex shrink-0 gap-1.5">
              {card.event.htmlLink && (
                <a href={card.event.htmlLink} target="_blank" rel="noreferrer" className="rounded-lg border border-line-strong p-1.5 text-muted hover:text-text" aria-label="Open in Google Calendar">
                  <ExternalLink className="size-3.5" />
                </a>
              )}
              <button
                type="button"
                onClick={() => void undoEvent(message.id, card.event.id)}
                className="inline-flex items-center gap-1 rounded-lg border border-line-strong px-2 py-1 text-xs text-muted hover:text-red"
              >
                <Undo2 className="size-3.5" /> Undo
              </button>
            </div>
          )}
        </div>
      );
    case "permission":
      return (
        <div className="flex flex-col gap-2 rounded-xl border border-warn/40 bg-warn/10 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between">
          <p className="flex items-center gap-2 text-sm text-text">
            <KeyRound className="size-4 text-warn" /> Allow Ultron to {card.label}?
          </p>
          <Button size="sm" variant="cyan" onClick={() => requestPermission(card.permission, card.pending)}>
            Grant access
          </Button>
        </div>
      );
    case "connect_google":
      return (
        <div className="flex flex-col gap-2 rounded-xl border border-cyan/30 bg-cyan-soft px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-text">{card.message ?? "Connect Google to use your calendar and YouTube."}</p>
          <Button size="sm" variant="cyan" icon={<LogIn className="size-3.5" />} onClick={() => window.location.assign(googleAuthUrl({ returnTo: "/" }))}>
            Connect Google
          </Button>
        </div>
      );
    case "youtube":
      return (
        <div className="rounded-xl border border-line bg-black/40 px-3 py-2.5">
          <p className="hud-label flex items-center gap-1.5 text-[10px]">
            <CirclePlay className="size-3.5 text-red" /> {card.channel.title}
          </p>
          <div className="mt-2 grid grid-cols-3 gap-2 text-center">
            {(
              [
                ["Subs", card.channel.subscribers, card.delta?.subscribers],
                ["Views", card.channel.views, card.delta?.views],
                ["Videos", card.channel.videos, card.delta?.videos],
              ] as const
            ).map(([label, value, delta]) => (
              <div key={label} className="rounded-lg bg-white/[0.03] py-1.5">
                <p className="font-mono text-base text-text">{formatNumber(value)}</p>
                <p className="text-[10px] uppercase tracking-wider text-muted">
                  {label} {delta ? <span className={delta > 0 ? "text-ok" : "text-red"}>{signed(delta)}</span> : null}
                </p>
              </div>
            ))}
          </div>
        </div>
      );
    case "sources":
      return (
        <div className="flex flex-wrap gap-1.5">
          {card.sources.slice(0, 5).map((s) => (
            <a
              key={s.url}
              href={s.url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex max-w-[12rem] items-center gap-1 truncate rounded-full border border-line-strong px-2.5 py-1 text-[11px] text-muted hover:border-cyan/40 hover:text-cyan"
            >
              <ExternalLink className="size-3 shrink-0" />
              <span className="truncate">{s.title}</span>
            </a>
          ))}
        </div>
      );
    case "memory": {
      const items = [
        ...card.added.map((t) => ["+", t] as const),
        ...card.updated.map((t) => ["~", t] as const),
        ...card.removed.map((t) => ["−", t] as const),
      ];
      return (
        <div className="flex items-start gap-2 rounded-lg border border-dashed border-cyan/25 px-2.5 py-1.5 text-[11px] text-muted">
          <Brain className="mt-0.5 size-3.5 shrink-0 text-cyan" />
          <div className="space-y-0.5">
            {items.slice(0, 4).map(([sign, text], i) => (
              <p key={i}>
                <span className="font-mono text-cyan">{sign}</span> {text}
              </p>
            ))}
          </div>
        </div>
      );
    }
  }
}

function MessageItem({ message }: { message: ChatMessage }) {
  if (message.role === "user") {
    return (
      <div className="fade-in flex justify-end">
        <div className="max-w-[85%] rounded-2xl rounded-br-md border border-cyan/20 bg-cyan/[0.07] px-3.5 py-2 text-[15px] text-text">
          {message.inputMode === "voice" && <Mic className="mr-1.5 inline size-3.5 -translate-y-px text-cyan/70" />}
          {message.sight && (
            <span className="mr-1.5 inline-flex -translate-y-px items-center gap-1 rounded-full border border-cyan/30 px-1.5 text-[10px] uppercase tracking-wider text-cyan/80">
              <Eye className="size-3" /> {message.sight}
            </span>
          )}
          {message.content}
        </div>
      </div>
    );
  }
  const streaming = message.status === "streaming";
  return (
    <div className="fade-in flex gap-2.5">
      <span className="mt-1 inline-flex size-6 shrink-0 items-center justify-center rounded-full border border-red/50 bg-red-soft shadow-[0_0_10px_rgba(255,48,70,0.35)]">
        <span className="size-2 rounded-full bg-red" />
      </span>
      <div className="min-w-0 max-w-[88%] flex-1 space-y-2">
        {(message.content || (streaming && !message.tool)) && (
          <div className={cx("space-y-2 text-[15px] text-text/95", streaming && "caret")}>
            {message.content ? <RichText text={message.content} /> : <span className="text-muted dot-pulse">Thinking</span>}
          </div>
        )}
        {message.tool && <p className="font-mono text-[11px] uppercase tracking-wider text-cyan dot-pulse">› {message.tool}</p>}
        {message.cards?.map((card, i) => <CardView key={i} card={card} message={message} />)}
        {message.status === "error" && (
          <p className="flex items-start gap-1.5 text-sm text-red">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" /> {message.error}
          </p>
        )}
      </div>
    </div>
  );
}

export function ChatList() {
  const messages = useStore(engine, (s) => s.messages);
  const endRef = useRef<HTMLDivElement>(null);
  const last = messages[messages.length - 1];
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages.length, last?.content, last?.cards?.length, last?.tool]);

  if (!messages.length) return null;
  return (
    <div className="space-y-4 pb-2" aria-live="polite">
      {messages.map((m) => (
        <MessageItem key={m.id} message={m} />
      ))}
      <div ref={endRef} />
    </div>
  );
}

"use client";

import { AudioLines, Brain, ChevronDown, CircleStop, ListChecks, Mic, RefreshCw, Trash2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Badge, Button, ErrorNote, PageHeader, Panel, SectionTitle, Spinner, cx } from "@/components/ui";
import { ApiError, api } from "@/lib/api";
import { cancelMeeting, meeting, resetMeeting, retrySegment, startMeeting, stopMeeting, summarize, type MeetingResult } from "@/lib/meeting";
import { useStore } from "@/lib/store";
import { toast } from "@/lib/toast";

function clock(total: number): string {
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return `${h ? `${h}:` : ""}${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function Level({ value }: { value: number }) {
  return (
    <div className="flex h-10 items-end justify-center gap-1" aria-hidden="true">
      {Array.from({ length: 24 }, (_, i) => {
        const center = 1 - Math.abs(i - 11.5) / 12;
        const h = Math.max(0.08, Math.min(1, value * (0.6 + center) * (0.75 + 0.25 * Math.sin(i * 1.7))));
        return <span key={i} className="w-1.5 rounded-full bg-red/80 shadow-[0_0_6px_rgba(255,48,70,0.6)] transition-[height] duration-100" style={{ height: `${h * 100}%` }} />;
      })}
    </div>
  );
}

function Summary({ m }: { m: MeetingResult }) {
  return (
    <div className="space-y-4">
      <div>
        <p className="font-display text-lg uppercase tracking-wider text-text">{m.title}</p>
        <p className="font-mono text-xs text-muted">
          {m.date} · {Math.max(1, Math.round(m.durationSec / 60))} min
        </p>
      </div>
      <p className="text-[15px] leading-relaxed text-text/95">{m.summary}</p>
      {m.keyPoints.length > 0 && (
        <div>
          <p className="hud-label mb-1.5">Key points</p>
          <ul className="list-disc space-y-1 pl-5 text-sm text-text/90 marker:text-red">
            {m.keyPoints.map((k, i) => (
              <li key={i}>{k}</li>
            ))}
          </ul>
        </div>
      )}
      {m.decisions.length > 0 && (
        <div>
          <p className="hud-label mb-1.5">Decisions</p>
          <ul className="list-disc space-y-1 pl-5 text-sm text-text/90 marker:text-cyan">
            {m.decisions.map((k, i) => (
              <li key={i}>{k}</li>
            ))}
          </ul>
        </div>
      )}
      <div>
        <p className="hud-label mb-1.5 flex items-center gap-1.5">
          <ListChecks className="size-3.5 text-red" /> Action items
        </p>
        {m.actionItems.length ? (
          <ul className="space-y-1.5">
            {m.actionItems.map((a, i) => (
              <li key={i} className="flex items-start gap-2 rounded-lg border border-line bg-black/30 px-3 py-2 text-sm">
                <span className="mt-1 size-3 shrink-0 rounded-sm border border-red/60" />
                <span className="flex-1 text-text">{a.task}</span>
                <span className="shrink-0 text-right font-mono text-[11px] text-muted">
                  {a.owner}
                  {a.due ? <br /> : null}
                  {a.due}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted">No action items.</p>
        )}
      </div>
    </div>
  );
}

export default function MeetingPage() {
  const state = useStore(meeting, (s) => s);
  const [title, setTitle] = useState("");
  const [history, setHistory] = useState<MeetingResult[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  const resultId = state.result?.id;
  useEffect(() => {
    let alive = true;
    api<{ meetings: MeetingResult[] }>("/api/meeting")
      .then((res) => alive && setHistory(res.meetings))
      .catch((err) => {
        if (!alive) return;
        setHistory([]);
        if (err instanceof ApiError && err.status !== 401) toast(err.message, "error");
      });
    return () => {
      alive = false;
    };
  }, [resultId]);

  const remove = async (id: string) => {
    if (!window.confirm("Delete this meeting summary? (The memory note stays — delete it from Memory if you want.)")) return;
    try {
      await api(`/api/meeting/${id}`, { method: "DELETE" });
      setHistory((h) => (h ?? []).filter((m) => m.id !== id));
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Couldn't delete.", "error");
    }
  };

  const transcript = state.segments
    .slice()
    .sort((a, b) => a.index - b.index)
    .map((s) => s.text)
    .filter(Boolean)
    .join("\n");
  const recording = state.status === "recording";
  const failed = state.segments.filter((s) => s.status === "failed");

  return (
    <div className="fade-in">
      <PageHeader title="Meeting Mode" subtitle="Ultron listens, transcribes every minute, then writes the summary and action items." />

      {(state.status === "idle" || state.status === "starting") && (
        <Panel edge className="p-5">
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Meeting name (optional)"
            maxLength={120}
            className="mb-4 h-11 w-full rounded-xl border border-line-strong bg-black/50 px-3 text-text placeholder:text-faint focus:border-red/50 focus:outline-none"
          />
          <Button variant="primary" size="lg" className="w-full" icon={<Mic className="size-5" />} loading={state.status === "starting"} onClick={() => void startMeeting(title.trim())}>
            Start listening
          </Button>
          <ul className="mt-4 space-y-1.5 text-xs text-muted">
            <li>• Put the call on speaker and keep this device close to it.</li>
            <li>• The screen stays awake while recording. Keep Ultron open in front.</li>
            <li>• Let everyone know the meeting is being recorded.</li>
          </ul>
        </Panel>
      )}

      {recording && (
        <Panel edge className="p-5 text-center">
          <Badge tone="red">● Recording</Badge>
          <p className="mt-3 font-mono text-4xl tracking-wider text-text">{clock(state.elapsed)}</p>
          <div className="my-4">
            <Level value={state.level} />
          </div>
          <p className="mb-4 text-xs text-muted">
            {state.segments.length} segment{state.segments.length === 1 ? "" : "s"} sent · {state.segments.filter((s) => s.status === "uploading").length} transcribing
          </p>
          <div className="flex gap-2">
            <Button className="flex-1" icon={<X className="size-4" />} onClick={() => window.confirm("Discard this recording?") && cancelMeeting()}>
              Discard
            </Button>
            <Button variant="primary" className="flex-[2]" icon={<CircleStop className="size-4" />} onClick={() => void stopMeeting()}>
              Stop & summarise
            </Button>
          </div>
        </Panel>
      )}

      {(state.status === "finishing" || state.status === "summarizing") && (
        <Panel className="flex flex-col items-center gap-3 p-8 text-center">
          <Spinner className="size-7" />
          <p className="text-sm text-muted">{state.status === "finishing" ? "Transcribing the last segment…" : "Writing the summary and action items…"}</p>
        </Panel>
      )}

      {state.status === "error" && (
        <div className="space-y-3">
          <ErrorNote>{state.error}</ErrorNote>
          <div className="flex flex-wrap gap-2">
            {failed.map((s) => (
              <Button key={s.index} size="sm" icon={<RefreshCw className="size-3.5" />} onClick={() => void retrySegment(s.index)}>
                Retry segment {s.index + 1}
              </Button>
            ))}
            {transcript.length > 20 && (
              <Button size="sm" variant="cyan" onClick={() => void summarize()}>
                Summarise what we have
              </Button>
            )}
            <Button size="sm" onClick={resetMeeting}>
              Start over
            </Button>
          </div>
        </div>
      )}

      {state.status === "done" && state.result && (
        <Panel edge className="p-5">
          <div className="mb-4 flex items-center justify-between gap-2">
            <Badge tone="ok">
              <Brain className="size-3" /> Saved to memory
            </Badge>
            <Button size="sm" onClick={resetMeeting}>
              New meeting
            </Button>
          </div>
          <Summary m={state.result} />
        </Panel>
      )}

      {transcript && state.status !== "done" && (
        <Panel className="mt-4 p-4">
          <SectionTitle icon={<AudioLines className="size-3.5 text-cyan" />}>Live transcript</SectionTitle>
          <p className="scrollbar-thin max-h-64 overflow-y-auto whitespace-pre-line text-sm text-text/85">{transcript}</p>
        </Panel>
      )}

      <section className="mt-8">
        <SectionTitle>Past meetings</SectionTitle>
        {!history ? (
          <Spinner />
        ) : history.length === 0 ? (
          <p className="text-sm text-faint">No meetings yet.</p>
        ) : (
          <ul className="space-y-2">
            {history.map((m) => (
              <li key={m.id} className="panel">
                <button type="button" onClick={() => setOpen(open === m.id ? null : m.id)} className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left">
                  <span className="min-w-0">
                    <span className="block truncate text-sm text-text">{m.title}</span>
                    <span className="font-mono text-[11px] text-muted">
                      {m.date} · {m.actionItems.length} action item{m.actionItems.length === 1 ? "" : "s"}
                    </span>
                  </span>
                  <ChevronDown className={cx("size-4 shrink-0 text-muted transition-transform", open === m.id && "rotate-180")} />
                </button>
                {open === m.id && (
                  <div className="border-t border-line px-4 pb-4 pt-3">
                    <Summary m={m} />
                    <div className="mt-4 flex justify-end">
                      <Button size="sm" variant="danger" icon={<Trash2 className="size-3.5" />} onClick={() => void remove(m.id)}>
                        Delete
                      </Button>
                    </div>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

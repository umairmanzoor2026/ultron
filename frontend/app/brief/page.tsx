"use client";

import { CalendarDays, CirclePlay, ExternalLink, Moon, Plus, Square, Sunrise, TrendingUp, Volume2, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { GoogleProblem } from "@/components/GoogleProblem";
import { PrayerTimes } from "@/components/PrayerTimes";
import { Badge, Button, PageHeader, Panel, SectionTitle, Spinner, formatNumber, signed } from "@/components/ui";
import { ApiError, api, apiFetch, readNdjson, timeZone } from "@/lib/api";
import { engine, formatEventTime, speak, stopSpeaking } from "@/lib/assistant";
import { unlockAudio } from "@/lib/audio";
import { useStore } from "@/lib/store";
import type { CalendarEvent, Channel, Delta, PrayerInfo, Source, Video } from "@/lib/types";

type SectionName = "prayer" | "calendar" | "youtube" | "market";
interface SectionData extends Partial<PrayerInfo> {
  ok: boolean;
  error?: string;
  code?: string;
  events?: CalendarEvent[];
  channel?: Channel;
  videos?: Video[];
  delta?: Delta | null;
  text?: string;
  sources?: Source[];
  watchlist?: string[];
  disclaimer?: string;
}

const DISCLAIMER = "General info, not investment advice";
const SUGGESTIONS = ["NIFTY 50", "SENSEX", "BANKNIFTY", "KSE-100", "S&P 500", "NASDAQ", "RELIANCE", "TCS", "AAPL", "NVDA", "BTC"];

function problem(data: SectionData): ApiError {
  return new ApiError(data.error ?? "Unavailable", 400, data.code ?? "error");
}

export default function BriefPage() {
  const [watchlist, setWatchlist] = useState<string[] | null>(null);
  const [symbol, setSymbol] = useState("");
  const [running, setRunning] = useState(false);
  const [sections, setSections] = useState<Partial<Record<SectionName, SectionData>>>({});
  const [script, setScript] = useState<string | null>(null);
  const [dateLabel, setDateLabel] = useState<string>("");
  const [error, setError] = useState<ApiError | null>(null);
  const autoRan = useRef(false);
  const phase = useStore(engine, (s) => s.phase);

  const saveWatchlist = async (next: string[]) => {
    setWatchlist(next);
    try {
      const res = await api<{ watchlist: string[] }>("/api/settings", { method: "PUT", body: { watchlist: next } });
      setWatchlist(res.watchlist);
    } catch (err) {
      setError(err instanceof ApiError ? err : null);
    }
  };

  const run = useCallback(async () => {
    void unlockAudio();
    setRunning(true);
    setSections({});
    setScript(null);
    setError(null);
    try {
      const res = await apiFetch("/api/brief", { body: { timeZone: timeZone() } });
      for await (const ev of readNdjson<{ type: string; name?: SectionName; data?: SectionData; text?: string; date?: string; message?: string }>(res)) {
        if (ev.type === "start" && ev.date) setDateLabel(ev.date);
        if (ev.type === "section" && ev.name && ev.data) setSections((s) => ({ ...s, [ev.name!]: ev.data }));
        if (ev.type === "script" && ev.text) {
          setScript(ev.text);
          speak(ev.text);
        }
      }
    } catch (err) {
      setError(err instanceof ApiError ? err : new ApiError("The brief failed.", 0));
    } finally {
      setRunning(false);
    }
  }, []);

  useEffect(() => {
    api<{ watchlist: string[] }>("/api/settings")
      .then((s) => setWatchlist(s.watchlist))
      .catch(() => setWatchlist([]));
    const params = new URLSearchParams(window.location.search);
    if (params.get("go") === "1" && !autoRan.current) {
      autoRan.current = true;
      window.history.replaceState(null, "", "/brief");
      void run();
    }
  }, [run]);

  const addSymbol = (raw: string) => {
    const s = raw.trim().toUpperCase();
    if (!s || !watchlist || watchlist.includes(s)) return;
    void saveWatchlist([...watchlist, s]);
    setSymbol("");
  };

  const prayerData = sections.prayer;
  const cal = sections.calendar;
  const yt = sections.youtube;
  const market = sections.market;
  const speaking = phase === "speaking";

  return (
    <div className="fade-in">
      <PageHeader title="Morning Brief" subtitle={dateLabel || "Calendar, channel and markets — one tap before the bell."} />

      <Button variant="primary" size="lg" className="mb-5 w-full" icon={<Sunrise className="size-5" />} loading={running} onClick={() => void run()}>
        {running ? "Compiling brief" : script ? "Run again" : "Run morning brief"}
      </Button>

      {error && (
        <div className="mb-4">
          <GoogleProblem error={error} returnTo="/brief" onRetry={() => void run()} />
        </div>
      )}

      {script && (
        <Panel edge className="mb-4 p-4">
          <SectionTitle
            icon={<Volume2 className="size-3.5 text-red" />}
            right={
              speaking ? (
                <Button size="sm" icon={<Square className="size-3 fill-current" />} onClick={stopSpeaking}>
                  Stop
                </Button>
              ) : (
                <Button size="sm" variant="cyan" icon={<Volume2 className="size-3.5" />} onClick={() => speak(script)}>
                  Play
                </Button>
              )
            }
          >
            Ultron says
          </SectionTitle>
          <p className="text-[15px] leading-relaxed text-text/95">{script}</p>
        </Panel>
      )}

      <div className="space-y-4">
        {prayerData?.ok ? (
          <PrayerTimes info={prayerData as PrayerInfo} />
        ) : (
          <Panel className="p-4">
            <SectionTitle icon={<Moon className="size-3.5 text-ok" />}>Namaz</SectionTitle>
            {!prayerData ? (
              running ? <Spinner /> : <p className="text-sm text-faint">Today&apos;s namaz times and Hijri date appear here.</p>
            ) : (
              <p className="text-sm text-muted">
                {prayerData.error}{" "}
                <a href="/settings#faith" className="text-ok underline-offset-2 hover:underline">
                  Set city
                </a>
              </p>
            )}
          </Panel>
        )}

        <Panel className="p-4">
          <SectionTitle icon={<CalendarDays className="size-3.5 text-cyan" />}>Today</SectionTitle>
          {!cal ? (
            running ? <Spinner /> : <p className="text-sm text-faint">Run the brief to load today&apos;s meetings.</p>
          ) : cal.ok ? (
            cal.events?.length ? (
              <ul className="divide-y divide-white/5">
                {cal.events.map((e) => (
                  <li key={e.id} className="flex items-center justify-between gap-3 py-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm text-text">{e.title}</p>
                      <p className="font-mono text-[11px] text-muted">{formatEventTime(e)}</p>
                    </div>
                    {e.meetLink && (
                      <a href={e.meetLink} target="_blank" rel="noreferrer" className="text-xs text-cyan hover:underline">
                        Join
                      </a>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted">Clear calendar today.</p>
            )
          ) : (
            <GoogleProblem error={problem(cal)} returnTo="/brief" />
          )}
        </Panel>

        <Panel className="p-4">
          <SectionTitle icon={<CirclePlay className="size-3.5 text-red" />}>YouTube</SectionTitle>
          {!yt ? (
            running ? <Spinner /> : <p className="text-sm text-faint">Channel numbers appear here.</p>
          ) : yt.ok && yt.channel ? (
            <div>
              <div className="grid grid-cols-3 gap-2 text-center">
                {(
                  [
                    ["Subs", yt.channel.subscribers, yt.delta?.subscribers],
                    ["Views", yt.channel.views, yt.delta?.views],
                    ["Videos", yt.channel.videos, yt.delta?.videos],
                  ] as const
                ).map(([label, value, delta]) => (
                  <div key={label} className="rounded-xl border border-line bg-black/30 py-2">
                    <p className="font-mono text-lg text-text">{formatNumber(value)}</p>
                    <p className="text-[10px] uppercase tracking-wider text-muted">
                      {label} {delta ? <span className={delta > 0 ? "text-ok" : "text-red"}>{signed(delta)}</span> : null}
                    </p>
                  </div>
                ))}
              </div>
              {yt.videos?.[0] && (
                <p className="mt-3 text-sm text-muted">
                  Latest: <span className="text-text">{yt.videos[0].title}</span> — {formatNumber(yt.videos[0].views)} views,{" "}
                  {formatNumber(yt.videos[0].likes)} likes
                </p>
              )}
            </div>
          ) : (
            <GoogleProblem error={problem(yt)} returnTo="/brief" />
          )}
        </Panel>

        <Panel className="p-4">
          <SectionTitle icon={<TrendingUp className="size-3.5 text-cyan" />} right={<Badge tone="warn">{DISCLAIMER}</Badge>}>
            Markets
          </SectionTitle>

          <div className="mb-3 flex flex-wrap gap-1.5">
            {watchlist?.map((s) => (
              <span key={s} className="inline-flex items-center gap-1 rounded-full border border-line-strong bg-white/[0.03] py-1 pl-2.5 pr-1 font-mono text-xs text-text">
                {s}
                <button type="button" aria-label={`Remove ${s}`} onClick={() => void saveWatchlist(watchlist.filter((x) => x !== s))} className="rounded-full p-0.5 text-faint hover:text-red">
                  <X className="size-3" />
                </button>
              </span>
            ))}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                addSymbol(symbol);
              }}
              className="inline-flex items-center rounded-full border border-dashed border-line-strong pl-2.5"
            >
              <input
                value={symbol}
                onChange={(e) => setSymbol(e.target.value)}
                placeholder="Add symbol"
                aria-label="Add symbol to watchlist"
                maxLength={32}
                className="w-24 bg-transparent py-1 font-mono text-xs uppercase text-text placeholder:normal-case placeholder:text-faint focus:outline-none"
              />
              <button type="submit" aria-label="Add" className="p-1.5 text-muted hover:text-cyan">
                <Plus className="size-3.5" />
              </button>
            </form>
          </div>
          {watchlist && watchlist.length === 0 && (
            <div className="mb-3 flex flex-wrap gap-1.5">
              {SUGGESTIONS.map((s) => (
                <button key={s} type="button" onClick={() => addSymbol(s)} className="rounded-full border border-line px-2.5 py-1 font-mono text-[11px] text-faint hover:border-cyan/40 hover:text-cyan">
                  + {s}
                </button>
              ))}
            </div>
          )}

          {!market ? (
            running ? <Spinner /> : <p className="text-sm text-faint">Add symbols, then run the brief for a grounded market summary.</p>
          ) : market.ok ? (
            <div>
              <div className="space-y-1.5 text-sm leading-relaxed text-text/90">
                {market.text?.split("\n").filter((l) => l.trim()).map((line, i) => <p key={i}>{line.replace(/^[-*•]\s*/, "")}</p>)}
              </div>
              {market.sources && market.sources.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {market.sources.map((s) => (
                    <a key={s.url} href={s.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-full border border-line-strong px-2.5 py-1 text-[11px] text-muted hover:text-cyan">
                      <ExternalLink className="size-3" /> {s.title}
                    </a>
                  ))}
                </div>
              )}
              <p className="mt-3 text-xs font-medium text-warn">{DISCLAIMER}.</p>
            </div>
          ) : (
            <p className="text-sm text-muted">{market.error}</p>
          )}
        </Panel>
      </div>
    </div>
  );
}

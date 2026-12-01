"use client";

import { Copy, Eye, Lightbulb, MessageSquare, RefreshCw, Send, Sparkles, ThumbsUp, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { GoogleProblem } from "@/components/GoogleProblem";
import { Badge, Button, PageHeader, Panel, Spinner, cx, formatNumber, signed } from "@/components/ui";
import { ApiError, api } from "@/lib/api";
import { readLocal, writeLocal } from "@/lib/prefs";
import { toast } from "@/lib/toast";
import type { Channel, Delta, Video } from "@/lib/types";

interface Comment {
  threadId: string;
  commentId: string;
  videoId?: string;
  author: string;
  authorImage?: string;
  text: string;
  likes: number;
  publishedAt: string;
  replies: number;
  canReply: boolean;
}

interface Idea {
  title: string;
  alt_titles: string[];
  hook: string;
  why: string;
  format: string;
}

interface DraftState {
  text: string;
  loading?: boolean;
  posting?: boolean;
  posted?: boolean;
  error?: ApiError | null;
}

const DRAFTS_KEY = "ultron:yt-drafts";

function ago(iso: string): string {
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
  if (days < 1) return "today";
  if (days < 30) return `${days}d ago`;
  if (days < 365) return `${Math.floor(days / 30)}mo ago`;
  return `${Math.floor(days / 365)}y ago`;
}

function Stat({ label, value, delta }: { label: string; value: number | null; delta?: number | null }) {
  return (
    <div className="rounded-xl border border-line bg-black/30 px-3 py-2.5">
      <p className="font-mono text-xl text-text">{formatNumber(value)}</p>
      <p className="mt-0.5 text-[10px] uppercase tracking-wider text-muted">
        {label}{" "}
        {delta ? <span className={delta > 0 ? "text-ok" : "text-red"}>{signed(delta)}</span> : null}
      </p>
    </div>
  );
}

export default function YouTubePage() {
  const [data, setData] = useState<{ channel: Channel; videos: Video[]; delta: Delta | null } | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [tab, setTab] = useState<"videos" | "comments" | "ideas">("videos");
  const [video, setVideo] = useState<Video | null>(null);
  const [comments, setComments] = useState<Comment[] | null>(null);
  const [commentsNote, setCommentsNote] = useState<string | null>(null);
  const [commentsError, setCommentsError] = useState<ApiError | null>(null);
  // Drafts survive the Google permission redirect (only rendered after data loads, so no hydration mismatch).
  const [drafts, setDrafts] = useState<Record<string, DraftState>>(() =>
    typeof window === "undefined"
      ? {}
      : Object.fromEntries(Object.entries(readLocal<Record<string, string>>(DRAFTS_KEY, {})).map(([id, text]) => [id, { text }])),
  );
  const [topic, setTopic] = useState("");
  const [ideas, setIdeas] = useState<Idea[] | null>(null);
  const [ideasLoading, setIdeasLoading] = useState(false);
  const [ideasError, setIdeasError] = useState<ApiError | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setData(await api("/api/youtube/overview"));
    } catch (err) {
      setError(err instanceof ApiError ? err : new ApiError("Couldn't load YouTube.", 0));
    }
  }, []);

  const loadComments = useCallback(async (v: Video | null) => {
    setComments(null);
    setCommentsError(null);
    setCommentsNote(null);
    try {
      const res = await api<{ comments: Comment[]; note?: string }>(
        v ? `/api/youtube/comments?videoId=${encodeURIComponent(v.id)}` : "/api/youtube/recent-comments",
      );
      setComments(res.comments);
      setCommentsNote(res.note ?? null);
    } catch (err) {
      setCommentsError(err instanceof ApiError ? err : new ApiError("Couldn't load comments.", 0));
    }
  }, []);

  useEffect(() => {
    let alive = true;
    api<{ channel: Channel; videos: Video[]; delta: Delta | null }>("/api/youtube/overview")
      .then((d) => alive && setData(d))
      .catch((err) => alive && setError(err instanceof ApiError ? err : new ApiError("Couldn't load YouTube.", 0)));
    return () => {
      alive = false;
    };
  }, []);

  const openTab = (id: "videos" | "comments" | "ideas") => {
    setTab(id);
    if (id === "comments") void loadComments(video);
  };

  const openVideo = (v: Video | null) => {
    setVideo(v);
    setTab("comments");
    void loadComments(v);
  };

  const persistDrafts = (next: Record<string, DraftState>) => {
    const plain = Object.fromEntries(Object.entries(next).filter(([, d]) => d.text && !d.posted).map(([id, d]) => [id, d.text]));
    writeLocal(DRAFTS_KEY, plain);
  };

  const patchDraft = (id: string, patch: Partial<DraftState>) => {
    setDrafts((prev) => {
      const next = { ...prev, [id]: { ...(prev[id] ?? { text: "" }), ...patch } };
      persistDrafts(next);
      return next;
    });
  };

  const draftReply = async (c: Comment) => {
    patchDraft(c.commentId, { loading: true, error: null });
    try {
      const videoTitle = video?.title ?? data?.videos.find((v) => v.id === c.videoId)?.title;
      const { draft } = await api<{ draft: string }>("/api/youtube/reply-draft", {
        body: { comment: c.text, author: c.author, videoTitle },
      });
      patchDraft(c.commentId, { text: draft, loading: false });
    } catch (err) {
      patchDraft(c.commentId, { loading: false, error: err instanceof ApiError ? err : null });
    }
  };

  const postReply = async (c: Comment) => {
    const d = drafts[c.commentId];
    if (!d?.text.trim()) return;
    if (!window.confirm(`Post this reply to ${c.author} on YouTube?\n\n“${d.text}”`)) return;
    patchDraft(c.commentId, { posting: true, error: null });
    try {
      await api("/api/youtube/reply", { body: { parentId: c.commentId, text: d.text } });
      patchDraft(c.commentId, { posting: false, posted: true });
      toast("Reply posted, Boss.", "success");
    } catch (err) {
      patchDraft(c.commentId, { posting: false, error: err instanceof ApiError ? err : null });
    }
  };

  const generateIdeas = async () => {
    setIdeasLoading(true);
    setIdeasError(null);
    try {
      const res = await api<{ ideas: Idea[] }>("/api/youtube/ideas", { body: { topic: topic.trim() || undefined, count: 5 } });
      setIdeas(res.ideas);
    } catch (err) {
      setIdeasError(err instanceof ApiError ? err : new ApiError("Couldn't generate ideas.", 0));
    } finally {
      setIdeasLoading(false);
    }
  };

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast("Copied.", "success", 1800);
    } catch {
      toast("Couldn't copy.", "error");
    }
  };

  return (
    <div className="fade-in">
      <PageHeader
        title="YouTube"
        subtitle="Channel numbers, comments and ideas. Nothing is posted without your approval."
        right={
          data ? (
            <Button size="sm" icon={<RefreshCw className="size-3.5" />} onClick={() => void load()}>
              Refresh
            </Button>
          ) : null
        }
      />

      {error && <GoogleProblem error={error} returnTo="/youtube" onRetry={() => void load()} />}
      {!data && !error && (
        <div className="flex justify-center py-12">
          <Spinner className="size-6" />
        </div>
      )}

      {data && (
        <>
          <Panel edge className="mb-5 p-4">
            <div className="mb-4 flex items-center gap-3">
              {data.channel.thumbnail && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={data.channel.thumbnail} alt="" className="size-12 rounded-full border border-red/40" referrerPolicy="no-referrer" />
              )}
              <div className="min-w-0">
                <p className="truncate font-display text-lg uppercase tracking-wider text-text">{data.channel.title}</p>
                <p className="font-mono text-xs text-muted">
                  {data.channel.handle ?? ""}
                  {data.delta ? ` · change since ${data.delta.since}` : ""}
                </p>
              </div>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <Stat label="Subscribers" value={data.channel.subscribers} delta={data.delta?.subscribers} />
              <Stat label="Views" value={data.channel.views} delta={data.delta?.views} />
              <Stat label="Videos" value={data.channel.videos} delta={data.delta?.videos} />
            </div>
            <p className="mt-2 text-[10px] text-faint">YouTube rounds public subscriber counts.</p>
          </Panel>

          <div className="mb-4 flex gap-1 rounded-xl border border-line bg-black/40 p-1" role="tablist">
            {(
              [
                ["videos", "Videos", Eye],
                ["comments", "Comments", MessageSquare],
                ["ideas", "Ideas", Lightbulb],
              ] as const
            ).map(([id, label, Icon]) => (
              <button
                key={id}
                role="tab"
                aria-selected={tab === id}
                type="button"
                onClick={() => openTab(id)}
                className={cx(
                  "flex flex-1 items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-medium uppercase tracking-wider transition-colors",
                  tab === id ? "bg-red/15 text-red" : "text-muted hover:text-text",
                )}
              >
                <Icon className="size-3.5" /> {label}
              </button>
            ))}
          </div>

          {tab === "videos" && (
            <ul className="space-y-2">
              {data.videos.map((v) => (
                <li key={v.id}>
                  <button
                    type="button"
                    onClick={() => openVideo(v)}
                    className="panel flex w-full items-center gap-3 p-2.5 text-left transition-colors hover:border-red/30"
                  >
                    {v.thumbnail && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={v.thumbnail} alt="" className="h-14 w-24 shrink-0 rounded-lg object-cover" referrerPolicy="no-referrer" />
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="line-clamp-2 text-sm text-text">{v.title}</p>
                      <p className="mt-1 flex flex-wrap gap-x-3 font-mono text-[11px] text-muted">
                        <span className="inline-flex items-center gap-1">
                          <Eye className="size-3" /> {formatNumber(v.views)}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <ThumbsUp className="size-3" /> {formatNumber(v.likes)}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <MessageSquare className="size-3" /> {formatNumber(v.comments)}
                        </span>
                        <span>{ago(v.publishedAt)}</span>
                      </p>
                    </div>
                  </button>
                </li>
              ))}
              {!data.videos.length && <p className="py-8 text-center text-sm text-muted">No uploads yet.</p>}
            </ul>
          )}

          {tab === "comments" && (
            <div>
              <div className="mb-3 flex items-center justify-between gap-2">
                <p className="truncate text-sm text-muted">
                  {video ? (
                    <>
                      Top comments on <span className="text-text">{video.title}</span>
                    </>
                  ) : (
                    "Latest comments across your channel"
                  )}
                </p>
                {video && (
                  <Button size="sm" icon={<X className="size-3.5" />} onClick={() => openVideo(null)}>
                    All
                  </Button>
                )}
              </div>
              {commentsError && <GoogleProblem error={commentsError} returnTo="/youtube" onRetry={() => void loadComments(video)} />}
              {!comments && !commentsError && (
                <div className="flex justify-center py-8">
                  <Spinner />
                </div>
              )}
              {commentsNote && <p className="py-4 text-center text-sm text-muted">{commentsNote}</p>}
              <ul className="space-y-3">
                {comments?.map((c) => {
                  const d = drafts[c.commentId];
                  return (
                    <li key={c.commentId} className="panel p-3.5">
                      <div className="flex items-start gap-2.5">
                        {c.authorImage && (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={c.authorImage} alt="" className="size-8 rounded-full" referrerPolicy="no-referrer" />
                        )}
                        <div className="min-w-0 flex-1">
                          <p className="text-xs text-muted">
                            <span className="text-text">{c.author}</span> · {ago(c.publishedAt)} · <ThumbsUp className="inline size-3" /> {c.likes}
                            {c.replies ? ` · ${c.replies} replies` : ""}
                          </p>
                          <p className="mt-1 whitespace-pre-line text-sm text-text/90">{c.text}</p>
                        </div>
                      </div>

                      {d?.posted ? (
                        <p className="mt-3 rounded-lg border border-ok/30 bg-ok/10 px-3 py-2 text-xs text-ok">Reply posted: “{d.text}”</p>
                      ) : d && (d.text || d.loading) ? (
                        <div className="mt-3 space-y-2 rounded-xl border border-cyan/25 bg-cyan/[0.04] p-2.5">
                          <p className="hud-label flex items-center gap-1.5 text-[10px] text-cyan">
                            <Sparkles className="size-3" /> Draft — edit, then approve
                          </p>
                          {d.loading ? (
                            <div className="flex items-center gap-2 py-2 text-sm text-muted">
                              <Spinner /> Drafting…
                            </div>
                          ) : (
                            <textarea
                              value={d.text}
                              onChange={(e) => patchDraft(c.commentId, { text: e.target.value })}
                              rows={3}
                              maxLength={2000}
                              className="w-full resize-none rounded-lg border border-line-strong bg-black/50 p-2.5 text-sm text-text focus:border-cyan/50 focus:outline-none"
                            />
                          )}
                          {d.error && <GoogleProblem error={d.error} returnTo="/youtube" />}
                          <div className="flex flex-wrap justify-end gap-2">
                            <Button size="sm" onClick={() => patchDraft(c.commentId, { text: "", error: null })}>
                              Discard
                            </Button>
                            <Button size="sm" icon={<RefreshCw className="size-3.5" />} onClick={() => void draftReply(c)} disabled={d.loading}>
                              Redraft
                            </Button>
                            <Button
                              size="sm"
                              variant="primary"
                              icon={<Send className="size-3.5" />}
                              loading={d.posting}
                              disabled={!d.text.trim() || d.loading || !c.canReply}
                              onClick={() => void postReply(c)}
                            >
                              Approve & post
                            </Button>
                          </div>
                        </div>
                      ) : (
                        <div className="mt-3 flex justify-end">
                          <Button size="sm" variant="cyan" icon={<Sparkles className="size-3.5" />} onClick={() => void draftReply(c)} disabled={!c.canReply}>
                            Draft reply
                          </Button>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
              {comments && !comments.length && !commentsNote && <p className="py-8 text-center text-sm text-muted">No comments yet.</p>}
            </div>
          )}

          {tab === "ideas" && (
            <div>
              <Panel className="mb-4 p-3">
                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    value={topic}
                    onChange={(e) => setTopic(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && void generateIdeas()}
                    placeholder="Optional topic, e.g. budget phones under 20k"
                    maxLength={300}
                    className="h-11 min-w-0 flex-1 rounded-xl border border-line-strong bg-black/50 px-3 text-text placeholder:text-faint focus:border-red/50 focus:outline-none"
                  />
                  <Button variant="primary" icon={<Lightbulb className="size-4" />} loading={ideasLoading} onClick={() => void generateIdeas()}>
                    Suggest ideas
                  </Button>
                </div>
              </Panel>
              {ideasError && <GoogleProblem error={ideasError} returnTo="/youtube" onRetry={() => void generateIdeas()} />}
              <ul className="space-y-3">
                {ideas?.map((idea, i) => (
                  <li key={i} className="panel panel-edge p-4">
                    <div className="flex items-start justify-between gap-3">
                      <p className="font-medium text-text">{idea.title}</p>
                      <button type="button" aria-label="Copy title" onClick={() => void copy(idea.title)} className="shrink-0 rounded-lg p-1.5 text-muted hover:text-cyan">
                        <Copy className="size-4" />
                      </button>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      <Badge tone="red">{idea.format}</Badge>
                    </div>
                    {idea.alt_titles?.length > 0 && (
                      <ul className="mt-3 space-y-1">
                        {idea.alt_titles.map((t) => (
                          <li key={t} className="flex items-center justify-between gap-2 text-sm text-muted">
                            <span>↳ {t}</span>
                            <button type="button" aria-label="Copy title" onClick={() => void copy(t)} className="shrink-0 p-1 text-faint hover:text-cyan">
                              <Copy className="size-3.5" />
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                    <p className="mt-3 text-sm text-text/90">
                      <span className="hud-label mr-1 text-[10px] text-cyan">Hook</span> {idea.hook}
                    </p>
                    <p className="mt-1.5 text-sm text-muted">{idea.why}</p>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </div>
  );
}

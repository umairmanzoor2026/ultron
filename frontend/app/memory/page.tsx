"use client";

import { Brain, Check, Pencil, Plus, Search, Trash2, TriangleAlert, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { TasksPanel } from "@/components/TasksPanel";
import { Badge, Button, ErrorNote, PageHeader, Panel, Spinner, cx } from "@/components/ui";
import { ApiError, api } from "@/lib/api";
import { toast } from "@/lib/toast";
import type { Memory } from "@/lib/types";

const CATEGORIES = [
  { id: "identity", label: "Identity" },
  { id: "goal", label: "Goals" },
  { id: "preference", label: "Preferences" },
  { id: "person", label: "People" },
  { id: "task", label: "Tasks" },
  { id: "meeting", label: "Meetings" },
  { id: "other", label: "Other" },
];

function timeAgo(ms: number): string {
  const diff = Date.now() - ms;
  const mins = Math.round(diff / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  return days < 30 ? `${days}d ago` : new Date(ms).toLocaleDateString();
}

export default function MemoryPage() {
  const [items, setItems] = useState<Memory[] | null>(null);
  const [storage, setStorage] = useState("");
  const [error, setError] = useState<ApiError | null>(null);
  const [query, setQuery] = useState("");
  const [draft, setDraft] = useState({ category: "identity", content: "" });
  const [editing, setEditing] = useState<{ id: string; content: string; category: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await api<{ memories: Memory[]; storage: string }>("/api/memory");
      setItems(res.memories);
      setStorage(res.storage);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiError ? err : new ApiError("Couldn't load memory.", 0));
    }
  }, []);

  useEffect(() => {
    let alive = true;
    api<{ memories: Memory[]; storage: string }>("/api/memory")
      .then((res) => {
        if (!alive) return;
        setItems(res.memories);
        setStorage(res.storage);
      })
      .catch((err) => {
        if (alive) setError(err instanceof ApiError ? err : new ApiError("Couldn't load memory.", 0));
      });
    return () => {
      alive = false;
    };
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (items ?? []).filter((m) => !q || m.content.toLowerCase().includes(q) || m.category.includes(q));
  }, [items, query]);

  const add = async () => {
    if (!draft.content.trim()) return;
    setBusy("add");
    try {
      const { memory } = await api<{ memory: Memory }>("/api/memory", { body: draft });
      setItems((prev) => [memory, ...(prev ?? [])]);
      setDraft((d) => ({ ...d, content: "" }));
      toast("Locked into memory, Boss.", "success");
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Couldn't save.", "error");
    } finally {
      setBusy(null);
    }
  };

  const save = async () => {
    if (!editing) return;
    setBusy(editing.id);
    try {
      const { memory } = await api<{ memory: Memory }>(`/api/memory/${editing.id}`, {
        method: "PATCH",
        body: { content: editing.content, category: editing.category },
      });
      setItems((prev) => (prev ?? []).map((m) => (m.id === memory.id ? memory : m)));
      setEditing(null);
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Couldn't update.", "error");
    } finally {
      setBusy(null);
    }
  };

  const remove = async (m: Memory) => {
    if (!window.confirm(`Forget this?\n\n“${m.content}”`)) return;
    setBusy(m.id);
    try {
      await api(`/api/memory/${m.id}`, { method: "DELETE" });
      setItems((prev) => (prev ?? []).filter((x) => x.id !== m.id));
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Couldn't delete.", "error");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="fade-in">
      <PageHeader
        title="Memory"
        subtitle="Your to-dos, and what Ultron knows about you — saved automatically from chats and meetings."
        right={items ? <Badge tone="cyan">{items.length} facts</Badge> : null}
      />

      <TasksPanel />

      {storage === "ephemeral" && (
        <div className="mb-4 flex items-start gap-2 rounded-xl border border-warn/40 bg-warn/10 px-3 py-2.5 text-sm text-text">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warn" />
          <span>
            Memory isn&apos;t persistent on this deployment. Connect <b>Upstash Redis</b> in Vercel → Storage so Ultron remembers across sessions and devices.
          </span>
        </div>
      )}

      {error && (
        <div className="mb-4">
          <ErrorNote action={<Button size="sm" onClick={() => void load()}>Retry</Button>}>{error.message}</ErrorNote>
        </div>
      )}

      <Panel edge className="mb-5 p-4">
        <p className="hud-label mb-3 flex items-center gap-2">
          <Plus className="size-3.5 text-red" /> Teach Ultron something
        </p>
        <div className="flex flex-col gap-2 sm:flex-row">
          <select
            value={draft.category}
            onChange={(e) => setDraft((d) => ({ ...d, category: e.target.value }))}
            aria-label="Category"
            className="h-11 rounded-xl border border-line-strong bg-black/60 px-3 text-sm text-text"
          >
            {CATEGORIES.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
          <input
            value={draft.content}
            onChange={(e) => setDraft((d) => ({ ...d, content: e.target.value }))}
            onKeyDown={(e) => e.key === "Enter" && void add()}
            placeholder="e.g. My sister Ayesha's birthday is 12 March"
            maxLength={600}
            className="h-11 min-w-0 flex-1 rounded-xl border border-line-strong bg-black/60 px-3 text-text placeholder:text-faint focus:border-red/50 focus:outline-none"
          />
          <Button variant="primary" loading={busy === "add"} onClick={() => void add()} disabled={!draft.content.trim()}>
            Save
          </Button>
        </div>
      </Panel>

      <div className="relative mb-4">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-faint" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search memories"
          aria-label="Search memories"
          className="h-11 w-full rounded-xl border border-line bg-black/40 pl-9 pr-3 text-text placeholder:text-faint focus:border-cyan/40 focus:outline-none"
        />
      </div>

      {!items && !error && (
        <div className="flex justify-center py-10">
          <Spinner className="size-6" />
        </div>
      )}

      {items && items.length === 0 && (
        <div className="flex flex-col items-center gap-3 py-12 text-center text-muted">
          <Brain className="size-10 text-faint" />
          <p className="max-w-xs text-sm">Nothing yet. Tell Ultron about yourself — “Mera naam … hai”, your goals, the people in your life.</p>
        </div>
      )}

      <div className="space-y-6">
        {CATEGORIES.map((cat) => {
          const group = filtered.filter((m) => m.category === cat.id);
          if (!group.length) return null;
          return (
            <section key={cat.id}>
              <h2 className="hud-label mb-2">
                {cat.label} <span className="text-faint">· {group.length}</span>
              </h2>
              <ul className="space-y-2">
                {group.map((m) => {
                  const isEditing = editing?.id === m.id;
                  return (
                    <li key={m.id} className={cx("panel px-3.5 py-3", isEditing && "border-cyan/40")}>
                      {isEditing ? (
                        <div className="space-y-2">
                          <textarea
                            value={editing.content}
                            onChange={(e) => setEditing({ ...editing, content: e.target.value })}
                            rows={3}
                            maxLength={600}
                            className="w-full resize-none rounded-lg border border-line-strong bg-black/60 p-2.5 text-text focus:border-cyan/50 focus:outline-none"
                          />
                          <div className="flex items-center justify-between gap-2">
                            <select
                              value={editing.category}
                              onChange={(e) => setEditing({ ...editing, category: e.target.value })}
                              aria-label="Category"
                              className="h-9 rounded-lg border border-line-strong bg-black/60 px-2 text-sm text-text"
                            >
                              {CATEGORIES.map((c) => (
                                <option key={c.id} value={c.id}>
                                  {c.label}
                                </option>
                              ))}
                            </select>
                            <div className="flex gap-2">
                              <Button size="sm" icon={<X className="size-3.5" />} onClick={() => setEditing(null)}>
                                Cancel
                              </Button>
                              <Button size="sm" variant="cyan" icon={<Check className="size-3.5" />} loading={busy === m.id} onClick={() => void save()}>
                                Save
                              </Button>
                            </div>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <p className="text-[15px] leading-snug text-text">{m.content}</p>
                            <p className="mt-1 font-mono text-[10px] uppercase tracking-wider text-faint">
                              {m.source} · {timeAgo(m.updatedAt)}
                            </p>
                          </div>
                          <div className="flex shrink-0 gap-1">
                            <button
                              type="button"
                              aria-label="Edit memory"
                              onClick={() => setEditing({ id: m.id, content: m.content, category: m.category })}
                              className="rounded-lg p-2 text-muted hover:bg-white/5 hover:text-cyan"
                            >
                              <Pencil className="size-4" />
                            </button>
                            <button
                              type="button"
                              aria-label="Delete memory"
                              disabled={busy === m.id}
                              onClick={() => void remove(m)}
                              className="rounded-lg p-2 text-muted hover:bg-white/5 hover:text-red"
                            >
                              <Trash2 className="size-4" />
                            </button>
                          </div>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
      </div>
    </div>
  );
}

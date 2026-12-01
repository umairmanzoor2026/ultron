"use client";

import { AlarmClock, Check, ListChecks, Plus, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { ApiError, api } from "@/lib/api";
import { toast } from "@/lib/toast";
import { Button, Panel, SectionTitle, cx } from "./ui";

export interface TaskItem {
  id: string;
  title: string;
  due: string | null;
  done: boolean;
  createdAt: number;
}

export const TASKS_CHANGED = "ultron:tasks-changed";

function dueLabel(iso: string | null): { text: string; overdue: boolean } | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  const tomorrow = new Date(now.getTime() + 86_400_000).toDateString() === d.toDateString();
  const time = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const day = sameDay ? "Today" : tomorrow ? "Tomorrow" : d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
  return { text: `${day} · ${time}`, overdue: d.getTime() < now.getTime() };
}

export function TasksPanel() {
  const [items, setItems] = useState<TaskItem[] | null>(null);
  const [title, setTitle] = useState("");
  const [due, setDue] = useState("");
  const [busy, setBusy] = useState(false);

  const reload = useCallback(() => {
    api<{ tasks: TaskItem[] }>("/api/tasks")
      .then((r) => setItems(r.tasks))
      .catch(() => setItems((prev) => prev ?? []));
  }, []);

  useEffect(() => {
    let alive = true;
    const load = () =>
      api<{ tasks: TaskItem[] }>("/api/tasks")
        .then((r) => alive && setItems(r.tasks))
        .catch(() => alive && setItems((prev) => prev ?? []));
    void load();
    window.addEventListener(TASKS_CHANGED, load);
    const timer = window.setInterval(load, 60_000);
    return () => {
      alive = false;
      window.removeEventListener(TASKS_CHANGED, load);
      window.clearInterval(timer);
    };
  }, []);

  const add = async () => {
    if (!title.trim()) return;
    setBusy(true);
    try {
      // datetime-local gives local time without offset; the server applies your timezone.
      await api("/api/tasks", { body: { title: title.trim(), due: due || undefined } });
      setTitle("");
      setDue("");
      reload();
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Couldn't add the to-do.", "error");
    } finally {
      setBusy(false);
    }
  };

  const toggle = async (t: TaskItem) => {
    setItems((prev) => (prev ?? []).map((x) => (x.id === t.id ? { ...x, done: !t.done } : x)));
    try {
      await api(`/api/tasks/${t.id}`, { method: "PATCH", body: { done: !t.done } });
    } finally {
      reload();
    }
  };

  const remove = async (t: TaskItem) => {
    setItems((prev) => (prev ?? []).filter((x) => x.id !== t.id));
    try {
      await api(`/api/tasks/${t.id}`, { method: "DELETE" });
    } finally {
      reload();
    }
  };

  const open = (items ?? []).filter((t) => !t.done);
  const done = (items ?? []).filter((t) => t.done).slice(0, 5);

  return (
    <Panel edge className="mb-5 p-4">
      <SectionTitle icon={<ListChecks className="size-3.5 text-red" />} right={<span className="font-mono text-[11px] text-muted">{open.length} open</span>}>
        To-dos &amp; reminders
      </SectionTitle>
      <div className="flex flex-col gap-2 sm:flex-row">
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && void add()}
          placeholder="Add a to-do… or just tell Ultron"
          aria-label="New to-do"
          maxLength={300}
          className="h-11 min-w-0 flex-1 rounded-xl border border-line-strong bg-black/60 px-3 text-text placeholder:text-faint focus:border-red/50 focus:outline-none"
        />
        <input
          type="datetime-local"
          value={due}
          onChange={(e) => setDue(e.target.value)}
          aria-label="Reminder time (optional)"
          className="h-11 rounded-xl border border-line-strong bg-black/60 px-3 text-sm text-text [color-scheme:dark]"
        />
        <Button variant="primary" icon={<Plus className="size-4" />} loading={busy} disabled={!title.trim()} onClick={() => void add()}>
          Add
        </Button>
      </div>

      {items && items.length === 0 && (
        <p className="mt-3 text-sm text-faint">Nothing pending. Try: “Ultron, kal 5 baje media kit bhejne ka reminder lagao.”</p>
      )}

      <ul className="mt-3 space-y-1.5">
        {[...open, ...done].map((t) => {
          const label = dueLabel(t.due);
          return (
            <li key={t.id} className="flex items-center gap-3 rounded-xl border border-line bg-black/30 px-3 py-2">
              <button
                type="button"
                onClick={() => void toggle(t)}
                aria-label={t.done ? "Mark as not done" : "Mark as done"}
                className={cx(
                  "inline-flex size-5 shrink-0 items-center justify-center rounded-md border transition-colors",
                  t.done ? "border-ok/60 bg-ok/20 text-ok" : "border-red/50 hover:bg-red/10",
                )}
              >
                {t.done && <Check className="size-3.5" />}
              </button>
              <div className="min-w-0 flex-1">
                <p className={cx("truncate text-sm", t.done ? "text-faint line-through" : "text-text")}>{t.title}</p>
                {label && !t.done && (
                  <p className={cx("flex items-center gap-1 font-mono text-[11px]", label.overdue ? "text-red" : "text-muted")}>
                    <AlarmClock className="size-3" /> {label.text}
                  </p>
                )}
              </div>
              <button type="button" onClick={() => void remove(t)} aria-label="Delete to-do" className="rounded-lg p-1.5 text-muted hover:text-red">
                <Trash2 className="size-4" />
              </button>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}

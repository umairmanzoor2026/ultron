"use client";

// While ULTRON is open (and visible), check for due reminders every 30 s:
// show them on screen and say them out loud. The Mac helper delivers them as
// notifications separately, so you also get them when the app is closed.

import { api } from "./api";
import { chime } from "./audio";
import { engine, speak } from "./assistant";
import { toast } from "./toast";

interface Reminder {
  id: string;
  title: string;
}

let timer: number | undefined;

async function check(): Promise<void> {
  if (document.visibilityState !== "visible") return; // don't mark as delivered unseen
  try {
    const { reminders } = await api<{ reminders: Reminder[] }>("/api/tasks/due");
    for (const r of reminders) {
      toast(`⏰ Reminder: ${r.title}`, "info", 15_000);
      chime.wake();
      if (engine.get().activated && !engine.get().suspended) speak(`Boss, reminder: ${r.title}`);
    }
    if (reminders.length) window.dispatchEvent(new Event("ultron:tasks-changed"));
  } catch {
    /* offline or signed out: try again next time */
  }
}

export function startReminders(): () => void {
  if (timer) window.clearInterval(timer);
  void check();
  timer = window.setInterval(() => void check(), 30_000);
  const onVisible = () => void check();
  document.addEventListener("visibilitychange", onVisible);
  return () => {
    if (timer) window.clearInterval(timer);
    timer = undefined;
    document.removeEventListener("visibilitychange", onVisible);
  };
}

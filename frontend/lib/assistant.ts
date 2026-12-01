"use client";

// ULTRON's brain on the client: one singleton that owns the voice loop
// (wake word → listen → think → speak → follow-up), the chat history and the
// streaming connection to /api/chat. Lives outside React so it survives
// route changes.

import { ApiError, api, apiFetch, googleAuthUrl, readNdjson, timeZone } from "./api";
import { chime, unlockAudio } from "./audio";
import { DEFAULT_PREFS, loadPrefs, readLocal, savePrefs, writeLocal, type Prefs } from "./prefs";
import { SentenceChunker } from "./sentences";
import { Recognizer, speechSupported } from "./speech";
import { createStore } from "./store";
import { toast } from "./toast";
import { player } from "./tts-player";
import { startVad, stopVad } from "./vad";
import { captureFrame, vision } from "./vision";
import type { CalendarEvent, Card, ChatMessage, DesktopTask, EmailSummary, Memory, PendingAction, Phase, PrayerInfo } from "./types";
import { detectWake } from "./wake";

interface EngineState {
  phase: Phase;
  activated: boolean;
  interim: string;
  messages: ChatMessage[];
  prefs: Prefs;
  speechSupported: boolean;
  suspended: boolean;
  notice: string | null;
  hydrated: boolean;
  /** Hands-free live conversation: keep listening between turns. */
  live: boolean;
}

export const engine = createStore<EngineState>({
  phase: "inactive",
  activated: false,
  interim: "",
  messages: [],
  prefs: DEFAULT_PREFS,
  speechSupported: false,
  suspended: false,
  notice: null,
  hydrated: false,
  live: false,
});

type StreamEvent =
  | { type: "text"; delta: string }
  | { type: "tool"; name: string; status: "start" | "done"; label?: string }
  | { type: "calendar_events"; date: string; days: number; events: CalendarEvent[] }
  | { type: "calendar_created"; event: CalendarEvent }
  | { type: "permission"; permission: string; label: string; pending?: PendingAction | null }
  | { type: "connect_google"; message?: string }
  | { type: "youtube"; channel: Extract<Card, { kind: "youtube" }>["channel"]; videos: Extract<Card, { kind: "youtube" }>["videos"]; delta: Extract<Card, { kind: "youtube" }>["delta"] }
  | { type: "sources"; sources: { title: string; url: string }[] }
  | { type: "navigate"; to: string }
  | { type: "prayer"; prayer: PrayerInfo }
  | { type: "desktop_approval"; task: DesktopTask; summary: string }
  | { type: "emails"; emails: EmailSummary[] }
  | { type: "gmail_draft"; draft: { to: string; subject: string; link: string } }
  | { type: "error"; message: string; code?: string }
  | { type: "done" };

const MESSAGES_KEY = "ultron:messages";
const PENDING_KEY = "ultron:pending";

const recognizer = new Recognizer();
const chunker = new SentenceChunker();

let navigate: ((path: string) => void) | null = null;
let mode: "wake" | "command" | null = null;
let wakeTimer: number | undefined;
let wakeErrors = 0;
let wakeBlocked = false;
let resumeWakeOnVisible = false;
let turnCounter = 0;
let turnStreaming = false;
let turnMode: "voice" | "text" = "text";
let chatAbort: AbortController | null = null;

const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

// ---------------------------------------------------------------------------
// setup

export function hydrate(): void {
  if (engine.get().hydrated) return;
  const prefs = loadPrefs();
  const messages = readLocal<ChatMessage[]>(MESSAGES_KEY, []).map((m) =>
    m.status === "streaming" ? { ...m, status: "done" as const, tool: null } : m,
  );
  player.setLang(prefs.lang);
  player.onChange(onPlayerChange);
  engine.set({ prefs, messages, speechSupported: speechSupported(), hydrated: true });
  document.addEventListener("visibilitychange", onVisibility);
}

export function setNavigator(fn: (path: string) => void): void {
  navigate = fn;
}

function persist(): void {
  const messages = engine
    .get()
    .messages.slice(-80)
    .map((m) => (m.status === "streaming" ? { ...m, status: "done" as const, tool: null } : m));
  writeLocal(MESSAGES_KEY, messages);
}

function updateMessage(id: string, patch: Partial<ChatMessage>): void {
  engine.set((s) => ({ messages: s.messages.map((m) => (m.id === id ? { ...m, ...patch } : m)) }));
}

function addCard(id: string, card: Card): void {
  engine.set((s) => ({
    messages: s.messages.map((m) => (m.id === id ? { ...m, cards: [...(m.cards ?? []), card] } : m)),
  }));
}

function clearTimers(): void {
  if (wakeTimer) window.clearTimeout(wakeTimer);
  wakeTimer = undefined;
}

// ---------------------------------------------------------------------------
// activation & resting state

export async function activate(opts: { listenForWake?: boolean } = {}): Promise<void> {
  await unlockAudio();
  const s = engine.get();
  if (!s.activated) {
    engine.set({ activated: true, phase: "idle", notice: null });
    chime.boot();
  }
  if (opts.listenForWake !== false) settle();
}

function wakeAvailable(): boolean {
  const s = engine.get();
  return s.activated && s.prefs.wakeWord && s.speechSupported && !s.suspended && !wakeBlocked;
}

/** Return to the resting state: armed for "Hey Ultron", or idle. */
function settle(): void {
  clearTimers();
  if (!engine.get().activated) {
    engine.set({ phase: "inactive", interim: "" });
    return;
  }
  if (wakeAvailable()) {
    engine.set({ phase: "wake", interim: "" });
    wakeTimer = window.setTimeout(startWake, 200);
  } else {
    engine.set({ phase: "idle", interim: "" });
  }
}

function recognitionProblem(error?: string): void {
  if (!error || error === "no-speech" || error === "aborted") return;
  const messages: Record<string, string> = {
    "not-allowed": "Microphone access is blocked. Allow it in your browser settings, Boss.",
    "service-not-allowed": "Speech recognition is blocked in this browser.",
    "audio-capture": "No microphone found.",
    network: "Speech recognition needs an internet connection.",
    "language-not-supported": "This browser can't recognise that language. Change it in Settings.",
    busy: "The microphone is busy.",
  };
  const text = messages[error];
  if (text) {
    engine.set({ notice: text });
    toast(text, "error");
  }
}

// ---------------------------------------------------------------------------
// wake word loop

function startWake(): void {
  clearTimers();
  if (!wakeAvailable()) {
    if (engine.get().phase === "wake") engine.set({ phase: "idle" });
    return;
  }
  if (document.visibilityState === "hidden") {
    resumeWakeOnVisible = true;
    return;
  }
  mode = "wake";
  engine.set({ phase: "wake", interim: "" });
  let woke = false;
  let chimed = false;
  let needCommand = false;

  const ok = recognizer.start({
    lang: engine.get().prefs.lang,
    onInterim: (text) => {
      const w = detectWake(text);
      if (!woke && w.matched) {
        woke = true;
        if (!chimed) chime.wake();
        chimed = true;
        engine.set({ phase: "listening" });
      }
      if (woke) engine.set({ interim: w.command });
    },
    onFinal: (text) => {
      const w = detectWake(text);
      if (!w.matched) return;
      if (!chimed) chime.wake();
      chimed = true;
      if (w.command.replace(/[^\p{L}\p{N}]/gu, "").length >= 2) {
        mode = null;
        engine.set({ interim: "" });
        void send(w.command, "voice");
      } else {
        needCommand = true;
      }
    },
    onEnd: ({ error }) => {
      if (mode !== "wake") return;
      mode = null;
      if (needCommand) {
        startListening("wake");
        return;
      }
      if (error === "not-allowed" || error === "service-not-allowed" || error === "audio-capture") {
        wakeBlocked = true;
        recognitionProblem(error);
        engine.set({ phase: "idle", interim: "" });
        return;
      }
      wakeErrors = error && error !== "no-speech" && error !== "aborted" ? wakeErrors + 1 : 0;
      if (engine.get().phase !== "wake") engine.set({ phase: "wake", interim: "" });
      const delay = wakeErrors ? Math.min(30_000, 1000 * 2 ** wakeErrors) : 250;
      wakeTimer = window.setTimeout(startWake, delay);
    },
  });
  if (!ok) {
    mode = null;
    wakeTimer = window.setTimeout(startWake, 3000);
  }
}

function onVisibility(): void {
  if (document.visibilityState === "hidden") {
    if (mode === "wake") {
      recognizer.abort();
      mode = null;
      clearTimers();
      resumeWakeOnVisible = true;
    }
  } else if (resumeWakeOnVisible) {
    resumeWakeOnVisible = false;
    const phase = engine.get().phase;
    if (phase === "wake" || phase === "idle") settle();
  }
}

// ---------------------------------------------------------------------------
// listening for a command

const STOP_LIVE = /^(stop|stop live|bas|bas karo|bas ultron|band karo|ruk jao|that'?s all|khatam|ok bye|bye|بس|بند کرو)[\s.!]*$/i;

function startListening(source: "mic" | "wake" | "followup" | "live"): void {
  const s = engine.get();
  if (!s.speechSupported) {
    toast("Voice input isn't supported in this browser — type to Ultron instead.", "error");
    settle();
    return;
  }
  clearTimers();
  mode = "command";
  if (source === "mic" || source === "followup") chime.listen();
  engine.set({ phase: "listening", interim: "", notice: null });
  const ok = recognizer.start({
    lang: s.prefs.lang,
    onInterim: (text) => engine.set({ interim: text }),
    onFinal: (text) => {
      mode = null;
      engine.set({ interim: "" });
      if (engine.get().live && STOP_LIVE.test(text.trim())) {
        stopLive();
        return;
      }
      void send(text, "voice");
    },
    onEnd: ({ heard, error }) => {
      if (mode !== "command") return;
      mode = null;
      if (!heard) {
        const fatal = error === "not-allowed" || error === "service-not-allowed" || error === "audio-capture";
        if (engine.get().live && !fatal && !engine.get().suspended) {
          // Live mode: silence is fine, keep listening.
          wakeTimer = window.setTimeout(() => startListening("live"), error === "network" ? 1500 : 150);
          return;
        }
        recognitionProblem(error);
        if (fatal) {
          wakeBlocked = true;
          if (engine.get().live) engine.set({ live: false });
        }
        settle();
      }
    },
  });
  if (!ok) {
    mode = null;
    settle();
  }
}

/** The big mic button. */
export async function micPressed(): Promise<void> {
  await activate({ listenForWake: false });
  if (engine.get().live) {
    stopLive();
    return;
  }
  const { phase } = engine.get();
  if (phase === "speaking" || player.speaking) {
    interrupt();
    return;
  }
  if (phase === "listening" && mode === "command") {
    recognizer.stop(); // deliver what was heard
    return;
  }
  if (phase === "thinking") {
    interrupt();
    return;
  }
  startListening("mic");
}

/** Tap on the core. */
export async function corePressed(): Promise<void> {
  const s = engine.get();
  if (!s.activated) {
    await activate();
    return;
  }
  if (s.phase === "speaking" || s.phase === "thinking") interrupt();
  else await micPressed();
}

export function interrupt(): void {
  stopVad();
  player.stop();
  chunker.reset();
  if (turnStreaming) {
    chatAbort?.abort();
    turnStreaming = false;
    engine.set((s) => ({
      messages: s.messages.map((m) => (m.status === "streaming" ? { ...m, status: "done", tool: null, content: m.content || "…" } : m)),
    }));
    persist();
  }
  recognizer.abort();
  mode = null;
  chime.stop();
  if (engine.get().live) startListening("live");
  else settle();
}

// ---------------------------------------------------------------------------
// speaking

function bargeIn(): void {
  // Boss started talking over Ultron: stop speaking and listen right away.
  player.stop();
  chunker.reset();
  if (turnStreaming) {
    chatAbort?.abort();
    turnStreaming = false;
    engine.set((s) => ({
      messages: s.messages.map((m) => (m.status === "streaming" ? { ...m, status: "done", tool: null, content: m.content || "…" } : m)),
    }));
    persist();
  }
  startListening(engine.get().live ? "live" : "followup");
}

function onPlayerChange(speaking: boolean): void {
  const { phase, live, prefs, suspended } = engine.get();
  if (speaking && !suspended && prefs.bargeIn && (live || turnMode === "voice")) {
    void startVad(bargeIn);
  } else if (!speaking) {
    stopVad();
  }
  if (speaking) {
    if (mode === "wake") {
      recognizer.abort(); // never listen to our own voice
      mode = null;
      clearTimers();
    }
    if (phase !== "listening") engine.set({ phase: "speaking" });
    return;
  }
  if (phase !== "speaking") return;
  if (turnStreaming) {
    engine.set({ phase: "thinking" });
    return;
  }
  afterReply();
}

function afterReply(): void {
  if (turnStreaming) return;
  const s = engine.get();
  if (s.suspended) {
    engine.set({ phase: "idle", interim: "" });
    return;
  }
  if (player.speaking) return;
  if (s.live && s.speechSupported) {
    clearTimers();
    wakeTimer = window.setTimeout(() => startListening("live"), 200);
    engine.set({ phase: "listening", interim: "" });
    return;
  }
  if (turnMode === "voice" && s.prefs.conversationMode && s.speechSupported && document.visibilityState === "visible") {
    clearTimers();
    wakeTimer = window.setTimeout(() => startListening("followup"), 250);
    engine.set({ phase: "listening", interim: "" });
    return;
  }
  settle();
}

/** Hands-free live conversation: listen → answer → listen, until "bas" / "stop". */
export async function startLive(): Promise<void> {
  await activate({ listenForWake: false });
  if (!engine.get().speechSupported) {
    toast("Live mode needs voice input — use Chrome, Edge or Safari.", "error");
    return;
  }
  player.stop();
  engine.set({ live: true });
  turnMode = "voice";
  startListening("mic");
}

export function stopLive(): void {
  engine.set({ live: false });
  stopVad();
  recognizer.abort();
  mode = null;
  chime.stop();
  settle();
}

export function toggleLive(): void {
  if (engine.get().live) stopLive();
  else void startLive();
}

/** Speak any text in Ultron's voice (used by the morning brief, etc.). */
export function speak(text: string): void {
  if (!engine.get().prefs.voiceReplies) return;
  recognizer.abort();
  mode = null;
  clearTimers();
  turnMode = "text"; // no follow-up listening after a read-out
  player.speak(text);
}

export function stopSpeaking(): void {
  player.stop();
  if (!turnStreaming) settle();
}

// ---------------------------------------------------------------------------
// chat

export async function send(text: string, inputMode: "voice" | "text" = "text"): Promise<void> {
  const clean = text.trim();
  if (!clean) return;
  void unlockAudio();
  if (!engine.get().activated) engine.set({ activated: true });

  recognizer.abort();
  mode = null;
  clearTimers();
  player.stop();
  chunker.reset();
  chatAbort?.abort();
  const controller = new AbortController();
  chatAbort = controller;
  const turn = ++turnCounter;
  turnMode = inputMode;
  turnStreaming = true;

  const image = captureFrame();
  const sight = image ? vision.get().source ?? undefined : undefined;
  const userMsg: ChatMessage = { id: uid(), role: "user", content: clean, createdAt: Date.now(), inputMode, sight };
  const bot: ChatMessage = { id: uid(), role: "assistant", content: "", createdAt: Date.now(), status: "streaming", cards: [] };
  engine.set((s) => ({ messages: [...s.messages, userMsg, bot], phase: "thinking", interim: "", notice: null }));

  const history = engine
    .get()
    .messages.filter((m) => m.id !== bot.id && m.content.trim() && m.status !== "error")
    .slice(-24)
    .map((m) => ({ role: m.role, content: m.content }));

  const speakIt = engine.get().prefs.voiceReplies;
  let full = "";
  try {
    const res = await apiFetch("/api/chat", {
      body: { messages: history, timeZone: timeZone(), inputMode, image: image ? { ...image, source: sight } : undefined },
      signal: controller.signal,
    });
    for await (const ev of readNdjson<StreamEvent>(res)) {
      if (turn !== turnCounter) return;
      switch (ev.type) {
        case "text":
          full += ev.delta;
          updateMessage(bot.id, { content: full, tool: null });
          if (speakIt) chunker.push(ev.delta).forEach((sentence) => player.speak(sentence));
          break;
        case "tool":
          updateMessage(bot.id, { tool: ev.status === "start" ? ev.label ?? "Working" : null });
          if (ev.status === "done" && ev.name === "manage_tasks") window.dispatchEvent(new Event("ultron:tasks-changed"));
          break;
        case "calendar_events":
          addCard(bot.id, { kind: "calendar_events", date: ev.date, days: ev.days, events: ev.events });
          break;
        case "calendar_created":
          addCard(bot.id, { kind: "calendar_created", event: ev.event });
          break;
        case "permission":
          addCard(bot.id, { kind: "permission", permission: ev.permission, label: ev.label, pending: ev.pending ?? null });
          break;
        case "connect_google":
          addCard(bot.id, { kind: "connect_google", message: ev.message });
          break;
        case "youtube":
          addCard(bot.id, { kind: "youtube", channel: ev.channel, videos: ev.videos, delta: ev.delta });
          break;
        case "sources":
          addCard(bot.id, { kind: "sources", sources: ev.sources });
          break;
        case "navigate":
          navigate?.(ev.to);
          break;
        case "prayer":
          addCard(bot.id, { kind: "prayer", prayer: ev.prayer });
          break;
        case "emails":
          addCard(bot.id, { kind: "emails", emails: ev.emails });
          break;
        case "gmail_draft":
          addCard(bot.id, { kind: "gmail_draft", draft: ev.draft });
          break;
        case "desktop_approval":
          addCard(bot.id, { kind: "desktop_approval", task: ev.task, summary: ev.summary, state: "pending" });
          break;
        case "error":
          throw new ApiError(ev.message, 500, ev.code ?? "error");
      }
    }
    if (turn !== turnCounter) return;
    if (speakIt) {
      const rest = chunker.flush();
      if (rest) player.speak(rest);
    }
    turnStreaming = false;
    updateMessage(bot.id, { status: "done", tool: null, content: full || "…" });
    persist();
    if (!player.speaking) afterReply();
    void rememberFrom(clean, full, bot.id);
  } catch (err) {
    if (turn !== turnCounter || (err as Error)?.name === "AbortError") return;
    turnStreaming = false;
    const message = err instanceof ApiError ? err.message : "Something went wrong, Boss.";
    updateMessage(bot.id, { status: "error", error: message, tool: null, content: full });
    persist();
    chime.error();
    if (err instanceof ApiError && (err.code === "auth_required" || err.status === 401)) {
      window.dispatchEvent(new Event("ultron:auth-changed"));
    }
    if (!player.speaking) settle();
  }
}

async function rememberFrom(user: string, assistant: string, messageId: string): Promise<void> {
  if (user.length < 6) return;
  try {
    const res = await api<{ added: Memory[]; updated: Memory[]; removed: { id: string; content: string }[] }>(
      "/api/memory/extract",
      { body: { user, assistant, timeZone: timeZone() } },
    );
    if (res.added.length || res.updated.length || res.removed.length) {
      addCard(messageId, {
        kind: "memory",
        added: res.added.map((m) => m.content),
        updated: res.updated.map((m) => m.content),
        removed: res.removed.map((m) => m.content),
      });
      persist();
    }
  } catch {
    /* memory is best-effort */
  }
}

export function clearChat(): void {
  interrupt();
  engine.set({ messages: [] });
  persist();
}

// ---------------------------------------------------------------------------
// preferences, suspension (meeting mode)

export function updatePrefs(patch: Partial<Prefs>): void {
  const prefs = { ...engine.get().prefs, ...patch };
  savePrefs(prefs);
  engine.set({ prefs });
  player.setLang(prefs.lang);
  if ("voiceReplies" in patch && !prefs.voiceReplies) player.stop();
  if ("wakeWord" in patch || "lang" in patch) {
    wakeBlocked = false;
    if (mode === "wake") {
      recognizer.abort();
      mode = null;
    }
    const phase = engine.get().phase;
    if (phase === "wake" || phase === "idle") settle();
  }
}

export function suspendVoice(): void {
  stopVad();
  engine.set({ suspended: true, live: false });
  recognizer.abort();
  mode = null;
  clearTimers();
  player.stop();
  if (engine.get().activated) engine.set({ phase: "idle", interim: "" });
}

export function resumeVoice(): void {
  engine.set({ suspended: false });
  settle();
}

// ---------------------------------------------------------------------------
// Google permission upgrades (e.g. calendar write) with automatic resume

export function requestPermission(permission: string, pending?: PendingAction | null): void {
  if (pending) writeLocal(PENDING_KEY, { ...pending, permission, ts: Date.now() });
  window.location.assign(googleAuthUrl({ perm: permission, returnTo: "/" }));
}

export function formatEventTime(event: CalendarEvent): string {
  if (!event.start) return "";
  if (event.allDay) {
    const d = new Date(`${event.start}T00:00:00`);
    return d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" }) + " · all day";
  }
  const d = new Date(event.start);
  return d.toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
}

export async function resumePending(permission: string): Promise<void> {
  const pending = readLocal<(PendingAction & { permission: string; ts: number }) | null>(PENDING_KEY, null);
  writeLocal(PENDING_KEY, null);
  if (!pending || pending.permission !== permission || Date.now() - pending.ts > 15 * 60_000) return;
  if (pending.kind !== "create_event") return;
  const bot: ChatMessage = { id: uid(), role: "assistant", content: "", createdAt: Date.now(), status: "streaming", tool: "Creating the event", cards: [] };
  engine.set((s) => ({ messages: [...s.messages, bot] }));
  try {
    const { event } = await api<{ event: CalendarEvent }>("/api/calendar/create", { body: pending.args });
    updateMessage(bot.id, {
      status: "done",
      tool: null,
      content: `Permission granted and done, Boss. “${event.title}” is set for ${formatEventTime(event)}.`,
      cards: [{ kind: "calendar_created", event }],
    });
  } catch (err) {
    updateMessage(bot.id, { status: "error", tool: null, error: err instanceof ApiError ? err.message : "Couldn't create the event." });
  }
  persist();
}

export async function undoEvent(messageId: string, eventId: string): Promise<void> {
  try {
    await api(`/api/calendar/events/${encodeURIComponent(eventId)}`, { method: "DELETE" });
    engine.set((s) => ({
      messages: s.messages.map((m) =>
        m.id !== messageId
          ? m
          : {
              ...m,
              cards: (m.cards ?? []).map((c) =>
                c.kind === "calendar_created" && c.event.id === eventId ? { ...c, undone: true } : c,
              ),
            },
      ),
    }));
    persist();
    toast("Event removed from your calendar.", "success");
  } catch (err) {
    toast(err instanceof ApiError ? err.message : "Couldn't undo that.", "error");
  }
}

// ---------------------------------------------------------------------------
// Ultron Desktop approvals (typing / key presses on the Mac)

function setDesktopCard(messageId: string, task: DesktopTask, patch: Partial<Extract<Card, { kind: "desktop_approval" }>>): void {
  engine.set((s) => ({
    messages: s.messages.map((m) =>
      m.id !== messageId
        ? m
        : {
            ...m,
            cards: (m.cards ?? []).map((c) => (c.kind === "desktop_approval" && c.task === task ? { ...c, ...patch } : c)),
          },
    ),
  }));
}

export async function approveDesktop(messageId: string, task: DesktopTask, approved: boolean): Promise<void> {
  if (!approved) {
    setDesktopCard(messageId, task, { state: "denied" });
    persist();
    return;
  }
  setDesktopCard(messageId, task, { state: "running" });
  const { action, ...args } = task;
  try {
    const res = await api<{ ok: boolean; message: string }>("/api/desktop/approve", { body: { action, args } });
    setDesktopCard(messageId, task, { state: res.ok ? "done" : "failed", result: res.message });
  } catch (err) {
    setDesktopCard(messageId, task, { state: "failed", result: err instanceof ApiError ? err.message : "Failed." });
  }
  persist();
}

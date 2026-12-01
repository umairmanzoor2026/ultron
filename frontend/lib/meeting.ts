"use client";

// Meeting mode: records the room (e.g. a call on speaker) as 16 kHz mono WAV
// in 60-second segments, transcribes each segment with Gemini while the
// meeting continues, then writes a summary with action items and saves it to
// memory. Segments keep every upload under Vercel's 4.5 MB request limit.

import { ApiError, api, apiFetch, timeZone } from "./api";
import { resumeVoice, suspendVoice } from "./assistant";
import { createStore } from "./store";

const TARGET_RATE = 16_000;
const SEGMENT_SECONDS = 60;
const MIN_FINAL_SECONDS = 2;

export interface Segment {
  index: number;
  seconds: number;
  status: "uploading" | "done" | "failed";
  text: string;
}

export interface MeetingResult {
  id: string;
  title: string;
  summary: string;
  keyPoints: string[];
  decisions: string[];
  actionItems: { task: string; owner: string; due: string }[];
  date: string;
  durationSec: number;
  createdAt: number;
  memoryId?: string;
}

interface MeetingState {
  status: "idle" | "starting" | "recording" | "finishing" | "summarizing" | "done" | "error";
  startedAt: number | null;
  elapsed: number;
  level: number;
  segments: Segment[];
  result: MeetingResult | null;
  error: string | null;
  title: string;
}

export const meeting = createStore<MeetingState>({
  status: "idle",
  startedAt: null,
  elapsed: 0,
  level: 0,
  segments: [],
  result: null,
  error: null,
  title: "",
});

let stream: MediaStream | null = null;
let ctx: AudioContext | null = null;
let node: AudioWorkletNode | null = null;
let wakeLock: { release(): Promise<void> } | null = null;
let ticker: number | undefined;
let chunks: Int16Array[] = [];
let chunkSamples = 0;
let segmentIndex = 0;
let ratio = 3;
let pos = 0;
let acc = 0;
let accN = 0;
let lastLevelAt = 0;
const blobs = new Map<number, Blob>();
const inflight = new Set<Promise<void>>();

function encodeWav(parts: Int16Array[], total: number): Blob {
  const buffer = new ArrayBuffer(44 + total * 2);
  const view = new DataView(buffer);
  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };
  writeStr(0, "RIFF");
  view.setUint32(4, 36 + total * 2, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, TARGET_RATE, true);
  view.setUint32(28, TARGET_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, total * 2, true);
  let offset = 44;
  for (const part of parts) {
    for (let i = 0; i < part.length; i++, offset += 2) view.setInt16(offset, part[i], true);
  }
  return new Blob([buffer], { type: "audio/wav" });
}

function onFrames(frames: Float32Array): void {
  let sum = 0;
  const out = new Int16Array(Math.ceil(frames.length / ratio) + 2);
  let n = 0;
  for (let i = 0; i < frames.length; i++) {
    const x = frames[i];
    sum += x * x;
    acc += x;
    accN++;
    pos += 1;
    if (pos >= ratio) {
      const v = Math.max(-1, Math.min(1, acc / accN));
      out[n++] = v < 0 ? v * 0x8000 : v * 0x7fff;
      acc = 0;
      accN = 0;
      pos -= ratio;
    }
  }
  chunks.push(out.subarray(0, n));
  chunkSamples += n;
  const now = performance.now();
  if (now - lastLevelAt > 120) {
    lastLevelAt = now;
    meeting.set({ level: Math.min(1, Math.sqrt(sum / frames.length) * 4) });
  }
  if (chunkSamples >= SEGMENT_SECONDS * TARGET_RATE) cutSegment(false);
}

function cutSegment(final: boolean): void {
  if (!chunkSamples) return;
  const seconds = chunkSamples / TARGET_RATE;
  const parts = chunks;
  const total = chunkSamples;
  chunks = [];
  chunkSamples = 0;
  if (final && seconds < MIN_FINAL_SECONDS && segmentIndex > 0) return;
  const index = segmentIndex++;
  const blob = encodeWav(parts, total);
  blobs.set(index, blob);
  meeting.set((s) => ({ segments: [...s.segments, { index, seconds, status: "uploading", text: "" }] }));
  const job = upload(index).finally(() => inflight.delete(job));
  inflight.add(job);
}

function setSegment(index: number, patch: Partial<Segment>): void {
  meeting.set((s) => ({ segments: s.segments.map((seg) => (seg.index === index ? { ...seg, ...patch } : seg)) }));
}

async function upload(index: number, attempt = 1): Promise<void> {
  const blob = blobs.get(index);
  if (!blob) return;
  try {
    const res = await apiFetch("/api/meeting/transcribe", { method: "POST", body: blob, headers: { "Content-Type": "audio/wav" } });
    const data = (await res.json()) as { text: string };
    setSegment(index, { status: "done", text: data.text });
    blobs.delete(index);
  } catch (err) {
    const retryable = !(err instanceof ApiError) || err.status >= 500 || err.status === 429 || err.status === 0;
    if (attempt < 3 && retryable) {
      await new Promise((r) => setTimeout(r, 1500 * attempt));
      return upload(index, attempt + 1);
    }
    setSegment(index, { status: "failed" });
  }
}

export async function retrySegment(index: number): Promise<void> {
  setSegment(index, { status: "uploading" });
  await upload(index);
}

export async function startMeeting(title = ""): Promise<void> {
  const state = meeting.get().status;
  if (state === "recording" || state === "starting") return;
  meeting.set({ status: "starting", error: null, result: null, segments: [], elapsed: 0, level: 0, title });
  suspendVoice();
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
    });
    ctx = new AudioContext();
    await ctx.audioWorklet.addModule("/worklets/pcm-recorder.js");
    const source = ctx.createMediaStreamSource(stream);
    node = new AudioWorkletNode(ctx, "pcm-recorder");
    const silent = ctx.createGain();
    silent.gain.value = 0;
    source.connect(node);
    node.connect(silent).connect(ctx.destination);
    node.port.onmessage = (e: MessageEvent<Float32Array>) => onFrames(e.data);
    if (ctx.state !== "running") await ctx.resume();
    ratio = ctx.sampleRate / TARGET_RATE;
    pos = 0;
    acc = 0;
    accN = 0;
    chunks = [];
    chunkSamples = 0;
    segmentIndex = 0;
    blobs.clear();
    try {
      const nav = navigator as Navigator & { wakeLock?: { request(type: "screen"): Promise<{ release(): Promise<void> }> } };
      wakeLock = (await nav.wakeLock?.request("screen")) ?? null;
    } catch {
      wakeLock = null;
    }
    const startedAt = Date.now();
    meeting.set({ status: "recording", startedAt });
    ticker = window.setInterval(() => meeting.set({ elapsed: Math.round((Date.now() - startedAt) / 1000) }), 1000);
  } catch (err) {
    teardown();
    resumeVoice();
    const name = (err as Error)?.name;
    meeting.set({
      status: "error",
      error:
        name === "NotAllowedError"
          ? "Microphone permission denied. Allow mic access and try again."
          : name === "NotFoundError"
            ? "No microphone found."
            : "Couldn't start recording in this browser.",
    });
  }
}

function teardown(): void {
  if (ticker) window.clearInterval(ticker);
  ticker = undefined;
  node?.port.close();
  node?.disconnect();
  node = null;
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
  void ctx?.close().catch(() => undefined);
  ctx = null;
  void wakeLock?.release().catch(() => undefined);
  wakeLock = null;
}

export async function stopMeeting(): Promise<void> {
  if (meeting.get().status !== "recording") return;
  const durationSec = meeting.get().elapsed;
  teardown();
  cutSegment(true);
  meeting.set({ status: "finishing", level: 0 });
  while (inflight.size) await Promise.allSettled([...inflight]);

  const transcript = meeting
    .get()
    .segments.slice().sort((a, b) => a.index - b.index)
    .map((s) => s.text.trim())
    .filter(Boolean)
    .join("\n");
  if (transcript.length < 20) {
    resumeVoice();
    const failed = meeting.get().segments.some((s) => s.status === "failed");
    meeting.set({
      status: "error",
      error: failed ? "Transcription failed for some segments. Retry them, then summarise." : "I didn't catch enough speech to summarise, Boss.",
    });
    return;
  }
  await summarize(transcript, durationSec);
}

export async function summarize(transcript?: string, durationSec?: number): Promise<void> {
  const state = meeting.get();
  const text =
    transcript ??
    state.segments
      .slice()
      .sort((a, b) => a.index - b.index)
      .map((s) => s.text.trim())
      .filter(Boolean)
      .join("\n");
  meeting.set({ status: "summarizing", error: null });
  try {
    const res = await api<{ meeting: MeetingResult }>("/api/meeting/summarize", {
      body: {
        transcript: text,
        durationSec: durationSec ?? state.elapsed,
        startedAt: state.startedAt,
        timeZone: timeZone(),
        title: state.title || undefined,
      },
    });
    meeting.set({ status: "done", result: res.meeting });
  } catch (err) {
    meeting.set({ status: "error", error: err instanceof ApiError ? err.message : "Couldn't summarise the meeting." });
  } finally {
    resumeVoice();
  }
}

export function cancelMeeting(): void {
  teardown();
  chunks = [];
  chunkSamples = 0;
  blobs.clear();
  meeting.set({ status: "idle", segments: [], elapsed: 0, level: 0, result: null, error: null, startedAt: null });
  resumeVoice();
}

export function resetMeeting(): void {
  if (meeting.get().status === "recording") return;
  meeting.set({ status: "idle", segments: [], elapsed: 0, level: 0, result: null, error: null, startedAt: null, title: "" });
}

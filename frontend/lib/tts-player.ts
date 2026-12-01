"use client";

// Streams ElevenLabs PCM audio from /api/tts and plays it gaplessly with Web
// Audio. Sentences are queued so audio starts on the first sentence while the
// rest of the reply is still being generated. Falls back to the browser's
// built-in voice if ElevenLabs is unavailable.

import { ApiError, apiFetch } from "./api";
import { getAudio, outputLevel, unlockAudio } from "./audio";
import { decodePcm16 } from "./pcm";
import { toSpeakable } from "./speech-text";
import { toast } from "./toast";

type Listener = (speaking: boolean) => void;

// Setup problems (bad key, plan, voice): use the browser voice for a minute,
// then try ElevenLabs again — so fixing the key/voice works without a reload.
const SETUP_ERRORS = new Set(["not_configured", "tts_auth", "tts_permission", "tts_voice", "tts_quota", "tts_plan"]);
const RETRY_AFTER_MS = 60_000;

class VoicePlayer {
  private queue: string[] = [];
  private running = false;
  private generation = 0;
  private abort: AbortController | null = null;
  private nextTime = 0;
  private sources = new Set<AudioBufferSourceNode>();
  private listeners = new Set<Listener>();
  private speakingState = false;
  private fallbackUntil = 0;
  private lastNotified: string | null = null;
  private synthActive = false;
  private previousText = "";
  private lang = "en-IN";
  fallbackReason: string | null = null;

  setLang(lang: string) {
    this.lang = lang;
  }

  get speaking(): boolean {
    return this.speakingState;
  }

  get usingFallback(): boolean {
    return this.fallbackUntil > performance.now();
  }

  onChange(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** 0..1 loudness for the visualiser. */
  level(now = performance.now()): number {
    if (this.synthActive) return 0.35 + 0.3 * Math.abs(Math.sin(now / 90)) * Math.abs(Math.sin(now / 237));
    return outputLevel();
  }

  speak(text: string): void {
    const clean = toSpeakable(text);
    if (!clean) return;
    this.queue.push(clean);
    this.setSpeaking(true);
    if (!this.running) void this.run(this.generation);
  }

  stop(): void {
    this.generation++;
    this.queue = [];
    this.abort?.abort();
    this.abort = null;
    for (const src of this.sources) {
      try {
        src.stop();
      } catch {
        /* already stopped */
      }
    }
    this.sources.clear();
    if (typeof window !== "undefined" && window.speechSynthesis) window.speechSynthesis.cancel();
    this.synthActive = false;
    this.running = false;
    this.previousText = "";
    this.nextTime = 0;
    this.setSpeaking(false);
  }

  private setSpeaking(value: boolean) {
    if (this.speakingState === value) return;
    this.speakingState = value;
    this.listeners.forEach((l) => l(value));
  }

  private checkIdle() {
    if (!this.running && this.queue.length === 0 && this.sources.size === 0 && !this.synthActive) {
      this.previousText = "";
      this.setSpeaking(false);
    }
  }

  private async run(gen: number) {
    this.running = true;
    try {
      while (this.queue.length && gen === this.generation) {
        const text = this.queue.shift()!;
        await this.playOne(text, gen);
      }
    } finally {
      if (gen === this.generation) {
        this.running = false;
        this.checkIdle();
      }
    }
  }

  private async playOne(text: string, gen: number) {
    const audio = getAudio();
    if (this.usingFallback || !audio) return this.speakFallback(text, gen);
    if (audio.ctx.state !== "running" && !(await unlockAudio())) {
      return this.speakFallback(text, gen);
    }
    const controller = new AbortController();
    this.abort = controller;
    let res: Response;
    try {
      res = await apiFetch("/api/tts", {
        body: { text, previousText: this.previousText ? this.previousText.slice(-300) : undefined },
        signal: controller.signal,
      });
    } catch (err) {
      if (gen !== this.generation || (err as Error)?.name === "AbortError") return;
      if (err instanceof ApiError && SETUP_ERRORS.has(err.code)) {
        this.fallbackUntil = performance.now() + RETRY_AFTER_MS;
        this.fallbackReason = err.message;
        if (this.lastNotified !== err.message) {
          this.lastNotified = err.message;
          toast(`Using the browser voice — ${err.message}`, "error", 9000);
        }
      }
      return this.speakFallback(text, gen);
    }
    this.fallbackUntil = 0;
    this.fallbackReason = null;
    this.lastNotified = null;
    this.previousText = text;
    const rate = Number(res.headers.get("X-Sample-Rate")) || 24000;
    await this.streamPcm(res, rate, gen, controller);
  }

  private async streamPcm(res: Response, rate: number, gen: number, controller: AbortController) {
    const audio = getAudio();
    if (!audio || !res.body) return;
    const { ctx, master } = audio;
    const reader = res.body.getReader();
    const minSamples = Math.round(rate * 0.12);
    let leftover: number | null = null;
    let pending: Float32Array[] = [];
    let pendingLen = 0;
    let first = true;

    const schedule = (force: boolean) => {
      if (!pendingLen || (!force && pendingLen < minSamples) || gen !== this.generation) return;
      const buffer = ctx.createBuffer(1, pendingLen, rate);
      const channel = buffer.getChannelData(0);
      let offset = 0;
      for (const part of pending) {
        channel.set(part, offset);
        offset += part.length;
      }
      pending = [];
      pendingLen = 0;
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.connect(master);
      const now = ctx.currentTime;
      if (this.nextTime < now + 0.02) this.nextTime = now + (first ? 0.08 : 0.03);
      first = false;
      src.start(this.nextTime);
      this.nextTime += buffer.duration;
      this.sources.add(src);
      src.onended = () => {
        this.sources.delete(src);
        this.checkIdle();
      };
    };

    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (gen !== this.generation) {
          controller.abort();
          break;
        }
        if (done) break;
        if (!value || value.length === 0) continue;
        const decoded = decodePcm16(value, leftover);
        leftover = decoded.leftover;
        pending.push(decoded.samples);
        pendingLen += decoded.samples.length;
        schedule(false);
      }
      schedule(true);
    } catch (err) {
      if ((err as Error)?.name !== "AbortError") schedule(true);
    } finally {
      try {
        reader.releaseLock();
      } catch {
        /* ignore */
      }
    }
  }

  private speakFallback(text: string, gen: number): Promise<void> {
    return new Promise((resolve) => {
      const synth = typeof window !== "undefined" ? window.speechSynthesis : undefined;
      if (!synth || gen !== this.generation) return resolve();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = this.lang;
      const voices = synth.getVoices();
      const voice =
        voices.find((v) => v.lang === this.lang) ??
        voices.find((v) => v.lang.startsWith(this.lang.split("-")[0])) ??
        null;
      if (voice) utterance.voice = voice;
      utterance.rate = 1.04;
      utterance.pitch = 0.85;
      this.synthActive = true;
      const done = () => {
        this.synthActive = false;
        resolve();
        this.checkIdle();
      };
      utterance.onend = done;
      utterance.onerror = done;
      synth.speak(utterance);
    });
  }
}

export const player = new VoicePlayer();

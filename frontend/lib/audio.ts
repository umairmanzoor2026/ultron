"use client";

// One shared AudioContext for the whole app (TTS playback + UI chimes).
// Browsers only allow audio after a user gesture, so `unlockAudio()` is called
// from the first tap (activating the core, the mic button, send, etc.).

type Ctx = AudioContext;

let ctx: Ctx | null = null;
let analyser: AnalyserNode | null = null;
let master: GainNode | null = null;

export function getAudio(): { ctx: Ctx; analyser: AnalyserNode; master: GainNode } | null {
  if (typeof window === "undefined") return null;
  if (!ctx) {
    const AC: typeof AudioContext | undefined =
      window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;
    ctx = new AC({ latencyHint: "interactive" });
    master = ctx.createGain();
    master.gain.value = 1;
    analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    analyser.smoothingTimeConstant = 0.6;
    master.connect(analyser);
    analyser.connect(ctx.destination);
  }
  return { ctx, analyser: analyser!, master: master! };
}

export async function unlockAudio(): Promise<boolean> {
  const audio = getAudio();
  if (!audio) return false;
  try {
    if (audio.ctx.state !== "running") await audio.ctx.resume();
    // iOS: play one silent frame inside the gesture to fully unlock output.
    const buffer = audio.ctx.createBuffer(1, 1, 22050);
    const src = audio.ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(audio.master);
    src.start(0);
  } catch {
    return false;
  }
  return audio.ctx.state === "running";
}

export function audioReady(): boolean {
  return !!ctx && ctx.state === "running";
}

const levelBuffer = new Uint8Array(1024);

/** Current output loudness 0..1 (drives the core while Ultron speaks). */
export function outputLevel(): number {
  if (!analyser || !ctx || ctx.state !== "running") return 0;
  analyser.getByteTimeDomainData(levelBuffer);
  let sum = 0;
  for (let i = 0; i < levelBuffer.length; i++) {
    const v = (levelBuffer[i] - 128) / 128;
    sum += v * v;
  }
  return Math.min(1, Math.sqrt(sum / levelBuffer.length) * 3.2);
}

function tone(freq: number, start: number, duration: number, gain: number, type: OscillatorType = "sine", endFreq?: number) {
  const audio = getAudio();
  if (!audio || audio.ctx.state !== "running") return;
  const { ctx: c, master: out } = audio;
  const osc = c.createOscillator();
  const g = c.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, c.currentTime + start);
  if (endFreq) osc.frequency.exponentialRampToValueAtTime(endFreq, c.currentTime + start + duration);
  g.gain.setValueAtTime(0.0001, c.currentTime + start);
  g.gain.exponentialRampToValueAtTime(gain, c.currentTime + start + 0.015);
  g.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + start + duration);
  osc.connect(g).connect(out);
  osc.start(c.currentTime + start);
  osc.stop(c.currentTime + start + duration + 0.05);
}

export const chime = {
  boot() {
    tone(110, 0, 0.6, 0.12, "sawtooth", 440);
    tone(660, 0.35, 0.25, 0.08, "sine");
    tone(990, 0.5, 0.35, 0.06, "sine");
  },
  listen() {
    tone(740, 0, 0.09, 0.07);
    tone(1110, 0.08, 0.12, 0.06);
  },
  wake() {
    tone(520, 0, 0.08, 0.07, "triangle");
    tone(880, 0.07, 0.16, 0.07, "triangle");
  },
  stop() {
    tone(880, 0, 0.08, 0.05);
    tone(520, 0.07, 0.12, 0.05);
  },
  error() {
    tone(220, 0, 0.18, 0.08, "square", 160);
  },
};

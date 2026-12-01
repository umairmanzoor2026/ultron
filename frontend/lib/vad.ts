"use client";

// Tiny voice-activity detector used for "talk over Ultron to interrupt".
// The mic is opened with echo cancellation so Ultron's own voice coming out
// of the speaker is mostly removed before we measure loudness. It calibrates
// to the room for a moment, then fires once when speech is sustained.

let active: { stop: () => void } | null = null;

export async function startVad(onSpeech: () => void, sensitivity = 1): Promise<void> {
  stopVad();
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: false, channelCount: 1 },
    });
  } catch {
    return; // no mic access: interrupting by voice just won't happen
  }
  const AC: typeof AudioContext =
    window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AC();
  const source = ctx.createMediaStreamSource(stream);
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 1024;
  source.connect(analyser);
  const data = new Float32Array(analyser.fftSize);

  const started = performance.now();
  let floor = 0.01;
  let loudFrames = 0;
  let fired = false;

  const timer = window.setInterval(() => {
    analyser.getFloatTimeDomainData(data);
    let sum = 0;
    for (let i = 0; i < data.length; i++) sum += data[i] * data[i];
    const rms = Math.sqrt(sum / data.length);
    const elapsed = performance.now() - started;
    if (elapsed < 400) {
      floor = Math.max(floor, rms); // learn the room + residual echo
      return;
    }
    const threshold = Math.max(0.035, floor * 3.2) / sensitivity;
    loudFrames = rms > threshold ? loudFrames + 1 : Math.max(0, loudFrames - 1);
    if (!fired && loudFrames >= 6) {
      fired = true; // ~300 ms of real speech
      stop();
      onSpeech();
    }
  }, 50);

  const stop = () => {
    window.clearInterval(timer);
    stream.getTracks().forEach((t) => t.stop());
    void ctx.close().catch(() => undefined);
    if (active?.stop === stop) active = null;
  };
  active = { stop };
}

export function stopVad(): void {
  active?.stop();
  active = null;
}

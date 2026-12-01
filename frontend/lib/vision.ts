"use client";

// "Sees what I see": share the laptop screen or the phone camera. While a
// source is active, the latest frame is attached to every message to Ultron.

import { createStore } from "./store";
import { toast } from "./toast";

export type VisionSource = "screen" | "camera";

export const vision = createStore<{ source: VisionSource | null; stream: MediaStream | null }>({
  source: null,
  stream: null,
});

let video: HTMLVideoElement | null = null;

export function canShareScreen(): boolean {
  return typeof navigator !== "undefined" && !!navigator.mediaDevices && "getDisplayMedia" in navigator.mediaDevices;
}

export function canUseCamera(): boolean {
  return typeof navigator !== "undefined" && !!navigator.mediaDevices?.getUserMedia;
}

export async function startVision(source: VisionSource): Promise<void> {
  stopVision();
  let stream: MediaStream;
  try {
    stream =
      source === "screen"
        ? await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 5 }, audio: false })
        : await navigator.mediaDevices.getUserMedia({
            video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 } },
            audio: false,
          });
  } catch (err) {
    const name = (err as Error)?.name;
    if (name !== "NotAllowedError" && name !== "AbortError") toast("Couldn't start screen/camera sharing here.", "error");
    return;
  }
  video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.srcObject = stream;
  try {
    await video.play();
  } catch {
    /* frames still arrive */
  }
  stream.getVideoTracks()[0]?.addEventListener("ended", () => stopVision());
  vision.set({ source, stream });
  toast(source === "screen" ? "Ultron can see your screen now." : "Ultron can see through your camera now.", "success");
}

export function stopVision(): void {
  const { stream } = vision.get();
  stream?.getTracks().forEach((t) => t.stop());
  if (video) video.srcObject = null;
  video = null;
  if (stream) vision.set({ source: null, stream: null });
}

/** Current frame as JPEG (max 1280px), or null when nothing is shared. */
export function captureFrame(): { mimeType: string; data: string } | null {
  if (!video || !video.videoWidth) return null;
  const scale = Math.min(1, 1280 / Math.max(video.videoWidth, video.videoHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(video.videoWidth * scale);
  canvas.height = Math.round(video.videoHeight * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
  const url = canvas.toDataURL("image/jpeg", 0.72);
  const data = url.split(",", 2)[1];
  return data ? { mimeType: "image/jpeg", data } : null;
}

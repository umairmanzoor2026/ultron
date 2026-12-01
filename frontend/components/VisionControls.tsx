"use client";

import { Camera, Eye, MonitorUp, X } from "lucide-react";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { useStore } from "@/lib/store";
import { canShareScreen, canUseCamera, startVision, stopVision, vision } from "@/lib/vision";
import { cx } from "./ui";

const noop = () => () => undefined;

function Preview() {
  const stream = useStore(vision, (s) => s.stream);
  const source = useStore(vision, (s) => s.source);
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.srcObject = stream;
  }, [stream]);
  if (!stream) return null;
  return (
    <div className="fixed right-3 top-[calc(env(safe-area-inset-top)+64px)] z-40 w-32 overflow-hidden rounded-xl border border-cyan/50 bg-black shadow-[0_0_24px_rgba(46,230,255,0.3)] sm:w-44">
      <video ref={ref} autoPlay muted playsInline className="aspect-video w-full object-cover" />
      <div className="flex items-center justify-between px-2 py-1">
        <span className="flex items-center gap-1 text-[10px] uppercase tracking-wider text-cyan">
          <Eye className="size-3" /> {source}
        </span>
        <button type="button" onClick={stopVision} aria-label="Stop sharing" className="text-muted hover:text-red">
          <X className="size-3.5" />
        </button>
      </div>
    </div>
  );
}

export function VisionControls() {
  const source = useStore(vision, (s) => s.source);
  // Feature detection must match on server and first client render.
  const screenOk = useSyncExternalStore(noop, canShareScreen, () => false);
  const cameraOk = useSyncExternalStore(noop, canUseCamera, () => false);

  const button = (active: boolean) =>
    cx(
      "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[11px] uppercase tracking-wider transition-colors",
      active ? "border-cyan/70 bg-cyan-soft text-cyan" : "border-line-strong text-muted hover:border-cyan/40 hover:text-text",
    );

  return (
    <>
      <Preview />
      {screenOk && (
        <button
          type="button"
          className={button(source === "screen")}
          onClick={() => (source === "screen" ? stopVision() : void startVision("screen"))}
          title="Let Ultron see your screen"
        >
          <MonitorUp className="size-3.5" /> {source === "screen" ? "Stop screen" : "Show screen"}
        </button>
      )}
      {cameraOk && (
        <button
          type="button"
          className={button(source === "camera")}
          onClick={() => (source === "camera" ? stopVision() : void startVision("camera"))}
          title="Let Ultron see through your camera"
        >
          <Camera className="size-3.5" /> {source === "camera" ? "Stop camera" : "Camera"}
        </button>
      )}
    </>
  );
}

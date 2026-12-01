"use client";

import { useEffect, useRef } from "react";
import { engine } from "@/lib/assistant";
import { player } from "@/lib/tts-player";
import type { Phase } from "@/lib/types";

type RGB = readonly [number, number, number];
const RED: RGB = [255, 48, 70];
const CYAN: RGB = [46, 230, 255];
const HOT: RGB = [255, 238, 240];
const PINK: RGB = [255, 140, 152];
const TAU = Math.PI * 2;
const rgba = (c: RGB, a: number) => `rgba(${c[0]},${c[1]},${c[2]},${Math.max(0, Math.min(1, a))})`;

const ARCS: [number, number][] = [
  [0, 0.9],
  [1.25, 0.35],
  [2.1, 1.3],
  [3.9, 0.6],
  [4.8, 0.9],
];

function targetEnergy(phase: Phase, now: number, bump: number): number {
  const breath = 0.5 + 0.5 * Math.sin((now / 1000) * (phase === "listening" ? 4.2 : 1.4));
  switch (phase) {
    case "inactive":
      return 0.05 + 0.04 * breath;
    case "idle":
      return 0.14 + 0.06 * breath;
    case "wake":
      return 0.18 + 0.07 * breath;
    case "listening":
      return 0.42 + 0.16 * breath + 0.38 * bump;
    case "thinking":
      return 0.46 + 0.14 * Math.sin(now / 170);
    case "speaking":
      return 0.24 + player.level(now) * 0.95;
  }
}

export function UltronCore({ onPress, label, compact = false }: { onPress: () => void; label: string; compact?: boolean }) {
  const wrapRef = useRef<HTMLButtonElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    let W = 0;
    const resize = () => {
      const css = wrap.clientWidth;
      W = Math.max(1, Math.round(css * dpr));
      canvas.width = W;
      canvas.height = W;
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(wrap);

    const particles = Array.from({ length: 28 }, () => ({
      a: Math.random() * TAU,
      r: 0.56 + Math.random() * 0.32,
      s: (0.25 + Math.random() * 0.7) * (Math.random() < 0.5 ? -1 : 1),
      z: Math.random(),
    }));
    const wave = new Float32Array(120);
    let energy = 0.1;
    let last = performance.now();
    let rot1 = 0;
    let rot2 = 0;
    let rot3 = 0;
    let sweep = 0;
    let lastInterim = "";
    let bump = 0;
    let raf = 0;

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      if (document.hidden) return;
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const { phase, interim } = engine.get();
      if (interim !== lastInterim) {
        bump = 1;
        lastInterim = interim;
      }
      bump *= Math.pow(0.05, dt);
      const target = targetEnergy(phase, now, bump);
      energy += (target - energy) * Math.min(1, dt * (phase === "speaking" ? 18 : 6));

      const speed = reduce ? 0.25 : 1;
      const spin = phase === "thinking" ? 2.8 : phase === "listening" ? 1.5 : phase === "speaking" ? 1.1 : 0.45;
      rot1 += dt * 0.22 * spin * speed;
      rot2 -= dt * 0.5 * spin * speed;
      rot3 += dt * 0.9 * spin * speed;
      sweep += dt * (phase === "listening" ? 3.2 : 1.1) * speed;

      const R = W / 2;
      const dim = phase === "inactive" ? 0.42 : 1;
      const accent = phase === "listening" || phase === "wake" ? CYAN : RED;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, W, W);
      ctx.translate(R, R);

      // bloom
      const bloom = ctx.createRadialGradient(0, 0, R * 0.08, 0, 0, R);
      bloom.addColorStop(0, rgba(RED, 0.34 * dim * (0.45 + energy)));
      bloom.addColorStop(0.45, rgba(RED, 0.1 * dim * (0.35 + energy)));
      bloom.addColorStop(1, rgba(RED, 0));
      ctx.fillStyle = bloom;
      ctx.beginPath();
      ctx.arc(0, 0, R, 0, TAU);
      ctx.fill();

      // outer tick ring
      ctx.save();
      ctx.rotate(rot1);
      const rt = R * 0.9;
      for (let i = 0; i < 72; i++) {
        const a = (i / 72) * TAU;
        const long = i % 6 === 0;
        const len = long ? R * 0.05 : R * 0.022;
        ctx.strokeStyle = rgba(CYAN, (long ? 0.55 : 0.2) * dim);
        ctx.lineWidth = (long ? 1.6 : 1) * dpr;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * rt, Math.sin(a) * rt);
        ctx.lineTo(Math.cos(a) * (rt - len), Math.sin(a) * (rt - len));
        ctx.stroke();
      }
      ctx.restore();

      ctx.strokeStyle = rgba(CYAN, 0.16 * dim);
      ctx.lineWidth = dpr;
      ctx.beginPath();
      ctx.arc(0, 0, R * 0.8, 0, TAU);
      ctx.stroke();

      // scanning sweep while armed / listening
      if ((phase === "wake" || phase === "listening") && "createConicGradient" in ctx) {
        const cg = ctx.createConicGradient(sweep, 0, 0);
        cg.addColorStop(0, rgba(CYAN, phase === "listening" ? 0.22 : 0.12));
        cg.addColorStop(0.12, rgba(CYAN, 0));
        cg.addColorStop(1, rgba(CYAN, 0));
        ctx.fillStyle = cg;
        ctx.beginPath();
        ctx.arc(0, 0, R * 0.8, 0, TAU);
        ctx.fill();
      }

      // red arc segments
      ctx.save();
      ctx.rotate(rot2);
      ctx.lineCap = "round";
      ctx.shadowColor = rgba(RED, 0.9);
      ctx.shadowBlur = 14 * dpr * (0.4 + energy);
      ctx.strokeStyle = rgba(RED, (0.5 + 0.45 * energy) * dim);
      ctx.lineWidth = 2.4 * dpr;
      for (const [a, l] of ARCS) {
        ctx.beginPath();
        ctx.arc(0, 0, R * 0.74, a, a + l);
        ctx.stroke();
      }
      ctx.restore();

      // dashed accent ring
      ctx.save();
      ctx.rotate(rot3);
      ctx.setLineDash([3 * dpr, 9 * dpr]);
      ctx.strokeStyle = rgba(accent, (0.32 + 0.45 * energy) * dim);
      ctx.lineWidth = 1.4 * dpr;
      ctx.beginPath();
      ctx.arc(0, 0, R * 0.66, 0, TAU);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();

      // reactive waveform ring
      const baseR = R * 0.5;
      const amp = (phase === "speaking" ? energy * 0.17 : phase === "listening" ? energy * 0.08 : 0.012) * R;
      ctx.beginPath();
      for (let i = 0; i <= wave.length; i++) {
        const idx = i % wave.length;
        const a = (idx / wave.length) * TAU;
        const n =
          Math.sin(a * 3 + now / 300) * 0.5 + Math.sin(a * 7 - now / 170) * 0.33 + Math.sin(a * 13 + now / 90) * 0.17;
        wave[idx] += (n * amp - wave[idx]) * 0.35;
        const rr = baseR + wave[idx];
        const x = Math.cos(a) * rr;
        const y = Math.sin(a) * rr;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.shadowColor = rgba(RED, 0.85);
      ctx.shadowBlur = 16 * dpr;
      ctx.strokeStyle = rgba(RED, 0.75 * dim);
      ctx.lineWidth = 1.6 * dpr;
      ctx.stroke();
      ctx.shadowBlur = 0;

      // core orb
      const coreR = R * (0.24 + 0.1 * energy);
      const g = ctx.createRadialGradient(0, 0, 0, 0, 0, coreR * 1.55);
      g.addColorStop(0, rgba(HOT, 0.95 * dim));
      g.addColorStop(0.18, rgba(PINK, 0.9 * dim));
      g.addColorStop(0.45, rgba(RED, 0.85 * dim));
      g.addColorStop(0.75, rgba(RED, 0.22 * dim));
      g.addColorStop(1, rgba(RED, 0));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(0, 0, coreR * 1.55, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = rgba([255, 205, 210], 0.45 * dim);
      ctx.lineWidth = dpr;
      ctx.beginPath();
      ctx.arc(0, 0, coreR * 0.62, 0, TAU);
      ctx.stroke();

      // particles
      if (phase === "thinking" || phase === "listening" || phase === "speaking") {
        const pspeed = phase === "thinking" ? 2.4 : 0.8;
        for (const p of particles) {
          p.a += dt * p.s * pspeed * speed;
          const rr = R * p.r;
          const size = (0.8 + p.z * 1.8) * dpr;
          ctx.fillStyle = rgba(p.z > 0.62 ? CYAN : RED, 0.35 + 0.55 * p.z);
          ctx.beginPath();
          ctx.arc(Math.cos(p.a) * rr, Math.sin(p.a) * rr, size, 0, TAU);
          ctx.fill();
        }
      }
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, []);

  return (
    <button
      ref={wrapRef}
      type="button"
      onClick={onPress}
      aria-label={label}
      className={
        "relative aspect-square rounded-full outline-offset-8 transition-[width] duration-500 " +
        (compact ? "w-[min(46vw,20dvh,230px)] min-w-[130px]" : "w-[min(72vw,34dvh,340px)] min-w-[180px]")
      }
    >
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" aria-hidden="true" />
    </button>
  );
}

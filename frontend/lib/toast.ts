"use client";

import { createStore } from "./store";

export interface Toast {
  id: number;
  kind: "info" | "success" | "error";
  text: string;
}

export const toasts = createStore<{ items: Toast[] }>({ items: [] });

let counter = 0;

export function toast(text: string, kind: Toast["kind"] = "info", ms = 4200): void {
  const id = ++counter;
  toasts.set((s) => ({ items: [...s.items.slice(-2), { id, kind, text }] }));
  window.setTimeout(() => {
    toasts.set((s) => ({ items: s.items.filter((t) => t.id !== id) }));
  }, ms);
}

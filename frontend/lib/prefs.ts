"use client";

export type RecognitionLang = "en-IN" | "ur-PK" | "hi-IN" | "en-US" | "en-GB";

export interface Prefs {
  lang: RecognitionLang;
  wakeWord: boolean;
  voiceReplies: boolean;
  conversationMode: boolean;
  bargeIn: boolean;
}

export const DEFAULT_PREFS: Prefs = {
  lang: "en-IN",
  wakeWord: true,
  voiceReplies: true,
  conversationMode: true,
  bargeIn: true,
};

const KEY = "ultron:prefs";

export function loadPrefs(): Prefs {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULT_PREFS };
    return { ...DEFAULT_PREFS, ...(JSON.parse(raw) as Partial<Prefs>) };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function savePrefs(prefs: Prefs): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {
    /* private mode / storage blocked: preferences just won't persist */
  }
}

export function readLocal<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function writeLocal(key: string, value: unknown): void {
  try {
    if (value === undefined || value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* ignore */
  }
}

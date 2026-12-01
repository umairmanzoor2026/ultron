"use client";

// Thin wrapper around the Web Speech API (SpeechRecognition).
// Each `start()` creates a fresh single-utterance session — the most reliable
// mode across Chrome desktop, Android Chrome and Safari.

interface RecognitionAlternative {
  transcript: string;
}
interface RecognitionResult {
  isFinal: boolean;
  0: RecognitionAlternative;
  length: number;
}
interface RecognitionEvent {
  resultIndex: number;
  results: ArrayLike<RecognitionResult>;
}
interface RecognitionErrorEvent {
  error: string;
}
interface BrowserRecognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((e: RecognitionEvent) => void) | null;
  onerror: ((e: RecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  onspeechstart?: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type RecognitionCtor = new () => BrowserRecognition;

function getCtor(): RecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function speechSupported(): boolean {
  return getCtor() !== null;
}

export interface ListenHandlers {
  lang: string;
  onInterim?: (text: string) => void;
  onFinal?: (text: string) => void;
  onSpeech?: () => void;
  /** Always called once per session. */
  onEnd?: (info: { heard: boolean; error?: string }) => void;
}

export class Recognizer {
  private rec: BrowserRecognition | null = null;
  private session = 0;

  get active(): boolean {
    return this.rec !== null;
  }

  start(handlers: ListenHandlers): boolean {
    const Ctor = getCtor();
    if (!Ctor) return false;
    this.abort();
    const id = ++this.session;
    const rec = new Ctor();
    rec.lang = handlers.lang;
    rec.continuous = false;
    rec.interimResults = true;
    rec.maxAlternatives = 1;

    let finalText = "";
    let interim = "";
    let error: string | undefined;
    let ended = false;
    let stopRequested = false;

    rec.onresult = (event) => {
      if (id !== this.session) return;
      let interimNow = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        const text = result[0]?.transcript ?? "";
        if (result.isFinal) finalText += text;
        else interimNow += text;
      }
      interim = interimNow;
      const live = `${finalText} ${interimNow}`.trim();
      if (live) handlers.onInterim?.(live);
    };
    rec.onspeechstart = () => {
      if (id === this.session) handlers.onSpeech?.();
    };
    rec.onerror = (event) => {
      error = event.error;
    };
    rec.onend = () => {
      if (ended) return;
      ended = true;
      if (this.rec === rec) this.rec = null;
      if (id !== this.session && !stopRequested) return;
      let text = finalText.trim();
      if (!text && stopRequested && interim.trim()) text = interim.trim();
      if (text) handlers.onFinal?.(text);
      handlers.onEnd?.({ heard: !!text, error });
    };

    (rec as BrowserRecognition & { _stop?: () => void })._stop = () => {
      stopRequested = true;
    };

    try {
      rec.start();
    } catch (err) {
      ended = true;
      handlers.onEnd?.({ heard: false, error: (err as Error)?.name === "InvalidStateError" ? "busy" : "start-failed" });
      return false;
    }
    this.rec = rec;
    return true;
  }

  /** Stop listening but still deliver what was heard. */
  stop(): void {
    const rec = this.rec as (BrowserRecognition & { _stop?: () => void }) | null;
    if (!rec) return;
    rec._stop?.();
    try {
      rec.stop();
    } catch {
      /* ignore */
    }
  }

  /** Stop immediately and discard. */
  abort(): void {
    const rec = this.rec;
    if (!rec) return;
    this.rec = null;
    this.session++;
    try {
      rec.abort();
    } catch {
      /* ignore */
    }
  }
}

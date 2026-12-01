// Splits a streaming reply into speakable chunks so TTS can start on the
// first sentence while Gemini is still writing the rest.

const ABBREVIATIONS = new Set([
  "mr", "mrs", "ms", "dr", "sr", "jr", "st", "vs", "etc", "eg", "e.g", "ie", "i.e", "no", "approx",
  "a.m", "p.m", "am", "pm", "u.s", "u.k", "inc", "ltd", "co", "rs", "fig", "jan", "feb", "mar", "apr",
  "jun", "jul", "aug", "sep", "sept", "oct", "nov", "dec",
]);

const FIRST_MIN = 6; // speak the first sentence ASAP
const NEXT_MIN = 60; // later chunks: fewer, larger TTS requests
const HARD_MAX = 240; // break long run-on text at a comma/space

function isBoundary(text: string, i: number): boolean {
  const ch = text[i];
  if (ch === "\n") return true;
  if (!".!?।".includes(ch)) return false;
  const next = text[i + 1];
  if (next === undefined) return false; // wait for more text
  if (!/[\s"'”’)\]]/.test(next)) return false; // "3.5", "e.g.x"
  if (ch === ".") {
    const word = text.slice(0, i).split(/\s+/).pop()?.toLowerCase().replace(/^[("'“‘]+/, "") ?? "";
    if (ABBREVIATIONS.has(word) || /^\d+$/.test(word) || word.length === 1) return false;
  }
  return true;
}

export class SentenceChunker {
  private buffer = "";
  private emitted = 0;

  push(delta: string): string[] {
    this.buffer += delta;
    const out: string[] = [];
    for (;;) {
      const cut = this.findCut();
      if (cut < 0) break;
      const chunk = this.buffer.slice(0, cut).trim();
      this.buffer = this.buffer.slice(cut);
      if (chunk) {
        out.push(chunk);
        this.emitted++;
      }
    }
    return out;
  }

  flush(): string | null {
    const rest = this.buffer.trim();
    this.buffer = "";
    if (rest) this.emitted++;
    return rest || null;
  }

  reset(): void {
    this.buffer = "";
    this.emitted = 0;
  }

  private findCut(): number {
    const min = this.emitted === 0 ? FIRST_MIN : NEXT_MIN;
    const text = this.buffer;
    for (let i = 0; i < text.length; i++) {
      if (isBoundary(text, i)) {
        let end = i + 1;
        while (end < text.length && /["'”’)\]]/.test(text[end])) end++;
        if (end >= min) return end;
      }
    }
    if (text.length > HARD_MAX) {
      const window = text.slice(0, HARD_MAX);
      const comma = Math.max(window.lastIndexOf(", "), window.lastIndexOf("; "), window.lastIndexOf(" — "));
      if (comma > 40) return comma + 1;
      const space = window.lastIndexOf(" ");
      if (space > 40) return space;
    }
    return -1;
  }
}

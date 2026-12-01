// Turn chat text into something pleasant for a TTS voice to read out.

const EMOJI = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{FE0F}\u{200D}]/gu;

export function toSpeakable(input: string): string {
  let text = input || "";
  text = text.replace(/```[\s\S]*?```/g, " ");
  text = text.replace(/`([^`]*)`/g, "$1");
  text = text.replace(/!\[[^\]]*]\([^)]*\)/g, " ");
  text = text.replace(/\[([^\]]+)]\((?:https?:\/\/)[^)]+\)/g, "$1");
  text = text.replace(/https?:\/\/\S+/g, " ");
  text = text.replace(/^\s{0,3}#{1,6}\s+/gm, "");
  text = text.replace(/^\s*[-*•]\s+/gm, "");
  text = text.replace(/^\s*(\d+)[.)]\s+/gm, "$1. ");
  text = text.replace(/(\*\*|__)(.*?)\1/g, "$2");
  text = text.replace(/(^|\s)[*_]([^*_\n]+)[*_](?=\s|$|[.,!?])/g, "$1$2");
  text = text.replace(EMOJI, "");
  text = text.replace(/\s*\n+\s*/g, ". ").replace(/\.\s*\./g, ".");
  text = text.replace(/\s{2,}/g, " ");
  return text.trim();
}

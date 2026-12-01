// Wake phrase detection for "Hey Ultron" (and common speech-recognition misspellings).

const GREETING = "(?:hey|hay|hei|hai|hi|hello|ok|okay|oye|a|he)";
const NAME =
  "(?:ultron|ultrons|ultran|ultrone|ultroan|altron|alltron|aultron|ul\\s?tron|al\\s?tron|ultra\\s?on|ultra\\s?n|ultronn)";
const NAME_HI = "(?:अल्ट्रॉन|अल्ट्रोन|अल्ट्रान|उल्ट्रॉन|उल्ट्रोन|अल्ट्रोंन)";
const GREETING_HI = "(?:हे|है|हाय|ओके|हेलो)";
const NAME_UR = "(?:الٹرون|الٹران|التران|الٹرن|الٹروں)";
const GREETING_UR = "(?:ہے|ہائے|ہیلو|اوکے)";

// "hey ultron ..." anywhere, or "ultron ..." at the very start.
const WITH_GREETING = new RegExp(`(?:^|[\\s,.!?])${GREETING}[\\s,]*${NAME}(?![a-z])[\\s,.!?:;-]*`, "i");
const AT_START = new RegExp(`^\\s*${NAME}(?![a-z])[\\s,.!?:;-]*`, "i");
const HINDI = new RegExp(`(?:${GREETING_HI}\\s*)?${NAME_HI}[\\s,.!?।:;-]*`);
const URDU = new RegExp(`(?:${GREETING_UR}\\s*)?${NAME_UR}[\\s,.!?؟،:;-]*`);

export interface WakeResult {
  matched: boolean;
  /** Whatever was said after the wake phrase (may be empty). */
  command: string;
}

export function detectWake(transcript: string): WakeResult {
  const text = (transcript || "").trim();
  if (!text) return { matched: false, command: "" };
  for (const re of [WITH_GREETING, AT_START, HINDI, URDU]) {
    const m = re.exec(text);
    if (m) {
      const command = text.slice(m.index + m[0].length).trim();
      return { matched: true, command };
    }
  }
  return { matched: false, command: "" };
}

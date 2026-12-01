export type Phase = "inactive" | "idle" | "wake" | "listening" | "thinking" | "speaking";

export interface CalendarEvent {
  id: string;
  title: string;
  start: string | null;
  end: string | null;
  allDay: boolean;
  location?: string | null;
  meetLink?: string | null;
  htmlLink?: string | null;
  attendees?: number;
}

export interface Channel {
  id: string;
  title: string;
  handle?: string | null;
  thumbnail?: string | null;
  subscribers: number | null;
  views: number | null;
  videos: number | null;
}

export interface Video {
  id: string;
  title: string;
  publishedAt: string;
  thumbnail?: string | null;
  views: number | null;
  likes: number | null;
  comments: number | null;
  url: string;
}

export interface Delta {
  since: string;
  subscribers: number | null;
  views: number | null;
  videos: number | null;
}

export interface Source {
  title: string;
  url: string;
}

export interface Memory {
  id: string;
  category: string;
  content: string;
  source: string;
  createdAt: number;
  updatedAt: number;
}

export interface PendingAction {
  kind: "create_event";
  args: Record<string, unknown>;
}

export interface PrayerInfo {
  date: string;
  city: string;
  country: string;
  timezone: string;
  method: string;
  school: string;
  times: Record<"Fajr" | "Dhuhr" | "Asr" | "Maghrib" | "Isha", string>;
  sunrise: string;
  imsak: string;
  hijri: { day: string; month: string; monthNumber: number; year: string; text: string };
  ramadan: boolean;
  isFriday: boolean;
  now: string;
  next: { name: string; time: string; inMinutes: number };
}

export interface DesktopTask {
  action: string;
  [key: string]: unknown;
}

export interface EmailSummary {
  id: string;
  from: string;
  subject: string;
  date: string;
  snippet: string;
  unread: boolean;
  link: string;
}

export type Card =
  | { kind: "prayer"; prayer: PrayerInfo }
  | { kind: "emails"; emails: EmailSummary[] }
  | { kind: "gmail_draft"; draft: { to: string; subject: string; link: string } }
  | { kind: "desktop_approval"; task: DesktopTask; summary: string; state?: "pending" | "running" | "done" | "denied" | "failed"; result?: string }
  | { kind: "calendar_events"; date: string; days: number; events: CalendarEvent[] }
  | { kind: "calendar_created"; event: CalendarEvent; undone?: boolean }
  | { kind: "permission"; permission: string; label: string; pending?: PendingAction | null }
  | { kind: "connect_google"; message?: string }
  | { kind: "youtube"; channel: Channel; videos: Video[]; delta: Delta | null }
  | { kind: "sources"; sources: Source[] }
  | { kind: "memory"; added: string[]; updated: string[]; removed: string[] };

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  createdAt: number;
  status?: "streaming" | "done" | "error";
  tool?: string | null;
  cards?: Card[];
  error?: string;
  inputMode?: "voice" | "text";
  /** A screen/camera frame was sent with this message. */
  sight?: "screen" | "camera";
}

export interface MeInfo {
  authRequired: boolean;
  googleConfigured: boolean;
  authenticated: boolean;
  allowed: boolean;
  user: { email: string; name: string; picture?: string | null } | null;
  permissions: {
    calendarRead: boolean;
    calendarWrite: boolean;
    youtubeRead: boolean;
    youtubeWrite: boolean;
    gmailRead: boolean;
    gmailCompose: boolean;
  };
}

export interface StatusInfo {
  gemini: boolean;
  model: string;
  elevenlabs: boolean;
  ttsModel: string;
  googleOAuth: boolean;
  sessionSecret: boolean;
  storage: "redis" | "file" | "ephemeral";
  authRequired: boolean;
  allowlist: boolean;
  deployed: boolean;
}

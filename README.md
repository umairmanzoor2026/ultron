# ULTRON — personal voice AI assistant

Dark, futuristic voice assistant you can install on your phone.
**Frontend:** Next.js 16 + Tailwind (PWA) · **Backend:** Python FastAPI · **Brain:** Gemini · **Voice:** ElevenLabs · **Hosting:** Vercel (Services)

```
Ultron/
├── frontend/        Next.js app (UI, voice engine, PWA)
├── backend/         FastAPI app (all API keys live here only)
│   ├── app/         routes, Gemini, Google OAuth, memory, ...
│   └── tests/       pytest suite
├── scripts/         make_icons.py (regenerates PWA icons)
├── vercel.json      Vercel Services: /api/* → backend, everything else → frontend
└── .env.example     every environment variable, documented
```

## Features
- **Voice:** tap the mic, or say **“Hey Ultron”** while the app is open (English, Hinglish/Roman Urdu, Urdu, Hindi). Replies stream sentence by sentence through **ElevenLabs** so Ultron starts talking fast. If ElevenLabs is unavailable it falls back to the browser voice.
- **Brain:** Gemini (`gemini-3.8-flash` by default — Google no longer offers 2.5 Flash to new users). Confident, slightly dramatic, short replies; calls you “Boss”; mirrors your Hinglish.
- **Islamic values:** Ultron greets with *Assalam o Alaikum*, uses InshaAllah/MashaAllah naturally, never suggests anything haram (alcohol, riba, gambling…) and offers halal alternatives. Market notes flag Shariah concerns.
- **Namaz:** today's prayer times, the next prayer, the Hijri date, Jumu'ah on Fridays and Sehri/Iftar in Ramadan — on Home, in the morning brief and by voice (“agli namaz kab hai?”). Meetings that clash with namaz are pointed out. Set your city, calculation method and Asr school (Hanafi or Shafi'i) in **Settings → Faith & prayer**. Times come from the free [Aladhan API](https://aladhan.com/prayer-times-api) (no key needed).
- **Live mode:** tap **Go live** and talk hands-free — Ultron keeps listening between turns; talk over it to interrupt; say “bas” or “stop” to end.
- **Sees what you see:** **Show screen** (laptop) or **Camera** (phone) — the current frame goes with every question (“ye error kya hai?”).
- **Controls your Mac:** run `npm run desktop` in a second terminal. Ultron can open apps and links, look at your screen, set the volume, play/pause music and show notifications. Typing and key presses always need your **Approve** tap. First time: allow your Terminal app in System Settings → Privacy & Security → **Screen Recording** and **Accessibility**. Fixed action list only — no arbitrary commands.
- **To-dos & reminders:** “kal 5 baje media kit bhejne ka reminder lagao”. Listed on the Memory page; reminders are spoken in the open app and shown as Mac notifications by the desktop helper.
- **Gmail:** “aaj ke unread emails batao”, “Ali ko sponsor deck ka email draft karo”. Read + **drafts only — Ultron can never send email.**
- **Memory:** facts are extracted automatically after each chat. The most relevant ones go with every request. Edit or delete them on the **Memory** page.
- **Google (read-only first):** calendar and YouTube are read-only at sign-in. Creating events and posting comment replies ask for extra permission the first time you use them.
  - Calendar: “aaj ka schedule?”, “meeting kal 4 baje set karo” (comes with an **Undo** button).
  - YouTube: channel stats, latest videos, top comments, AI video ideas and titles, AI reply drafts. **Nothing is posted until you tap “Approve & post”.**
- **Meeting mode:** records the room in 1-minute chunks, transcribes them while the meeting continues, then writes a summary with action items and saves it to memory.
- **Morning brief:** one tap gives you today’s calendar, YouTube numbers and a Google-Search-grounded brief on your watchlist, read out loud. It is always labelled **“General info, not investment advice.”**

## Run it locally

Prerequisites: Node 20+, Python 3.12+ and [uv](https://docs.astral.sh/uv/).

```bash
npm run setup
```

Add your keys to `.env.local` in the repo root. It was created for you with a random `SESSION_SECRET` already filled in, and `.env.example` explains every variable.

```bash
npm run dev
```

Open http://localhost:3000, tap the core, then talk. `npm run dev` starts Next.js on :3000 and FastAPI on :8000; Next.js proxies `/api/*` to FastAPI.
Use Chrome or Edge on desktop or Android, or Safari on iPhone, for voice input. Locally you can chat before setting up Google; Calendar and YouTube need the OAuth steps below.

Other commands: `npm test` (backend tests), `npm run lint`, `npm run typecheck`, `npm run build`.

## Google Cloud setup (OAuth, Calendar, YouTube)

1. Open https://console.cloud.google.com and create a project.
2. **APIs & Services → Library:** enable **YouTube Data API v3**, **Google Calendar API** and **Gmail API**.
3. **Google Auth Platform → Branding / Audience:** set up the consent screen.
   - User type **External**. App name “Ultron”, plus your email.
   - **Audience → Test users:** add your Gmail.
   - Recommended: once it works, click **Publish app (In production)**. In “Testing” mode Google expires refresh tokens after **7 days**, so you’d have to sign in again weekly. A personal app doesn’t need Google’s verification: you’ll just see a “Google hasn’t verified this app” screen. Click **Advanced → Go to Ultron**.
4. **Clients → Create client → Web application.**
   - **Authorized JavaScript origins:** `http://localhost:3000` and `https://YOUR-APP.vercel.app`
   - **Authorized redirect URIs:**
     - `http://localhost:3000/api/auth/callback`
     - `https://YOUR-APP.vercel.app/api/auth/callback`
5. Copy the Client ID and secret into `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.

Scopes requested: `openid email profile`, `calendar.events.readonly` and `youtube.readonly`. When needed, the app also asks for `calendar.events` (create events), `youtube.force-ssl` (post replies you approved), `gmail.readonly` (read email) and `gmail.compose` (save drafts — never send).

## Deploy to Vercel

1. Push the repo to GitHub. `.gitignore` already excludes `.env.local`, `.data/`, `.venv/` and `node_modules/`.
   ```bash
   git add . && git commit -m "ULTRON" && git branch -M main
   git remote add origin https://github.com/YOU/ultron.git && git push -u origin main
   ```
2. On vercel.com, click **Add New → Project** and import the repo. Set **Framework Preset: Services** (Vercel reads `vercel.json`). Leave Root Directory as the repo root.
3. **Storage → Create → Upstash (Redis) → connect it to the project.** This injects `KV_REST_API_URL` and `KV_REST_API_TOKEN` so memory persists and syncs across your phone and laptop.
4. Under **Settings → Environment Variables**, add (Production and Preview):
   - `GEMINI_API_KEY`, `GEMINI_MODEL=gemini-3.8-flash`, `GEMINI_FALLBACK_MODELS=gemini-3.5-flash-lite,gemini-3.1-flash-lite`
   - `ELEVENLABS_API_KEY`, `ELEVENLABS_VOICE_ID`, `ELEVENLABS_MODEL_ID=eleven_flash_v2_5`
   - `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`
   - `SESSION_SECRET` (a new one: `openssl rand -base64 32`)
   - `APP_URL=https://YOUR-APP.vercel.app` (no trailing slash; must match the redirect URI)
   - `DESKTOP_AGENT_TOKEN` (same value as in your `.env.local`, if you use the Mac helper — then run it with `python3 desktop/ultron_desktop.py --url https://YOUR-APP.vercel.app`)
   - `ALLOWED_EMAILS=you@gmail.com`. **Required:** the deployed app refuses everyone until this is set.
5. **Deploy**, or redeploy after adding the variables.
6. Add your real `https://YOUR-APP.vercel.app` URLs to the Google OAuth client (step 4 above), if you haven’t already.
7. On your phone, open the URL and add it to your home screen: Safari **Share → Add to Home Screen**, or Chrome **⋮ → Install app**.

If only the frontend deploys, run `vercel project update --framework services` or change the preset in the dashboard, then redeploy.

## Security
- All keys are read only by the Python backend, from `.env.local` or Vercel env vars. The frontend never receives them; the build was checked for leaks.
- Google tokens sit in an **AES-256-GCM encrypted, HttpOnly** cookie. Sign-in uses PKCE and a state check, and redirects only go back to paths inside the app.
- Deployed, every API route requires a signed-in Google account listed in `ALLOWED_EMAILS`.
- API responses are `no-store`. The service worker never caches `/api/*`.

## Good to know
- **Wake word** works only while Ultron is open and in front (browsers don’t allow background listening). On Android, Chrome plays a short sound each time the mic restarts.
- **Meeting mode** keeps the screen awake. Keep Ultron in front during the call, and tell participants you’re recording.
- YouTube rounds public subscriber counts, so day-over-day changes can look coarse.
- When Gemini is overloaded, Ultron automatically switches to the backup models in `GEMINI_FALLBACK_MODELS` for a couple of minutes.
- If Google retires `gemini-3.8-flash`, set `GEMINI_MODEL` to a current Flash model from AI Studio.
- Hinglish voice quality: try `ELEVENLABS_MODEL_ID=eleven_multilingual_v2` (a bit slower).

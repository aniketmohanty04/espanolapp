# ¡Aventura Española! — Spanish Level I Learning Adventure

**¡Aventura Española!** is a full-stack educational Spanish Level I (A1) learning web application designed for university and self-paced learners exploring Spain through interactive city missions, teacher-managed coursework, and AI-guided feedback.

The curriculum aligns with the academic **BAESP101 Spanish Level I** syllabus (15 Lecture Hours) alongside communicative foundations from **Nuevo Español sin Fronteras (ESF 1)** and **Aula Internacional 1**.

---

## Key Features & Screens

1. **Authentication & First-Time Guided Tour (`AuthScreen`, `TutorialScreen`)**
   - College ID/email and password registration & login backed by `/api/player`.
   - New registrations skip character customization and see the **Sofía guided tour** (`/game-art/sofia.webp`, 6-step keyboard-accessible modal overlay) **once** on first sign-up; returning logins (2nd time onward) go straight to the Spain hub (still replayable anytime from Settings).
2. **Journey Hub & Illustrated World Map (`JourneyHub`, `WorldMap`, `CityScreen`)**
   - Warm editorial hub with `Module 1`–`Module 5` tabs, vibrant 15-city carousel cards, interactive Iberian peninsula map, and inline **Camino AI** panel.
   - Opens each city's learning path before lessons, with tier previews (`LevelDetailsModal`), boss mission readiness, and cloud progress sync.
3. **Interactive Question Engine & Spanish I Bank (`LevelModal`, `BossMissionModal`, `CityUnlockModal`, [docs/spanish-i-practice.md](docs/spanish-i-practice.md))**
   - Supports multiple-choice, fill-in-the-blank (with on-screen Spanish accent bar `á é í ó ú ñ ¿ ¡`), word ordering, interactive dialogues, listening, speaking, and true/false questions.
   - **Integrated Spanish I Bank**: **2,145 active MCQs** adapted from 42 papers (`1,140` inside the 150 city lessons, `523` in balanced 15–50 question boss missions, and `482` in Assignments practice) plus **118 reading questions** across 14 passages and **82 written prompts**.
   - **Unfinished Lesson Saving**: Pauses and resumes in-progress lessons without losing answers.
   - **Teacher Question Fidelity & Keywords**: Teacher-published questions and keywords are delivered verbatim; when no teacher keywords exist on a question, the hint button shows `"No keyword provided by teacher (No coins deducted)"` and blocks any coin deduction.
   - **Boss Missions**: Require an **80% mastery threshold** across balanced difficulty tiers to unlock the next city and earn completion rewards.
4. **Coursework, Review & Assessment**
   - **Assignments & Spanish I Practice (`/quiz`, `AssignmentsPage`, `PracticeBook`, `ExamPractice`)**: Scheduled timed/open assignments (`MCQ`, `Fill-in-the-Blank`, `Written`, `Surprise Test`) synced live from your instructor's roster with server-side grading, alongside the **482 practice MCQs** and **82 written prompts** filterable by module, city, and topic with saved drafts.
   - **Cuaderno de Repaso (`/vocabulary`, `ReviewNotebookModal`)**: Bilingual Spanish/English mistake notebook that tracks incorrect lesson **and** assignment answers with grammar explanations and spaced practice (`+25 XP` upon mastery), with mobile-first practice layout.
   - **Module Study Plan (`/verbs`, `StudyPlanModal`)**: System-tracked progress checklist grouped across Modules 1–5 (`15 cities` / `150 levels` + boss missions).
   - **BAESP101 Syllabus Coverage & Final Exam (`SyllabusCoverageModal`, `FinalAssessmentModal`)**: 37-topic coverage tracker and cumulative 30-question Level I assessment.

---

## Economy & Safeguards

| Action / Feature | Coin / XP Rule | Safeguard |
|---|---|---|
| **First-Attempt Correct Answer** | `+100 coins` | Idempotent tracking prevents replay farming |
| **Completed NPC Dialogue** | `+250 coins` | One-time reward per dialogue ID |
| **City Boss Victory Bonus** | `+500 coins` | Granted once per city completion (`>= 80%`) |
| **Mistake Mastery (Notebook)** | `+25 XP` | Awarded once per mastered mistake |
| **Vocabulary Keyword Hint** | `500 coins` *(or `0`)* | Refuses deduction & displays `"No keyword provided by teacher (No coins deducted)"` when empty |
| **Full Question Translation & Grammar Rules** | `0 coins` | Locked while unanswered; unlocked free after submission |

All server state updates in `PUT /api/player` verify HMAC-signed session cookies and validate authoritative bounds.

---

## AI Tutor & Spanish Speech

- **Camino AI Companion (`/api/camino-chat`, [docs/CAMINO_AI_COMPANION.md](docs/CAMINO_AI_COMPANION.md))**:
  - Powered by Google Gemini on the server (`GEMINI_API_KEY` stays strictly private).
  - Locked during unanswered active quiz questions to maintain academic integrity; unlocks during review to explain mistakes in plain English with A1 present-tense examples.
  - Enforces DB-backed atomic per-user and per-IP rate limiting (`20 requests / 60s` per user).
- **Dual-Locale Spanish Speech (`/api/spanish-tts` & `SpanishPronunciationModal`)**:
  - Listen to questions, choices, and individual Spanish words in **Peninsular (`es-ES`)** or **Mexican (`es-MX`)** Spanish with per-IP (`40/min`) and per-user (`60/min`) rate limiting.
- **Azure AI Speech Pronunciation Assessment (`supabase/functions/assess-pronunciation`)**:
  - Supabase Edge Function converting microphone audio to 16 kHz mono PCM WAV and evaluating pronunciation (`Accuracy`, `Fluency`, `Completeness`, phoneme/word feedback) in `es-ES` / `es-MX`, with labeled offline estimation when server keys are absent.

---

## 15 Cities & A1 Syllabus Map

| # | City | Region | Syllabus Module & Grammar Focus |
|:---:|:---|:---|:---|
| 1 | Madrid | Comunidad de Madrid | Module 1: Greetings, Alphabet, Personal Info & `SER` |
| 2 | Toledo | Castilla-La Mancha | Module 1: Professions, Days of the Week, Numbers 1–100 & `SER` |
| 3 | Salamanca | Castilla y León | Module 1: Synthesis, Numbers up to 100,000, Articles & Adjectives |
| 4 | Segovia | Castilla y León | Module 2: Rooms & Colors, `ESTAR` vs `SER` |
| 5 | Sevilla | Andalucía | Module 2: Family, `TENER`, Age & Regular `-AR` Verbs |
| 6 | Granada | Andalucía | Module 2: Directions, Prepositions of Place & `-ER` / `-IR` Verbs |
| 7 | Córdoba | Andalucía | Module 3: Telling Time, Months, Dates & `HAY` |
| 8 | Málaga | Andalucía | Module 3: Weather, `HACER` & Climate Expressions |
| 9 | Cádiz | Andalucía | Module 3: Preferences (`GUSTAR`), Possessives & `MUY` vs `MUCHO` |
| 10 | Valencia | Comunidad Valenciana | Module 4: Daily Routines & Reflexive Verbs |
| 11 | Barcelona | Cataluña | Module 4: Schedules, Campus, Neighborhoods & Transit |
| 12 | Zaragoza | Aragón | Module 4: Describing People, Traits & `SABER` + Infinitive |
| 13 | Bilbao | País Vasco | Module 5: Food, Tapas, Drinks, `IR` & Contraction `AL` |
| 14 | San Sebastián | País Vasco | Module 5: Restaurant Ordering, Opinions & `QUERER` |
| 15 | Santiago de Compostela | Galicia | Module 5: City Locations & Modal Verb `PODER` |

---

## Role-Based Portals & Security Architecture

### 1. Student Platform (`/`, `/map`, `/quiz`, `/vocabulary`, `/verbs`, `/settings`)
- Passwords are hashed server-side with Node `crypto.scrypt` (`N=16384, r=8, p=1`) and timed-safe comparison; sessions use signed `HttpOnly` HMAC-SHA256 cookies (`aventura_player_token`).
- Failed logins trigger atomic PostgreSQL lockouts via `check_action_rate_limit`.
- Local `localStorage` caches allow offline play and auto-sync to Supabase when signed in.

### 2. Teacher Admin Portal (`/admin/login?key=...` → `/admin/dashboard`)
- **Layer 1 (Cloaked URL Portal Gate)**: Navigating to `/admin` or `/admin/login` without a valid `?key=` returns a `404` page (`NotFoundScreen`). With `?key=`, the client strips the key from browser history and exchanges it over `POST /api/admin/login` for a short-lived `HttpOnly` gate cookie.
- **Layer 2 (Individual Instructor Login)**: Teachers sign in with their own instructor account (`role = 'admin'` in `player_progress` or fallback server credentials) to obtain a teacher session cookie.
- **Capabilities**: Redesigned editorial UI matching the Student portal (`src/components/admin.css`), with `Questions`, `Levels`, `Tester`, and `Assignments` tabs, full core + practice-bank question parity (`Practice bank` / `Practice override` badges), isolated per-teacher student roster, curriculum & keyword editor across all 15 cities (plus JSON export/import & one-click factory reset), Assignments & Surprise Tests CRUD with student submission grading, interactive question tester, live cross-tab synchronization, and immutable `audit_log` tracking.

### 3. Secret Master Super-Admin Console
- Protected by a server-verified secret URL path (`SUPER_ADMIN_PATH`) checked via `GET /api/admin/superadmin?action=check-path` so the path string is never exposed in client bundles, HTML files, or `robots.txt`. Visiting `/superadmin` directly returns `404`.
- Authenticated against server-only credentials (`SUPER_ADMIN_USERNAME`, `SUPER_ADMIN_PASSWORD`, `SUPER_ADMIN_JWT_SECRET`) using a separate `aventura_superadmin_token` cookie.
- Provides full oversight across all teachers, unrostered students, curriculum overrides, assignments/submissions, sub-admin account creation/revocation, and exclusive Master-Admin student password reset control.

---

## Tech Stack & Project Structure

- **Frontend**: React 19, TypeScript, Vite 8 (MPA HTML entries for `/`, `/learn`, `/map`, `/verbs`, `/vocabulary`, `/quiz`, `/settings`, `/admin`, `/admin/login`, `/admin/dashboard`), Tailwind CSS v4, Lucide React, Canvas Confetti, `@vercel/speed-insights`
- **Backend / Serverless & Hosting**: Vercel serverless functions under [api/](api/), proxied locally during `npm run dev` via [vite.config.ts](vite.config.ts), with strict security headers and CSP in [vercel.json](vercel.json) (production Speed Insights loads from same-origin `/_vercel/speed-insights/script.js` under `script-src 'self'`). Note: [wrangler.jsonc](wrangler.jsonc) currently mirrors static `./dist` assets only and does not serve `/api/*`.
- **Database & Edge**: Supabase PostgreSQL (strict `service_role` RLS in [supabase/schema.sql](supabase/schema.sql), [supabase/admin_rls.sql](supabase/admin_rls.sql), and [supabase/admin_role_and_audit.sql](supabase/admin_role_and_audit.sql)) + Supabase Edge Function [assess-pronunciation](supabase/functions/assess-pronunciation/index.ts)
- **Local Visual & Static Assets**:
  - `public/game-art/` (`sofia.webp`, `guide-carmen.webp`, `madrid-plaza.webp`, `postcard-barcelona.webp`, `postcard-madrid.webp`, `postcard-sevilla.webp`, `sevilla-fiesta.webp`, `sevilla-landmark.webp`, `spain-route.svg`, `spain-anime-map.webp`, `spain-map.webp`, `spain-sunset.webp`, `spanish-cafe.webp`)
  - `public/practice/` (illustration assets for Spanish I practice prompts) and `public/fonts/`
  - Static public pages: `public/about/`, `public/faq/`, `public/guide/`, `public/syllabus/`, `public/privacy/`, `public/terms/`, `public/cookies/`
- **Documentation**:
  - [docs/spanish-i-practice.md](docs/spanish-i-practice.md) — Spanish I question bank distribution across lessons, bosses, and practice
  - [docs/CAMINO_AI_COMPANION.md](docs/CAMINO_AI_COMPANION.md) — Camino AI architecture and prompt guardrails
  - [docs/FRONTEND_AUDIT.md](docs/FRONTEND_AUDIT.md) — Frontend audit notes

---

## Environment Configuration

Configure variables in your local `.env` (ignored by [.gitignore](.gitignore)) and in your hosting/Vercel project settings. **Never prefix server secrets with `VITE_`.**

### Public Frontend Variables
- `VITE_SUPABASE_URL` — Supabase project URL
- `VITE_SUPABASE_ANON_KEY` — Supabase anon public key

### Server-Only Secrets (`api/` & Edge Functions)
- `SUPABASE_SERVICE_ROLE_KEY` — Supabase service role key for strict backend-only DB access
- `SUPABASE_URL` *(optional if `VITE_SUPABASE_URL` is set)*
- `PLAYER_SESSION_SECRET` — Long random HMAC secret (`>= 16` chars) for player session cookies
- `GEMINI_API_KEY` — Google Gemini API key for Camino AI (`/api/camino-chat`)
- `AZURE_SPEECH_KEY`, `AZURE_SPEECH_REGION` — Azure AI Speech credentials for `assess-pronunciation`
- `ADMIN_ACCESS_KEY` — Shared URL `?key=` portal gate secret for `/admin/login`
- `ADMIN_JWT_SECRET` — Long random HMAC secret (`>= 16` chars) for teacher admin tokens
- `ADMIN_EMAIL`, `ADMIN_SECRET_KEY` *(optional fallback primary admin credentials)*
- `SUPER_ADMIN_PATH`, `SUPER_ADMIN_USERNAME`, `SUPER_ADMIN_PASSWORD`, `SUPER_ADMIN_JWT_SECRET` — Server-verified secret console route & credentials
- `ALLOWED_ORIGINS` *(optional comma-separated extra trusted CORS origins)*

### Database Setup (Supabase SQL Editor)
Run these SQL scripts in order on your Supabase project:
1. [supabase/schema.sql](supabase/schema.sql) (`player_progress`, `gemini_rate_limits`, atomic rate-limit RPCs)
2. [supabase/admin_rls.sql](supabase/admin_rls.sql) (`curriculum_content` & strict RLS lockdown)
3. [supabase/admin_role_and_audit.sql](supabase/admin_role_and_audit.sql) (`role` column guard & immutable `audit_log`)

For pronunciation assessment on Supabase Edge Functions:
```bash
supabase secrets set AZURE_SPEECH_KEY=your_key AZURE_SPEECH_REGION=eastus
supabase functions deploy assess-pronunciation
```

---

## Local Development, Verification & Build

Requires **Node.js 18+**.

```bash
# Install dependencies
npm install

# Start Vite dev server + integrated /api middleware proxy (http://localhost:5173)
npm run dev

# Run unit & security integration test suite (Vitest)
npm test

# Lint codebase (oxlint)
npm run lint

# Type-check & build production bundle into dist/
npm run build
```

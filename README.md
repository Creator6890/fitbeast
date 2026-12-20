# FitBeast

**Your Apple Health export, decoded.** A free, static web app that parses the raw `export.xml` from Apple Health on your device, turns it into trends and a score, flags medical patterns worth showing a doctor, and builds a weekly action plan for optimal health.

- Free hosting: static site (GitHub Pages / Cloudflare Pages / Vercel / Netlify).
- Free backend: optional Supabase free tier (auth + Postgres with row-level security).
- Privacy: parsing happens in a Web Worker in your browser. Local mode uploads nothing; cloud mode (your own Supabase) stores only per-day summaries — never the raw XML.

> FitBeast is a wellness tool, not a medical device. It applies published guideline thresholds to wearable data and is not a diagnosis. Always discuss symptoms and concerning readings with a qualified clinician.

---

## What it does

### 1. Streaming parser for real exports (100 MB – 1 GB)

- Reads `export.xml` in a Web Worker as fixed-size byte slices (`Blob.slice()` + `arrayBuffer()` + streaming `TextDecoder`, no Streams API — Safari-safe), keeping only per-day aggregates in memory. Measured: **43 MB / 179k records in 0.27 s** in Node and **409 MB / 1.05 M records in 1.5 s in WebKit** (Safari engine), with a progress bar; memory use stays flat apart from the daily aggregates.
- Aggregates ~45 HealthKit quantity types and categories: heart rate, resting HR, HRV, step count, walking/running distance, active/basal energy, exercise minutes, stand hours, flights, VO₂max, SpO₂, respiratory rate, sleep stages, blood pressure, blood glucose, body mass/body fat/lean mass/waist, walking steadiness, gait metrics, daylight, audio exposure, wrist temperature, breathing disturbances, AFib burden, and clinical event notifications (irregular rhythm, high/low HR, AFib, falls).
- **Multi-device dedupe:** iPhone and Watch record overlapping step/energy totals. When more than one source writes an additive metric on a day, the parser takes the per-hour maximum across sources and sums hours — instead of double counting.
- **Sleep nights** are attributed to the wake-up day; naps are tracked separately; in-bed, asleep, deep/core/REM, awake, bedtime and wake time are all kept.
- Unit normalisation: `mi`/`m` → km, `kJ` → kcal, `lb`/`g` → kg, `mmol/L` → mg/dL, `degF` → °C, fractions → %, `count/s` → bpm, and so on.
- Sanity filters: heart rate outside 25–250 bpm is dropped; sleep samples with invalid durations are skipped.
- `<Me>` characteristics give date of birth, sex and height (for age/sex-specific norms).

### 2. Clinical flags ("medical signs to act on")

Each flag carries the numbers that triggered it, what to do about it, and a citation. Thresholds live in `src/lib/engine.ts`:

| Flag | Trigger |
| --- | --- |
| Irregular heart rhythm notifications | Any record in the last 12 months (escalates to *see a doctor soon* if recent or repeated) |
| AFib burden | 90-day average ≥ 2% of time in AFib |
| High / low heart rate notifications | Any record in the last 90 days |
| Resting HR persistently high | 30-day average ≥ 90 bpm (≥ 100 escalates) |
| Resting HR drift | 14-day average ≥ 7 bpm above the prior 90-day baseline |
| Low blood oxygen | ≥ 5 readings and ≥ 3% of readings < 90% in 30 days; or average < 95% |
| Sleep-apnea breathing disturbances | 30-day average ≥ 10 events/h (or ≥ 50% of nights ≥ 10 with ≥ 10 nights); 5–9.9/h is "watch" |
| Blood pressure | 90-day average ≥ 140/90 (discuss) or ≥ 130/80 (watch) |
| Blood glucose | Any reading ≥ 250 mg/dL or ≥ 10% of readings ≥ 180 → discuss; average ≥ 140 → watch; any reading < 70 |
| Rapid weight loss | > 5% loss between the 31–60-day average and the latest weight in the last 30 days |
| Cardio fitness | VO₂max < 10th percentile for age/sex → discuss; < 25th → watch |
| Walking steadiness / asymmetry | Steadiness average < 50% (3+ days); asymmetry > 20% |
| Wrist temperature | 7-night average ≥ 0.5 °C above 60-day baseline (3+ nights) |
| Heart-rate recovery | 1-minute HR recovery average < 12 bpm (3+ readings) |
| Falls | 2+ recorded falls in 90 days |

### 3. Lifestyle levers, score and plan

- **Focus areas:** steps < 8,000/day, < 150 exercise min/week, < 2 strength sessions/week, sleep < 7 h, bedtime swings > 45 min, sleep efficiency < 88%, VO₂max below the 50th percentile, resting HR ≥ 70, HRV < 80% of baseline, training-load spike (acute:chronic > 1.5), BMI/body fat out of range, < 10 stand hours, < 30 min daylight, noise ≥ 80 dB.
- **FitBeast score (0–100):** weighted pillars — Activity 25, Sleep 25, Recovery 20, Cardio fitness 20, Body 10 — each scored from guideline-anchored curves. Missing pillars are dropped and weights renormalised.
- **Weekly plan:** 3–7 concrete actions generated from findings/focus areas (book a doctor visit, home sleep apnea test, ECG, Zone-2 minutes, interval session, strength sessions, extra steps, earlier bedtime, post-meal walks, recovery week, morning light, 60/60 hearing rule). Tick items off — progress resets each Monday and is stored on-device.
- **Trends:** 20 metrics with 30/90/365/all ranges, 7-day moving average, hover/touch tooltip, range stats and last-30-days vs previous-30 comparison.

### 4. Phone-first UI

The layout is designed to be used on a phone browser (tested in WebKit with an iPhone 14 Pro viewport):

- **Bottom tab bar** (Overview / Trends / Plan / Data) in the thumb zone with icons and safe-area inset padding; the desktop pill tabs hide on phones. Switching tabs scrolls to top.
- **Compact hero:** headline → score ring → 2-column pillar grid → summary/chips, so the whole report header fits in about one screen instead of two.
- **Full-screen Settings sheet** with a sticky header and its own scroll; inputs are 16px (no iOS zoom-on-focus) and 46px tall with a custom-styled select.
- **Touch-sized controls:** 44px minimum buttons, 42px header icons, 40px plan checkboxes, 42px metric chips, 40px range toggles.
- **Charts draw at true pixel size** (measured with `ResizeObserver`, viewBox = rendered pixels) instead of scaling a fixed 860px viewBox — axis labels stay crisp and un-squished. Tapping or dragging the chart pins a date + value tooltip for ~3.5s (ignores the ghost mouse events touch browsers fire after a tap) and never blocks vertical scrolling.
- **Data table becomes label/value rows** on phones; import history stays readable without horizontal scrolling.
- **Onboarding reorders on phones** so the dropzone and "Choose export.xml" button are visible in the first screen, before the feature list.
- **Home-screen app:** `manifest.webmanifest` + 180/192/512px icons, `apple-mobile-web-app-capable`, `theme-color` and safe-area padding, so "Add to Home Screen" opens standalone with the dark status bar. Static assets are small (≈140 KB gzipped JS + 7 KB CSS + a 13 KB worker), so reloads are fast on mobile data.
- Notices (toasts) sit above the tab bar, are dark-themed, auto-dismiss in 4.5s and can be tapped away.

### 5. Storage

- **Local mode (default):** everything stays in IndexedDB in your browser. No account needed.
- **Cloud mode (optional):** connect your own Supabase project in Settings → sign up/sign in with email + password → daily summaries, import history and report snapshots sync. Importing while signed in writes to your account. If you sign in for the first time with local data present, it is uploaded to your account automatically.

---

## Quick start

```bash
npm install
npm run samples     # generates synthetic demo exports in samples/ and public/samples/
npm run dev         # http://localhost:5173
npm test            # 28 parser + engine tests
npm run build       # samples + type-check + production build to dist/
npm run preview     # serve dist on http://localhost:4173
```

Open the app and click **Healthy demo** or **Concerning demo** to see the full flow without an Apple export. For real data: iPhone **Health → profile picture → Export All Health Data**, unzip the resulting `export.zip`, and drop `export.xml` into the app.

---

## Deploy for free (GitHub Pages)

The repo ships with `.github/workflows/deploy.yml`. On every push to `main` it runs tests, generates demo files, builds with the right base path and publishes to GitHub Pages.

1. Create a GitHub repository named `fitbeast` and push this folder to `main`.
2. Repo **Settings → Pages → Build and deployment → Source: GitHub Actions**.
3. The workflow publishes `https://<user>.github.io/fitbeast/`.

Alternatives (same build):

- **Cloudflare Pages:** build command `npm run build`, output directory `dist`, env `VITE_BASE=/` (or leave empty for root). Free, global CDN.
- **Vercel / Netlify:** framework Vite, build `npm run build`, output `dist`.

### Optional: Supabase cloud sync (free tier)

1. Create a project at <https://supabase.com/dashboard> (free tier: 500 MB database — daily JSONB rollups are a few KB per day, so years of data are tiny).
2. **SQL Editor → New query** → paste [`supabase/schema.sql`](supabase/schema.sql) → **Run**. It is idempotent and creates `profiles`, `health_imports`, `daily_metrics`, `reports`, RLS policies, grants and a signup trigger.
3. **Project Settings → API** → copy the **Project URL** and the **anon / publishable key** (never the `service_role` key).
4. In FitBeast: **Settings → Cloud sync** → paste both → **Connect Supabase** → **Create account**.
5. Optional: **Authentication → Providers → Email → Confirm email = off** if you want instant sign-up on your own project.

You can also bake the connection into a deployment with `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` build env vars; anything pasted in Settings overrides them at runtime.

### Security model

- Every table has RLS enabled and only owner-scoped policies: `auth.uid() = user_id` (or `id` for `profiles`). Anonymous role has no table grants and no usage grant on the tables.
- Verified against a real PostgreSQL 16 with a Supabase-style `auth.uid()` stub (28 checks): cross-user selects return 0 rows, cross-user inserts are rejected by RLS, updates/deletes against another user affect 0 rows, anon is denied, the signup trigger works, and the schema re-runs cleanly. A mutation test (adding a permissive policy) makes the isolation check fail as expected.
- The anon key is designed to be public; RLS is the boundary. Raw export files are never uploaded.

---

## Project layout

```
index.html                  Vite entry
src/
  main.tsx, App.tsx         app shell, auth lifecycle, import orchestration
  worker.ts                 Web Worker: streams a File through the parser
  lib/
    parser.ts               streaming export.xml → per-day rollups (HealthAggregator)
    engine.ts               flags, focus areas, score pillars, weekly plan
    metrics.ts              date/stat helpers, FRIEND VO₂max norms, BMI, workout helpers
    series.ts               metric definitions for tiles and trends
    citations.ts            guideline references with links
    store.ts                IndexedDB + Supabase data access
    types.ts                shared types
  components/               Overview, Trends, PlanView, DataView, SettingsView, ImportDrop, ui
  styles.css                design system (dark, lime accent), responsive
public/manifest.webmanifest  PWA manifest (home-screen app)
public/icons/               180/192/512px app icons
supabase/schema.sql         tables + RLS + trigger (run once)
scripts/make-sample.mjs     synthetic export.xml generator (--profile=healthy|risk --days=N)
tests/                      Vitest: parser + engine (28 tests)
.github/workflows/deploy.yml
```

### Supabase tables

| Table | Key | Contents |
| --- | --- | --- |
| `profiles` | `id` = auth user | sex, birth_date, height_cm |
| `health_imports` | `id` | one row per import (file, bytes, records, days, range, app version) |
| `daily_metrics` | `(user_id, day)` | the aggregated `DayMetrics` JSONB for one day |
| `reports` | `id` | report snapshots (score + payload) for history |

---

## Reference sources

- WHO 2020 physical activity guidelines (150–300 min moderate + 2 strength days)
- American Heart Association physical activity recommendations
- AASM/Sleep Research Society 2015 sleep duration consensus (7+ h)
- Kaminsky et al., Mayo Clin Proc 2015 — FRIEND cardiorespiratory fitness norms (used for VO₂max percentiles)
- Mandsager et al., JAMA Netw Open 2018 — fitness and long-term mortality
- 2017 ACC/AHA blood pressure guideline (130/80 threshold)
- ADA Standards of Care in Diabetes (CGM targets)
- Perez et al., NEJM 2019 — Apple Heart Study
- Apple, *Estimating Breathing Disturbances and Sleep Apnea Risk from Apple Watch* (2024) and AASM adult OSA guideline
- Cole et al., NEJM 1999 — heart-rate recovery and mortality
- Paluch et al., Lancet Public Health 2022 — daily steps and mortality
- WHO safe listening (80 dB / 40 h per week)

---

## Verification done

- `npm test`: 28 tests pass — parser rollups, source dedupe, unit conversions, chunk-boundary/CRLF handling, the Safari-safe slice reader (File-like object without `stream()`/async iteration, multi-byte UTF-8 split across 7-byte slices, progress, empty file), healthy vs concerning profiles, edge cases and false-positive guards.
- Browser E2E (Chromium): demo import, real `export.xml` upload through the file input, `.zip` rejection, all four tabs, plan checkbox persistence, settings modal, mobile 390 px layout with no horizontal overflow.
- WebKit (Safari engine, Playwright): a real 409 MB / 1.05 M-record `export.xml` imported through the file input in 1.5 s with progress UI; Overview, Trends and Plan render; IndexedDB persists across reload; no JS errors.
- Mobile (WebKit, iPhone 14 Pro viewport + touch): zero horizontal overflow on all tabs, bottom tab bar shown / desktop tabs hidden, all interactive controls ≥ 40px, Settings sheet scrolls internally, chart renders 347×220 at 1:1 with legible axis labels, tap-tooltip pins and auto-hides, last content sits 94px above the tab bar at max scroll, inputs 16px (select 46px), onboarding CTA visible without scrolling. Desktop (1280×900) re-checked: tab pill nav intact, hero grid balanced, chart 721×260.
- Performance: 43 MB / 179k records parsed in 267 ms with 98 MB heap (Node 24, same parser code).
- SQL: `bash supabase/rls_test.sh` starts a throwaway PostgreSQL cluster, applies the schema twice and runs 28 RLS/schema checks — all pass; adding a permissive policy makes the isolation check fail (mutation test).

## Known limitations

- Wrist sensors are noisy: SpO₂ (fit, cold hands), HRV (short windows, needs consistent timing) and VO₂max (Apple estimates it from walking/HR) are directional signals, not lab values.
- `export.xml` from Apple includes overlapping per-source rows; hourly max-per-source is a heuristic, not Apple's internal source-priority algorithm. Additive totals may differ a few percent from the Health app.
- The engine anchors analysis on the latest day present in the import, not today, so an old export still produces the report it deserves.
- Cloud sync covers summaries and reports only; multi-device conflict resolution is last-write-wins per day.
- Menstrual cycle, medications, ECG CSV files (in `electrocardiograms/` inside `export.zip`) and nutrition records are not parsed yet.
- English-language UI, India/US guideline context (WHO/ACC-AHA generalizable).

## Ideas next

- Parse ECG CSVs and medication records from the export folder.
- PDF report export to hand to a doctor.
- Trend anomaly detection (sleep regularity index, illness early-warning from wrist temp + RHR + HRV).
- Optional weekly email digest via Supabase cron + Resend.
- Encrypt-at-rest in cloud mode with a user-held passphrase.

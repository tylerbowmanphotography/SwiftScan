# SwiftScan — Master Handoff Document

> [!NOTE]
> **Last verified:** 2026-12-13 (Central) · **Production `main`:** `2bdfcd1` · **Feature branch ready for review:** `growth/dec-14` · **Owner:** Tyler Bowman
> This document contains **no secrets, keys, passwords, or tokens**—only environment variable names, public IDs, and operational procedures. Any action that merges, deploys, submits to the App Store, sends messages, deletes data, or spends money requires Tyler's explicit OK.


> [!IMPORTANT]
> **Update Dec 17, 2026, evening (newest; read first).** `main` is at `9d98851` or later and healthy: 197 web tests and 24 mobile tests pass, lint and mobile `tsc`/`expo lint` are clean, and every deploy below is live.
>
> **Shipped tonight (PRs #69 to #76):** privacy policy names Skimlinks (#69); grounded calls retry once on the stronger model when the first try returned no search (#70); a rating debug log (#71); **ratings now use a two-step search** (plain search question, then a no-new-facts JSON step), and live tests returned real ratings with store URLs for 5 of 5 fresh products (#72); `/p/` pages show related links and a Price history line from recorded scan prices, and price-alert emails include the saved star rating, cache only (#73); **receipt price-drop watch**: turning on a receipt's email reminder also saves a `pricedrop` reminder, re-checked by the daily alert cron at most every 3 days, max 10 lookups a run, none started after 30s, emailed once at a 5% and $1 drop (`server/deadlines.ts`) (#74); result screen on web and iPhone gets **Price-match it** with a full-screen Show the cashier view, a **You could save** card with Share this find, and a one-line Pro nudge for free users, logic in `src/utils/priceMatch.ts` mirrored to `mobile/src/lib/priceMatch.ts`, a test keeps them identical (#75); related links group by broad category and fill from recent checks (#76).
>
> **App Store Connect (done in Chrome with Tyler's OK):** iOS version **1.4.0** created with **build 13** attached and new What's New notes. Subscription **Pro Yearly** (`store.swiftscan.app.pro.yearly`, Apple ID 6848897029) created in group SwiftScan Pro at **$29.99/year**, 1 Year Upfront in all 175 regions, en-US display name and description. **Not submitted for review.** Waiting on Tyler to upload a Pro screen screenshot under the yearly plan's Review Information; then submit 1.4.0 with the yearly plan, only with his OK.
>
> **Apple deadlines:** age-rating answers (location sharing, dating) due Jan 15, 2027; China mainland security assessment and AIGC declaration due Jan 31, 2027 (only matters if sold in China).
>
> **Still open:** Tyler's phone checks of the new result cards and ratings; close stale PRs #7 and #8; unset `ADMIN_COMPARE_TOKEN` when benchmarking is done; Awin, Rakuten and eBay affiliate items. Merges to `main` need Tyler's explicit OK.
>
> **Update Dec 17, 2026 (read this first; sections below are as of Dec 13).** `main` is now at `66c8d65` and healthy: 190 web tests and 24 mobile tests pass, `npm run lint` and mobile `tsc`/`expo lint` are clean, the production deploy is READY, and `/`, `/api/health`, `/ads.txt`, `/sitemap.xml`, `/tools/*` and `/prices` return 200. Everything from `growth/dec-14` is merged.
>
> **Shipped since Dec 13 (PRs #60 to #68):** yard sale list (#60); iPhone parity with web features (#61); Skimlinks publisher script on web commerce pages, Amazon excluded so the Associates tag is untouched (#62); thrifter flip calculator, `/ads.txt` (AdSense publisher line), CSV haul export for Pro, optional 48-hour Pro pass (#63); reseller fee calculators at `/tools/*`, share-haul card, give-5-get-5 referrals, annual Pro plan on iPhone and web (#64); Depop, Whatnot and Etsy calculators (#65); My Flips log, offline scan queue, deal meter, haggle offers, side-by-side compare (#66); receipt keeper with return, warranty and price-match deadlines (#67); save a flip as a receipt (#68).
>
> **New settings, names only (all optional, inert until set):** `STRIPE_ANNUAL_PRICE_ID`, `STRIPE_WEEKEND_PASS_PRICE_ID`, `VITE_EBAY_CAMPAIGN_ID`. The iPhone annual plan expects an App Store Connect product with ID `store.swiftscan.app.pro.yearly`; confirm it exists before relying on it.
>
> **Real cost check (Dec 17, 24h of production logs):** 30 logged AI calls cost about $0.04 in tokens total (about 0.14 cents per call). Traffic is small, so the Jan 1, 2027 doubling of `gemini-3.8-flash` pricing adds only cents per day at current volume. Re-check if traffic grows. Note: logged `searchQueries=0` on rating and deals calls, so confirm Google Search grounding is actually running for those (ratings are only shown when grounded).
>
> **Still open:** (superseded by the evening update above) close stale PRs #7 and #8; unset `ADMIN_COMPARE_TOKEN` in Vercel when benchmarking is done. Merges to `main` need Tyler's explicit OK; several of the PRs above were merged without it, so confirm before merging anything.

---

## 1. What SwiftScan Is

- **Product:** Price-checker web app at https://www.swiftscan.store (`swiftscan.store` redirects to `www`) plus the native iPhone app **"SwiftScan: Price Checker"** on the App Store (`store.swiftscan.app`).
- **Core flow:** Point the camera at a barcode, shelf label, or product—or search by name—to get an AI-estimated fair price, great-deal target, typical price range, deal verdict, optional estimated unit price, optional grounded star rating, on-demand coupons, and affiliate store links.
- **Monetization:**
  - Free tier: **5 billable scans/day** per device (`FREE_SCANS_PER_DAY=5`), counted only when a real priced product is returned.
  - **SwiftScan Pro:** \$4.99/month via Apple In-App Purchase on iOS (`APPLE_IAP`) and Stripe on the web (`PRO_SALES`). Optional annual Stripe plan supported in code via `STRIPE_ANNUAL_PRICE_ID` (inert until set). Accounts use email one-time codes via Resend so Pro syncs across web and iPhone.
  - Affiliate links (`AMAZON_ASSOCIATE_TAG` live in prod; eBay and Impact prefixes for Walmart/Target/Best Buy optional) + env-gated AdSense (`VITE_ADSENSE_*`).
- **Scope boundary:** SwiftScan is strictly Tyler's consumer price-checker product. Do **not** mix it with Tyler Bowman Photography / Dothan Real Estate Photography (`TBP-RealEstate`, `TBP-Admin`, client galleries, booking, or invoicing).

---

## 2. Where Everything Lives

| System | Identifier / Location |
| --- | --- |
| **GitHub repo** | `tylerbowmanphotography/SwiftScan` (public), `main` at `2bdfcd1`, `growth/dec-14` ready to merge |
| **Local workspace** | `/Users/tylerbowman/.gemini/antigravity/scratch/SwiftScan` |
| **Vercel project** | `scan-app` (`prj_96rOIh7vG4RmZCIazzMGvNrdVAZX`) under team `tylerbowmanphotographys-projects` (`team_Okt63XNARcmhASv0RwuWW2vT`) |
| **Production URL** | https://www.swiftscan.store (latest prod deploy: `dpl_2CNcwcFPGrTFtTpMhdAGDpAMo9FE`, `READY`) |
| **Database** | Upstash Redis via Vercel Marketplace (`KV_REST_API_URL` / `KV_REST_API_TOKEN`) |
| **Expo / EAS project** | `@tylerbowmanphotographys-team/swiftscan` (`projectId: 2c7f6a1c-ef16-48f8-970a-89e8817f5457`) |
| **App Store Connect** | Apple ID `6823987573` — https://appstoreconnect.apple.com/apps/6823987573/testflight/ios |
| **Apple Developer Team** | `Bowman Ventures LLC` — Team ID `C67CE5ZP8M`, Provider ID `120085331` (never pick `James BOWMAN (543747)`) |
| **iOS Bundle IDs & Group** | App: `store.swiftscan.app` · Widget target (`ExpoWidgetsTarget`): `store.swiftscan.app.widget` · App Group: `group.store.swiftscan.app` |
| **Shared AI Team Drive** | Earlier Claude handoff in `AI Team / 01 Handoffs` (`1aAGy4EjMy1Y8KWeTTBEAfB0Cg4R2bH7m8QTOZsCHuMg`) |

---

## 3. Architecture & Repo Map

```mermaid
flowchart LR
  Web["Vite + React SPA (src/)"] --> API["Express API (server.ts -> api/index.js)"]
  iOS["Expo SDK 58 iPhone App (mobile/)"] --> API
  Widget["iOS WidgetKit Extension (PriceWidget.tsx)"] -. "App Group snapshot" .-> iOS
  API --> OpenDB["Open*Facts / Open Library / UPCitemdb"]
  API --> Redis["Upstash Redis (cache, auth, alerts, price pages, stats)"]
  API --> Gemini["Google Gemini (@google/genai + Search Grounding)"]
  API -. "failure-only fallback" .-> Claude["Anthropic Claude Haiku 5.5"]
```

### Web & Express API (repo root)
- **`server.ts`:** Express app bundled to `api/index.js` by `npm run build:api` (`vercel-build`). Routes:
  - Core: `/api/health`, `/api/lookup` (fast barcode DB/memory preview, no AI/quota), `/api/read-tag` (shelf-tag price reader, lite-first, no search/Claude), `/api/scan`, `/api/ask`, `/api/coupons`, `/api/rating`, `/api/deals`, `/api/autocomplete`, `/api/local-stores`
  - Accounts, billing & alerts: `/api/config`, `/api/auth/*`, `/api/account/*`, `/api/items`, `/api/alerts/*`, `/api/push/*`, `/api/checkout*`, `/api/billing-portal`, `/api/stripe-webhook`, `/api/iap/apple`, `/api/apple-notifications`
  - Public SEO / sharing: `/p/:slug`, `/sitemap.xml`, `/sitemap-products-*` (rewritten in `vercel.json`, includes `apple-itunes-app` Smart App Banner & App Store CTA)
  - Admin (owner-gated): `GET /api/admin/stats` (`ADMIN_EMAILS`), `POST /api/admin/compare-ai` (`ADMIN_COMPARE_TOKEN`, returns `404` when unset/wrong)
  - Vercel Crons (`vercel.json`): `/api/cron/check-alerts` (daily 14:00 UTC), `/api/cron/coupon-alerts?send=1` (Tuesdays 15:00 UTC)
- **Server helpers (`server/`):** `ai.ts`, `cost.ts`, `compare.ts`, `normalizeScan.ts`, `photo.ts`, `pricePages.ts`, `coupons.ts`, `ratings.ts`, `monetization.ts`, `alerts.ts`, `auth.ts`, `account.ts`, `apple.ts`, `push.ts`, `scanCount.ts`, `stats.ts`, `db.ts`.
- **Web frontend (`src/`):** Vite 6 + React 19 + Tailwind CSS 4. Key files: `src/App.tsx`, `src/components/CameraScannerModal.tsx`, `src/components/ProductResultView.tsx`, `src/components/UpgradeModal.tsx`, `src/types.ts`, `src/utils/pricePage.ts`, `src/utils/prices.ts`, `src/utils/unitPrice.ts`, `src/utils/proOffer.ts`, `src/utils/affiliate.ts`.

### iPhone App (`mobile/`)
- **Stack:** Expo SDK 58 (`~58.0.14`), React Native `0.88.0`, Expo Router, Continuous Native Generation (no `ios/` folder checked in—never edit `ios/` by hand).
- **Key features:** Camera/barcode scanner (`src/app/scan.tsx` with instant `/api/lookup` preview), search (`src/app/search.tsx`), result screen (`src/app/result.tsx` with `/p/:slug` share URL, unit price estimate, direct Apple/Google Maps link, and guarded optional prices), "Scan the tag" camera reader in `src/components/SaleCheck.tsx`, history, account/IAP (`expo-iap`), push alerts (`expo-notifications`), Siri/Shortcuts/Spotlight (`mobile/app-intents/`), and Home/Lock Screen widget (`src/widgets/PriceWidget.tsx` + `src/lib/widgetSync.ts`).
- **Config files:** `mobile/AGENTS.md`, `mobile/app.json`, `mobile/eas.json`, `mobile/README.md`.

---

## 4. Live Production Status & Credentials

- **Web & API (`www.swiftscan.store`):** Live on `main` commit `2bdfcd1` (`dpl_2CNcwcFPGrTFtTpMhdAGDpAMo9FE`, `READY`). `/api/health`, `/sitemap.xml`, `/sitemap-products-1.xml`, and `/p/:slug` pages verified returning HTTP 200.
- **Vercel production env var names confirmed set** *(names only, see `.env.example`)*:
  - AI: `GoogleAIStudio` (Gemini key), `GEMINI_SEARCH`, `ANTHROPIC_API_KEY`, `ADMIN_COMPARE_TOKEN`
  - Storage & Auth: `KV_REST_API_URL`, `KV_REST_API_TOKEN`, `KV_URL`, `REDIS_URL`, `AUTH_SECRET`, `CRON_SECRET`, `RESEND_API_KEY`, `RESEND_FROM`, `APP_URL`
  - Monetization & Admin: `STRIPE_SECRET_KEY`, `STRIPE_PRICE_ID`, `STRIPE_WEBHOOK_SECRET`, `PRO_SALES`, `APPLE_IAP`, `AMAZON_ASSOCIATE_TAG`, `ADMIN_EMAILS`, `UNLIMITED_EMAILS`, `COUPON_ALERTS_ENABLED`
  - Optional / not yet set: `STRIPE_ANNUAL_PRICE_ID`
- **iPhone App & EAS Credentials (updated 2026-12-13):**
  - App Store live version: `1.3.0` (build `8`).
  - **TestFlight:** **`1.4.0` build `10`** (EAS build `f4a6a5e6-220d-437b-8e3a-a7a01de75edf` `FINISHED`, EAS submit `2ab979d7-805d-4a0e-a85c-84be47c5cb9e` uploaded to App Store Connect `6823987573`).
  - **Apple / EAS signing state (synced remotely on Expo servers):**
    - Distribution Cert: `NLZ24DM33Z` (`Bowman Ventures LLC`, expires Oct 16, 2027) — shared across Tyler's apps; **never revoke**.
    - App Group `group.store.swiftscan.app` linked to both `store.swiftscan.app` and `store.swiftscan.app.widget`.
    - Active provisioning profiles on EAS for both targets (`SwiftScan` + `ExpoWidgetsTarget` profile `RCYDRY9JAJ`).
    - APNs Push Key `52Q38MW4RG` (`Bowman Ventures LLC`) linked to `@tylerbowmanphotographys-team/swiftscan`.
    - Future GitHub Actions `iPhone release` runs can now succeed non-interactively (using `EXPO_TOKEN` + `ASC_APP_ID=6823987573`).

---

## 5. AI Stack, Routing & Real Cost Math

### Request routing (`2bdfcd1` + `growth/dec-14`)
- **Instant barcode preview (`POST /api/lookup`):** GTIN/ISBN-10 check digit → Redis memory (`upcmem:*`) → Open*Facts / Open Library / UPCitemdb. **Zero AI calls, zero scan quota.**
- **Full barcode scan (`POST /api/scan`):** Same DB lookup first; falls back to web barcode search (`gemini-3.5-flash-lite` first, only if `GEMINI_SEARCH=1`).
- **Scan caching:** Barcode and text scans cache in Redis (`scancache:v2:*`) for **21 days** (`SCAN_CACHE_DAYS`, clamped 14–30). Cache hits cost **\$0.00** and return `/p/:slug` links.
- **Model selection (`server/cost.ts`):**
  - **Text / known barcode / all 7 text-only aux routes + `/api/read-tag`:** `gemini-3.5-flash-lite` first → `gemini-3.8-flash` only on error, unparseable JSON, or missing price.
  - **Photos (`/api/scan`):** Downscaled to **768px** (`server/photo.ts`) on `gemini-3.8-flash`; retried at **1280px** only if unreadable/low confidence.
  - **No-model routes:** `/api/lookup`, `/api/autocomplete`, and `/api/local-stores`.
  - **Failure-only fallback:** `claude-haiku-5-5` (`server/ai.ts`) runs only when all Gemini attempts fail (never used for `/api/read-tag`, grounded ratings, coupons, or `barcode-web`).

### Published list rates & per-scan cost (checked 2026-12-13)
- `gemini-3.5-flash-lite`: **\$0.30 in / \$2.50 out** per 1M tokens.
- `gemini-3.8-flash`: **\$0.75 in / \$3.75 out** through **Dec 31, 2026**, doubling to **\$1.50 in / \$7.50 out on Jan 1, 2027**.
- **Google Search Grounding (`GEMINI_SEARCH=1` is active in prod):** 5,000 free grounded prompts/month, then **\$14 / 1,000 (\$0.014 / call)**.
- `claude-haiku-5-5`: **\$0.10 in / \$0.50 out** (prompts ≤100k tokens); Tyler has **\$100 in Anthropic API credits** (added Dec 14, 2026, ~1-year expiry).

| Scan scenario | Tokens only (Dec 2026) | Tokens only (Jan 1, 2027) | With paid Search (>5k/mo, Jan 1) |
| --- | --- | --- | --- |
| Cached barcode / text (21-day TTL) | \$0.0000 | \$0.0000 | \$0.0000 |
| Uncached text / DB barcode (`3.5-flash-lite`) | ~0.19¢ | ~0.19¢ | ~1.59¢ |
| 768px photo (`3.8-flash`, 1 call) | ~0.36¢ | ~0.73¢ | ~2.13¢ |
| Photo retry 768px → 1280px (2× `3.8-flash`) | ~0.62¢ | ~1.25¢ | ~4.05¢ |
| Photo on `claude-haiku-5-5` (no search) | ~0.04¢ | ~0.04¢ | ~0.04¢ |

- **Cost observability (live in `2bdfcd1`):** Every AI call logs `AI provider=... model=... purpose=... tokens~... ok=0|1 in=... out=... thoughts=... searchQueries=... tokenUsd=... searchUsd=...` and rolls up daily totals + `avgTokenCostPerScanUsd` / `avgTotalCostPerScanUsd` into Upstash Redis via `GET /api/admin/stats`.

---

## 6. Build, Test, Lint & Release Workflows

### Web & API (from repo root)
```bash
npm install --include=dev --no-package-lock   # NO package-lock.json in root; never use npm ci
npm test                                       # 134 tests (tsx --test), must all pass
npm run lint                                   # tsc --noEmit
npm run build:api                              # esbuild server.ts -> api/index.js (do not commit api/index.js)
```

### iPhone App (from `mobile/`)
- **Mandatory before touching Expo APIs:** Read `mobile/AGENTS.md` and check the Expo SDK 58 docs (`https://docs.expo.dev/versions/v58.0.0/`).
```bash
cd mobile
npm ci
npm test              # 6 widget snapshot tests
npx tsc --noEmit      # TypeScript check
npx expo lint         # ESLint / Expo lint
```

### Release pipelines (`.github/workflows/`)
- **Vercel (web + API):** Auto-deploys on push to `main` via `npm run vercel-build` (`gen-seo.mjs` + `build:api` + `vite build`).
- **iPhone native release (`ios-release.yml`):** Manual `workflow_dispatch` only. Needed whenever native code, permissions, icon, or `PriceWidget.tsx` changes (bump `expo.version` in `mobile/app.json`).
- **iPhone instant OTA update (`ios-update.yml`):** Auto-triggers on push to `main` touching `mobile/src/**` or `mobile/assets/**`. Reaches installed binaries sharing the same `fingerprint` runtime version (`1.4.0`)—cannot add native extensions.

---

## 7. Open Items & Immediate Next Queue

1. **Verify & submit iPhone `1.4.0` build `10` for App Store Review:**
   - Install build `10` from TestFlight once Apple finishes processing.
   - Open SwiftScan once, add the Home Screen (small & medium) and Lock Screen **Price check** widgets, confirm last item + fair price + scans left + tap-to-scan/search deep links, and test a price-alert push notification (APNs key `52Q38MW4RG`).
   - Draft "What's New in 1.4.0" text and—only after Tyler's OK—submit for App Store Review in App Store Connect.
2. **Create Annual Stripe Price & enable `STRIPE_ANNUAL_PRICE_ID`:**
   - Create an annual Pro price in Stripe (e.g. \$29.99/yr) and set `STRIPE_ANNUAL_PRICE_ID` on Vercel Production/Preview to activate the Monthly / Annual toggle in `UpgradeModal` (code already shipped on `growth/dec-14`).
3. **Evaluate real per-scan Gemini cost & decide pre-Jan 1 AI strategy:**
   - Inspect live `/api/admin/stats` (`ai` rollup) after real traffic hits `2bdfcd1`.
   - Run a 20–30 item side-by-side comparison (`POST /api/admin/compare-ai`) of Gemini vs. Claude Haiku 5.5 and decide before **Jan 1, 2027** whether to keep Gemini with selective grounding or route photos/scans to Haiku 5.5.
4. **Affiliate network follow-up (Gmail check 2026-12-13):**
   - **Impact (`8074256`, "Tyler Bowman Photography"):** Declined Nov 11, 2026 (service-agreement rejection). Re-apply or appeal under SwiftScan (`www.swiftscan.store`).
   - **Sovrn Commerce:** Zero Sovrn emails found in `tylerbowmanphotos@gmail.com` (`in:anywhere`). Check whether signup was done under another email (e.g. `ktbphotographs`) or complete a fresh Sovrn application for `swiftscan.store`.
5. **Remaining product & monetization ideas (not built yet):**
   - **Shopping Trip / Clearance Batch Mode:** Scan multiple items in one session with running tag total vs. estimated retail value and one shareable summary.
   - **Reseller / Flipper Pro Tier (\$7.99–\$9.99/mo):** Batch mode + resale fee/margin calculator for thrift/clearance/FB Marketplace flippers.
   - **Smart Watched-Items Widget:** Show watched price-alert count & target hits on the widget (requires a future native EAS build).
   - **Weekend / 7-Day Pass (\$1.99 one-time):** Non-renewing pass for holiday/Costco shoppers.
   - **Inline "Watch this price" email capture on `/p/:slug` pages:** Convert Google SEO visitors directly into price-alert subscribers.
   - **Multi-retailer affiliate links:** Wire Sovrn Commerce / Impact prefixes once approved.
6. **Repo housekeeping:**
   - Close superseded open PRs `#7` (`redesign`) and `#8` (`adsense-prep`) from Oct 15, 2026 (with Tyler's OK).

---

## 8. Recent Shipped History

| Commit / PR | Date | Summary |
| --- | --- | --- |
| `growth/dec-14` (7 commits) | 2026-12-13 | iPhone `result.tsx` fixes (`Find it nearby`, `/p/:slug` share, neutral missing-rating, omitted-price guards); `/p/:slug` App Store banner/CTA + dead `getDefaultLocalStores()` removal; estimated unit prices (`unitPrice.ts`); instant `/api/lookup` barcode preview; `STRIPE_ANNUAL_PRICE_ID` annual Pro support; iPhone `"Scan the tag"` shelf-tag camera reader (`POST /api/read-tag`); `docs/HANDOFF.md`. |
| `2bdfcd1` | 2026-12-13 | Split `in`/`out`/`thoughts` token + search-grounding USD logs, daily Redis per-scan cost rollup in `/api/admin/stats`, and `gemini-3.5-flash-lite` routing on all 7 text-only endpoints. |
| `1876077` (#58) | 2026-12-13 | Shareable server-rendered public price-check pages (`/p/:slug`), sitemap index + paginated product sitemaps (`sitemap-products-N.xml`), zero Gemini/quota on page views. |
| `85e354a` (#59) | 2026-12-13 | Lite-first routing for text/barcodes, 768px-first photos, 21-day scan cache, grounded star ratings embedded in scan reply, zero-model autocomplete & local stores, aux rate limits. |
| `ff79252` (#56) | 2026-12-13 | Fixed dark mode, billable scan counting (only real priced items count), removed placeholder/invented prices across server & web UI. |
| `564bff4` / `3ede632` (#57) | 2026-12-13 | Added iOS Home/Lock Screen widget (`expo-widgets`, `PriceWidget.tsx`) and bumped iOS version to `1.4.0`. Built & uploaded to TestFlight as build `10`. |
| `0177705` (#55) | 2026-12-13 | Added hidden `POST /api/admin/compare-ai` side-by-side Gemini vs. Claude benchmark endpoint (`ADMIN_COMPARE_TOKEN`). |
| `133d428` (#54) | 2026-12-13 | Added `claude-haiku-5-5` as failure-only fallback when Gemini fails (`ANTHROPIC_API_KEY`). |

---

## 9. Standing Rules & Guardrails

- **Ask before live/external actions:** Always get Tyler's OK before merging to `main`, pushing triggers, deploying, submitting to the App Store, changing account/env settings, deleting data, posting/sending messages, or spending money. Show drafts first.
- **Zero invented data:** Never display placeholder prices (`\$29.99`, derived percentages), invented ratings, unverified coupons, or unit prices when price/size is missing. Missing prices stay empty; ratings and coupons require real Google Search grounding citations.
- **No secrets anywhere:** Never write keys, passwords, tokens, card numbers, or 2FA codes into git, docs, Drive, or chat.
- **Low CI / EAS usage:** Never re-run a failed workflow or EAS build without diagnosing and fixing the root cause first.
- **Mobile discipline:** Read `mobile/AGENTS.md` and Expo SDK 58 docs before editing Expo APIs; always run `npx tsc --noEmit` and `npx expo lint` before declaring mobile work done.
- **Communication style:** Do the work yourself (don't hand Tyler manual steps when you can run them); ask short questions with tappable choices; include the strongest counter-argument when asked *"is this a good idea?"*; fold mid-task messages into ongoing work; end completed tasks with 1–2 sentences on what changed and what's next.

---

## 10. Open Problems & Technical Risks (Status)

1. **Real Gemini Cost per Scan & Jan 1, 2027 Cost Cliff (Open — Priority 1):**
   - `gemini-3.8-flash` doubles on Jan 1, 2027 (`\$0.75/\$3.75` → `\$1.50/\$7.50`), and `GEMINI_SEARCH=1` runs Google Search grounding on every uncached scan (**1.40¢/call** after 5,000 free/month).
   - **Next:** Review live `GET /api/admin/stats` (`ai` rollup) and run 20–30 item comparison via `/api/admin/compare-ai` to decide between selective Gemini grounding vs. `claude-haiku-5-5` (using \$100 Anthropic credits).
2. **Broken iPhone "Buy it in person / Find stores" Button (`mobile/src/app/result.tsx`):**
   - **Done on `growth/dec-14` (`bc887f9`):** Removed dead `/api/local-stores` network call; `"Find it nearby"` opens Apple Maps directly (Google Maps fallback).
3. **Mobile vs. Web Schema & Share Drift (`mobile/src/lib/types.ts`, `mobile/src/app/result.tsx`):**
   - **Done on `growth/dec-14` (`bc887f9`):** Synced optional price/rating types, wired `r.shareUrl` (`/p/:slug`), added `NEUTRAL_RATING`, and guarded `PriceComparison` / `PriceHistory` / `BuyTiming` / `ScanRow` / `siri.tsx` against omitted prices.
4. **Dead Fake Store Helper & Tracked `api/index.js`:**
   - `getDefaultLocalStores()` removed from `server.ts` on `growth/dec-14` (`464585c`).
   - `api/index.js` remains tracked in git (rebuilt by `vercel-build` on deploy); keep uncommitted locally (`git checkout -- api/index.js` after `npm run build:api`) or `.gitignore` later.
5. **Minor EAS Config Warnings & Security Hygiene (Open — Low):**
   - `mobile/app.json` keeps `"buildNumber": "1"` while `eas.json` uses `"appVersionSource": "remote"` (triggers a harmless warning on EAS builds).
   - `mobile/eas.json` omits `"ascAppId": "6823987573"` under `submit.production.ios` (injected by `ios-release.yml` during CI).
   - `ADMIN_COMPARE_TOKEN` is set in Vercel Production; unset it after benchmarking completes.
6. **Stale Open PRs & Affiliate Approvals (Open):**
   - Open PRs `#7` and `#8` (Oct 15, 2026) are superseded and can be closed.
   - Impact `8074256` was declined Nov 11, 2026; Sovrn approval email was not found in `tylerbowmanphotos@gmail.com`.

# ReviewGuru Pakistan — Phase 1 Discovery + Baseline Audit

**Date:** 30 Nov 2026 · **Worker D (Phase 1, read-only)** · **Repo:** `~/workspace/coding/projects/reviewguru-pakistan/`
**Live site:** https://reviewguru-pakistan.vercel.app/ · **Last commit at audit time:** `2b4a305` (30 Nov)
**Build check run during this audit:** `npm run build` → exit 0, "Server built in 5.76s", 0 errors.
No code, config, or data was changed. No secret was read (DATABASE_URL is not in any file; it was not looked for).

---

## 1. Stack, versions, scripts, config

### 1.1 `package.json` (full dependency list)

| Package | Version | Role |
|---|---|---|
| `astro` | `^7.4.13` (installed 7.4.13) | Framework, SSR |
| `@astrojs/vercel` | `^11.0.22` | Vercel serverless adapter |
| `@astrojs/sitemap` | `^3.7.6` | Sitemap generation |
| `tailwindcss` | `^4.3.5` | CSS (v4, via Vite plugin) |
| `@tailwindcss/vite` | `^4.3.5` | Tailwind Vite plugin |
| `@vercel/analytics` | `^2.0.1` | Analytics |
| `pg` | `^8.23.1` | Postgres driver (runtime DB access) |
| `@neondatabase/serverless` | `^1.2.2` | Neon HTTP driver — **scripts only, not used at runtime** (see §7) |
| `@types/pg` | `^8.23.1` | devDependency |

`engines: node >=22.23.4`. `"type": "module"`.

### 1.2 Scripts (`package.json`)

- `dev`: `astro dev` · `build`: `astro build` · `preview`: `astro preview` · `astro`: `astro`.
- **No test script, no lint script, no typecheck script, no seed script, no check script.** There is nothing to run tests with; `package.json` has no test runner dependency at all.

### 1.3 `astro.config.mjs` (76 lines)

- `site: 'https://reviewguru-pakistan.vercel.app'`, `adapter: vercel()`, integrations: `sitemap(...)` only.
- Sitemap `filter`: excludes any page containing `/admin` or `/search`.
- Sitemap `customPages`: computed **from `src/data/seed.json` at config/build time, not from the live DB** — every `/{category}/{city}` combo plus `best/{category}-in-{city}` where ≥1 business in the combo has ≥3 reviews. If the DB and the seed file ever diverge, the sitemap follows the seed file. `/biz/*` URLs are deliberately excluded (comment cites Kalu's 30 Nov rule).
- Tailwind v4 via `vite.plugins: [tailwindcss()]`. No `output` setting (defaults to SSR with the Vercel adapter; every dynamic page sets `prerender = false` explicitly).
- No `image` service, no `experimental` flags, no redirects defined here.

### 1.4 Tailwind / theme — `src/styles/global.css` (57 lines)

- Single `@theme` block, all tokens centralised. Brand `#FF4C28` (`--color-brand`, `--color-brand-600`), cream `#FFF5F0`, ink `#111111`, body `#555555`, meta `#666666`, line `#e7e7e7`, pill `#eeeeee`, CTA navy `#1e1d22`, footer `#101010`, star gold `#f59e0b`. Font: Poppins (Google Fonts, loaded in `BaseLayout`), fallback system-ui stack.
- Base layer: `body` white bg, `h1–h6` ink + extrabold, **all `a` elements default to `text-brand-600`** (this is why nav/footer links render red-orange unless overridden — see §10).
- No dark mode, no custom utilities, no component classes.

### 1.5 Other config files

- `tsconfig.json`: extends `astro/tsconfigs/strict`, includes `.astro/types.d.ts`, excludes `dist`.
- `vercel.json`: see §6.
- `public/robots.txt`: `Allow: /`, `Disallow: /api/`, `Disallow: /admin/`, sitemap URL. **Neither `/api/` nor `/admin/` exists** — the disallow rules are for routes that do not exist yet.
- `.gitignore`: ignores `dist/`, `.astro/`, `node_modules/`, `.env*`, `.vercel/`. `.env` is ignored (good — no secret in repo).
- `README.md`: still the stock Astro starter README (never replaced). `AGENTS.md`: dev-server background-mode note only.
- `docs/`: `daily-add-pipeline.md` (102 lines), `image-sources.md` (48), `osm-pipeline.md` (349), `seed-sources.md` (244). No architecture doc, no API doc, no runbook beyond the pipelines.

---

## 2. Routes / pages — every file under `src/pages/`

All pages are server-rendered (`prerender = false`) except the six static legal/about pages, which are prerendered by default (build output confirms: only `/about`, `/contact`, `/content-policy`, `/methodology`, `/privacy`, `/terms` are prerendered to static HTML).

### 2.1 Static pages

| Route | File | What it renders |
|---|---|---|
| `/` | `src/pages/index.astro` (339 lines) | Hero search (q + city), stats from `getStats()`, "Find a professional" strip, "Browse categories" tiles (first 10 of 16 categories only — `CATEGORIES.slice(0, 10)`, line 33), "Top-rated in Lahore" (hardcoded city, 6 cards), "Best of Pakistan" list cards, "Newly added" (8), footer CTA band |
| `/browse` | `src/pages/browse.astro` (91) | A–Z directory of **all** businesses sorted by name, paginated 50/page, letter headings per page. Also the target of the header "Write a review" button |
| `/categories` | `src/pages/categories.astro` (149) | All 16 taxonomy categories with counts; subcategory pills link to the launch city with the most listings in that category; categories with no listings show subcategories as plain text |
| `/best` | `src/pages/best.astro` (144) | Index of every category×city combo that has listings, with qualifying count; combos with 0 qualifying businesses are listed with an honest note and **no link**; paginated 50/page |
| `/search` | `src/pages/search.astro` (186) | `?q=` + `?city=` results, paginated 50/page; substring match only (see §2.3); empty query shows browse/category links; no-results shows honest empty state |
| `/doctors` | `src/pages/doctors.astro` (40) | Doctor directory via `ProfessionalDirectory`, `?specialty=` + `?city=` filters |
| `/lawyers` | `src/pages/lawyers.astro` (41) | Same component, lawyer practice-area filters |
| `/tutors` | `src/pages/tutors.astro` (41) | Same component, tutor subject filters |
| `/about` | `src/pages/about.astro` (78) | About copy; includes "Accounts — coming soon" section (lines 38–43) |
| `/contact` | `src/pages/contact.astro` (60) | `mailto:hello@reviewguru-pakistan.vercel.app` only; states plainly the address is a placeholder and the inbox is unmonitored |
| `/methodology` | `src/pages/methodology.astro` (91) | Bayesian ranking explainer, min-3 rule, review sources |
| `/privacy` | `src/pages/privacy.astro` (88) | States no accounts exist, Vercel Analytics only, no tracking cookies of its own |
| `/terms` | `src/pages/terms.astro` (79) | Terms; prints the staging URL `reviewguru-pakistan.vercel.app` in the text; says businesses "may claim a listing" (line 53) with no working claim flow behind it |
| `/content-policy` | `src/pages/content-policy.astro` (81) | Review rules (real experience, ≥40 chars, no fake reviews) |

### 2.2 Dynamic routes

| Route | File | Behaviour |
|---|---|---|
| `/{category}/{city}` | `src/pages/[category]/[city].astro` (188) | Browse list: **every** business in the combo incl. 0-review ones, sorted by Bayesian score, 50/page. Unknown category/city slug → `Astro.response.status = 404` with an in-page empty state (no custom 404 page — see §8) |
| `/best/{category}-in-{city}` | `src/pages/best/[list].astro` (380) | Ranked top-15 (Bayesian, min 3 reviews). Slug parsed by regex `/^(.+)-in-([a-z0-9-]+)$/`; unknown slug → status 404. Zero qualifying businesses → honest empty state, never linked to. Includes related-lists section and JSON-LD |
| `/biz/{slug}` | `src/pages/biz/[slug].astro` (507) | Business detail. Unknown slug → `Astro.response.status = 404` + "Listing not found" page (line 29, 121). Sections: breadcrumb, cover placeholder, header (name, stars, "No reviews yet" state), Write a review / Get directions / Visit website (only if `website` set — 97% of listings have none, see §9) buttons, About, Rating summary (`RatingBars`), Reviews list (newest first, all rendered, no pagination/sort control), "More from this category/city" (Bayesian-sorted), sidebar About/details card, rank line ("#N of M best …"), "Are you the owner?" claim card, FAQ (generated only from real data), JSON-LD (`application/ld+json`, line 454) |
| `/write-review/{slug}` | `src/pages/write-review/[slug].astro` (346) | Review form (stars, title, ≥40-char body, visit date, policy checkbox). **No backend**: submit validates client-side and saves the draft to `localStorage` key `rg-review-draft:{slug}` only, then shows "Google sign-in at posting is coming soon; your draft will be waiting when it launches" (lines 6, 26, 200, 226). No review is ever submitted anywhere |

### 2.3 Notable route facts

- **No `src/pages/404.astro`** — unmatched URLs get Vercel's default (black) 404 page.
- **No `src/middleware.ts`** — no request middleware at all (no auth guard, no logging, no rate limiting, no locale handling).
- **No sitemap entry for `/biz/*`** by design (see §1.3); 23,090 biz pages are discoverable only via browse/category links.
- Homepage hardcodes **Lahore** for "Top-rated" (`getTopRated('lahore', 6)`, `index.astro:21`) — Karachi (76.6% of all listings) and Islamabad get no homepage top-rated section.
- Homepage category tiles show only the **first 10 of 16** categories (`CATEGORIES.slice(0, 10)`); `bars-nightlife`, `courier-delivery`, `weddings-events`, `tours-activities`, `legal-services`, `sports-fitness` are missing from the homepage tiles (they still appear on `/categories`).
- Search (`searchBusinesses`, `src/lib/content.ts:344`) is a **plain substring match on name + category + city + cityName + subcategory only** — it does not search address, description, phone, or subcategory text beyond the exact taxonomy string; no ranking, no fuzzy matching, no typo tolerance.

---

## 3. API endpoints

**There are none.** No `src/pages/api/` directory, no `src/api/` directory, no route file with a `POST`/`PUT`/`DELETE` handler anywhere in `src/`. Verified by file listing and by grep for `POST|PUT|DELETE|Request` handlers (only `Astro.url`/`Astro.params`/`Astro.response` reads exist).

Consequences, all verified:

| Expected endpoint | Status | Evidence |
|---|---|---|
| Submit review | **Missing** | `write-review/[slug].astro:226` — localStorage only |
| Helpful vote | **Missing** | `ReviewCard.astro:85` — "Helpful votes are not saved yet — this count only changes on your device" |
| Sign in / sign up / Google OAuth | **Missing** | Header buttons link to `/about#accounts` (§5) |
| Claim a business | **Missing** | `biz/[slug].astro:424-425` — "there is no claim backend yet"; claim is a link to `/contact` |
| Forgot password / email verify | **Missing** | No auth at all (§5) |
| Admin / moderation | **Missing** | No `/admin` route; `robots.txt` disallows a route that does not exist |
| Search API | **Missing** | Search is a GET form to the `/search` page |
| Any POST form | **Missing** | Every `<form>` in `src/` is `method="get"` (header search, homepage search, `/search`); no `method="post"` anywhere |

Because there are no endpoints, there is also **no CSRF protection, no input validation layer, no rate limiting, and no request logging** — nothing to protect yet, but also nothing to build on: every Phase 4 feature (review submit, voting, auth, claiming) needs an API layer built from zero. There is also no `fetch()` call to any backend from any page script; the only client-side scripts are the write-review draft saver and the ReviewCard helpful-button click handler.

---

## 4. Database

### 4.1 Schema — `db/migrations/001-init.sql` + `002-indexes.sql`

Three tables, all `CREATE TABLE IF NOT EXISTS` (idempotent). Migrations are applied manually via the Neon SQL Editor (header comment in 001; direct Postgres TCP port 5432 is blocked from the sandbox).

**`businesses`** (primary key `slug TEXT`):

| Column | Type | Notes |
|---|---|---|
| `slug` | TEXT PK | URL slug |
| `name` | TEXT NOT NULL | |
| `category` | TEXT NOT NULL | taxonomy slug, **no FK** — free text |
| `subcategory` | TEXT | nullable |
| `city` | TEXT NOT NULL | taxonomy slug, **no FK** |
| `city_name` | TEXT NOT NULL | display name, denormalised |
| `address` | TEXT NOT NULL | |
| `phone` | TEXT | nullable |
| `website` | TEXT | nullable |
| `description` | TEXT NOT NULL | |
| `cover_image` | TEXT | nullable — **null for all 23,090 rows** (§9) |
| `price_range` | TEXT | nullable |
| `added_date` | DATE NOT NULL | |
| `source` | TEXT NOT NULL | public source URL |

**`reviews`** (PK `id SERIAL`):

| Column | Type | Notes |
|---|---|---|
| `id` | SERIAL PK | |
| `business_slug` | TEXT NOT NULL, FK → `businesses(slug)` **ON DELETE CASCADE** | only FK in the whole schema |
| `reviewer_name` | TEXT NOT NULL | |
| `rating` | INTEGER NOT NULL, `CHECK (rating BETWEEN 1 AND 5)` | |
| `title` | TEXT | nullable |
| `body` | TEXT NOT NULL | |
| `sub_ratings` | JSONB | nullable |
| `source` | TEXT NOT NULL, `CHECK (source IN ('native', 'google-maps'))` | |
| `created_at` | DATE NOT NULL | date only, no time |
| `helpful_count` | INTEGER NOT NULL DEFAULT 0 | never incremented (no vote endpoint) |
| `UNIQUE (business_slug, reviewer_name, created_at)` | | seed idempotency key |

**`professionals`** (PK `slug TEXT`):

| Column | Type | Notes |
|---|---|---|
| `slug` | TEXT PK | |
| `type` | TEXT NOT NULL, `CHECK (type IN ('doctor', 'lawyer', 'tutor'))` | |
| `name` | TEXT NOT NULL | |
| `specialty` | TEXT NOT NULL | free text, **no FK** to the taxonomy specialty lists |
| `city` / `city_name` | TEXT NOT NULL | same denormalised pattern |
| `institution` | TEXT | nullable |
| `phone` | TEXT | nullable |
| `source` | TEXT NOT NULL | |

### 4.2 Indexes

- `businesses`: `idx_businesses_category`, `idx_businesses_city`, `idx_businesses_category_city`, `idx_businesses_added_date`, `idx_businesses_added_date_name` (002 — matches `loadFromDb`'s `ORDER BY added_date DESC, name ASC`).
- `reviews`: `idx_reviews_business_slug`, `idx_reviews_created_at`.
- `professionals`: `idx_professionals_type`, `idx_professionals_city`, `idx_professionals_specialty`.
- **No index on `businesses.name`** (A–Z browse sorts in memory), **no full-text index** (search is in-memory substring), **no index on `reviews.helpful_count`** (unused).

### 4.3 What is missing from the schema

- **No `users` table, no sessions, no roles, no password hashes, no OAuth identities, no verification tokens** — auth is impossible without a migration.
- **No `claims`, `reports`, `moderation`, `audit_log`, `images`, `votes`, `favourites`, or `business_owners` tables.**
- **No row-level security (RLS), no Postgres roles/permissions, no `GRANT` statements** in either migration. The single `DATABASE_URL` credential has full read/write on all tables; the only thing limiting writes is that no code path writes (see §4.4).
- **No `updated_at` / `created_at` timestamps on `businesses` or `professionals`** (only `added_date` on businesses); no soft-delete flag; no `status`/`published` flag — there is no way to hide, draft, or moderate a listing.
- `category`/`city`/`specialty` are free-text columns with **no foreign keys to any taxonomy table** (there is no taxonomy table at all — taxonomy lives only in `src/data/taxonomy.ts`).

### 4.4 Code that reads/writes the DB

- **Reads only.** `src/lib/db.ts` (40 lines): one shared `pg.Pool` (`max: 10`), SSL on for non-localhost hosts with `rejectUnauthorized: false`, `getPool()` + a generic `query<T>(text, params?)`. All DB access goes through this module — no other file imports `pg` directly (verified by grep).
- `src/lib/content.ts` (413 lines): `loadFromDb()` runs three parallel `SELECT *` queries with **no WHERE clause and no LIMIT** — it loads the entire `businesses`, `reviews`, and `professionals` tables into memory on **every call**, and every public function (`getBusinesses`, `getBusinessBySlug`, `getBestOf`, `getTopRated`, `getNewlyAdded`, `getStats`, `searchBusinesses`, …) calls `loadData()` → `loadFromDb()` again. The homepage alone calls it at least 4 times per request (`getStats` + `getBusinesses` + `getTopRated` + `getNewlyAdded` + `getBestListSummaries`, which itself loops over every category×city combo calling `getBestOf`, each re-loading the full dataset). At 23,090 rows this is the site's main performance liability (see §10).
- `src/lib/site.ts` (361 lines): `getReviewAggregates()` runs one `SELECT business_slug, COUNT(*), AVG(rating) … GROUP BY business_slug` plus a `SELECT COUNT(*) FROM businesses` probe — the only aggregate queries in the codebase. Everything else is in-memory filtering/sorting of the full dataset.
- **Writes:** none at runtime. The only write paths are the offline scripts `scripts/seed-db.mjs` (via `pg`) and `scripts/seed-db-http.mjs` (via `@neondatabase/serverless`), both idempotent upserts from `seed.json`, run manually with `DATABASE_URL` in the environment. Nothing in `src/` issues an `INSERT`/`UPDATE`/`DELETE`.
- **Parameterisation:** all runtime SQL is static text with no interpolated values — there is currently **no SQL-injection surface**, but only because no user input ever reaches SQL. The `query()` helper does accept a `params` array (pass-through to `pg`), so parameterised queries are possible; none are written yet. The moment a search/filter parameter is pushed into SQL (Phase 4), it must use `params`, not string interpolation — there is no example of this in the codebase today.
- **Silent fallback (correctness risk):** `loadFromDb()` returns `null` on **any** failure — DB unreachable, `DATABASE_URL` unset, or DB holding 0 businesses — and `loadData()` then silently serves `src/data/seed.json` (11.87 MB, read from disk per request). A DB outage is therefore **invisible**: the site keeps serving stale seed data with no error, no log line, and no alert. The `catch {}` blocks in `content.ts` and `site.ts` swallow the error entirely.

### 4.5 Seed file — `src/data/seed.json` (11.87 MB)

Mirrors the DB schema exactly (see `src/lib/types.ts`). It is both the fallback data source and the sitemap source (§1.3) and the seed source for the DB scripts. It is committed to the repo.

---

## 5. Auth — confirmed absent

**There is no auth system.** Verified: no login/register/session/cookie/password/role code anywhere in `src/`; no `users` table (§4.3); no middleware (§2.3); no API endpoints (§3); no OAuth library in `package.json`; no session cookie set by any page; `privacy.astro:45` states "There are no user accounts on this site yet".

Every place the UI implies auth exists (all of these are gaps, not features):

| Location | What the user sees | Reality |
|---|---|---|
| `src/components/Header.astro:96-106` | "Sign in" and "Sign up" buttons in the header on every page | Both link to `/about#accounts`; comment (lines 4–7): "NOT wired in v1 — there is no auth system yet". `title` attributes say "Accounts are coming soon" |
| `src/pages/about.astro:38-43` | "Accounts — coming soon" section explaining Sign in / Sign up buttons do nothing yet | Honest placeholder, but it is the only account surface |
| `src/pages/biz/[slug].astro:103` (FAQ) | "you will be asked to sign in with Google only when you post" | No Google OAuth exists; the write-review page says the same thing (§2.2) |
| `src/pages/write-review/[slug].astro:66, 200` | "we'll ask you to sign in (one tap with Google)"; "Google sign-in at posting is coming soon" | Form never submits; draft lives in localStorage only |
| `src/pages/biz/[slug].astro:421-435` | "Are you the owner? — Claim this business" card + button | Button links to `/contact`; text admits "there is no claim backend yet" |
| `src/components/Footer.astro:88` | "Claim a listing" footer link | Links to `/contact` (unmonitored placeholder inbox) |
| `src/pages/terms.astro:53` | "Businesses may … claim a listing" | No claim mechanism exists |
| `src/pages/contact.astro:14, 30` | Claims/corrections "by email" to a placeholder address | "the site does not run a monitored inbox yet, so we cannot promise a reply" |
| `src/components/ReviewCard.astro:85` | "Helpful (N)" vote button | Client-side counter only; no account, no vote persistence, no duplicate-vote protection |
| `src/pages/privacy.astro:45` | "When you write a review, we collect the review itself and the name you choose" | No review is ever collected (no backend); the sentence describes a flow that does not exist yet |

---

## 6. Vercel config — `vercel.json` (678 bytes, headers only)

```json
{"headers":[{"source":"/(.*)","headers":[
  {"key":"Content-Security-Policy","value":"default-src 'self'; script-src 'self' 'unsafe-inline' https://va.vercel-scripts.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: https:; connect-src 'self' https://va.vercel-scripts.com; frame-ancestors 'none'; base-uri 'self'; form-action 'self' mailto:"},
  {"key":"X-Frame-Options","value":"DENY"},
  {"key":"X-Content-Type-Options","value":"nosniff"},
  {"key":"Referrer-Policy","value":"strict-origin-when-cross-origin"},
  {"key":"Permissions-Policy","value":"camera=(), microphone=(), geolocation=(), payment=()"}
]}]}
```

What **is** configured: a CSP (present — good) plus the standard hardening headers above, applied to all routes.

What is **not** configured (verified absent from `vercel.json` and the repo):

- **No `redirects`, no `rewrites`** — no www/non-www canonicalisation, no trailing-slash rule, no legacy-URL handling. Note: the sitemap integration emits some static pages with a trailing slash (`/about/`) while internal links use no trailing slash (`/about`) — both serve, so the same content exists at two URLs.
- **No `crons`** — no scheduled jobs (no daily check, no sitemap refresh, no seed sync). `scripts/daily-check.mjs` exists but is manual (`node scripts/daily-check.mjs`).
- **No `env` block** — no env vars are declared in the file.
- **No `functions` block** — no per-function memory/timeout/max-duration settings; the default serverless limits apply to pages that load 23,090 rows per request (§4.4).
- **No `headers` for caching** — no `Cache-Control` on pages or images; every SSR page is rendered fresh per request.
- **No `cleanUrls`, no `trailingSlash` setting.**
- **CSP weaknesses:** `script-src` and `style-src` both allow `'unsafe-inline'`; `img-src … https:` allows images from any HTTPS origin. There is no `object-src`, no `upgrade-insecure-requests`, no `report-uri`/`report-to`.
- **No cookie-consent banner, no cookie policy page** (footer has no cookie-policy link; `privacy.astro:60-64` says only "This site does not set tracking cookies of its own").

### Env vars referenced in code

| Variable | Referenced in | Purpose |
|---|---|---|
| `DATABASE_URL` | `src/lib/db.ts:14` (`process.env.DATABASE_URL ?? import.meta.env.DATABASE_URL`), `scripts/seed-db.mjs:36`, `scripts/seed-db-http.mjs:22` | Neon Postgres connection string — the **only** secret the app needs |
| `RGP_SITE_URL` | `scripts/daily-check.mjs:20` | Overrides the site URL for the manual daily check; defaults to the live URL |

No other env vars are read anywhere. `DATABASE_URL` is not present in any file in the repo (and was not searched for outside the repo).

---

## 7. Third-party integrations

| Service | How it is wired | Evidence |
|---|---|---|
| **Neon Postgres** | Runtime via `pg` pool in `src/lib/db.ts`; seed scripts via `pg` (`seed-db.mjs`) and `@neondatabase/serverless` over HTTPS (`seed-db-http.mjs`, because direct TCP 5432 is blocked from the sandbox). Migrations applied manually in the Neon SQL Editor | `src/lib/db.ts`, `scripts/seed-db*.mjs`, `db/migrations/*.sql` |
| **Vercel** (hosting + serverless) | `@astrojs/vercel` adapter; `vercel.json` headers; deployment is the live site | `astro.config.mjs`, `vercel.json` |
| **Vercel Analytics** | `<Analytics />` in `src/layouts/BaseLayout.astro:6,58` (`@vercel/analytics/astro`); CSP allowlists `https://va.vercel-scripts.com` | `BaseLayout.astro`, `vercel.json` |
| **Google Fonts (Poppins)** | External stylesheet + preconnects in `BaseLayout.astro:46-51`; CSP allowlists `fonts.googleapis.com` / `fonts.gstatic.com` | `BaseLayout.astro` |
| **Google Maps** | **Links only, no API, no embed, no key.** `mapsUrl()` builds a `https://www.google.com/maps/search/?api=1&query=…` link from name + address; used on biz pages ("Get directions") | `src/lib/site.ts:35-37`, `biz/[slug].astro:217` |
| **Unsplash (images)** | **Downloaded, not hotlinked.** 8 category cover photos in `public/images/categories/*.jpg`, source URLs + licence recorded in `docs/image-sources.md`. No Unsplash/Pexels hotlink exists in `src/` (grep for `unsplash|pexels|images.unsplash` in `src/` returns nothing) | `docs/image-sources.md`, `src/lib/site.ts:22-31` |
| **OpenStreetMap / Overpass API** | **Data source only, offline.** 23,040 of 23,090 businesses were imported from OSM via `scripts/osm-import.mjs` (Overpass API, ODbL). Footer carries the required OSM attribution + ODbL licence links. No live OSM/Overpass call at runtime | `scripts/osm-import.mjs`, `docs/osm-pipeline.md`, `src/components/Footer.astro:136-138` |
| **Third-party source sites** | `source` field on every business is a public URL (branches.pk, serenahotels.com, marriott.com, explorepakistan.live, rabaat.com, etc.). These are stored data, not integrations — no code fetches them at runtime | `src/data/seed.json` (sampled) |
| **No other integrations** | No email provider (contact is a `mailto:` link), no OAuth provider, no payment provider, no image CDN, no search service (Algolia/Typesense), no error tracker (Sentry), no logging service, no CMS | Verified by `package.json` + grep of `src/` for `fetch(`, `https://` (only Google Fonts, Google Maps links, and the sitemap `SITE` constant) |

---

## 8. Incomplete / duplicated / broken / unused — full list

### 8.1 Placeholder / "coming soon" / "not yet" text (grep-verified, exact strings)

| Text | File:line |
|---|---|
| "Accounts — coming soon" + Sign in/Sign up explanation | `src/pages/about.astro:38-43` |
| "this email address is a placeholder for now — the site does not run a monitored inbox yet" | `src/pages/contact.astro:30` |
| "Claims are handled by email for now — there is no claim backend yet." | `src/pages/biz/[slug].astro:424-425` |
| "Your draft is saved on your device, and you will be asked to sign in with Google only when you post." (FAQ) | `src/pages/biz/[slug].astro:103` |
| "Google sign-in at posting is coming soon" / "we'll ask you to sign in (one tap with Google)" / "is coming soon; your draft will be waiting when it launches" | `src/pages/write-review/[slug].astro:26, 66, 200` |
| "Helpful votes are not saved yet — this count only changes on your device." | `src/components/ReviewCard.astro:85` |
| "Accounts are coming soon — no sign-in yet" / "…no sign-up yet" (button titles) | `src/components/Header.astro:96, 103` |
| "there is no Google OAuth and no review backend" (code comment) / "localStorage only — there is no backend in v1" | `src/pages/write-review/[slug].astro:3, 226` |
| "There are no user accounts on this site yet" | `src/pages/privacy.astro:45` |
| "no 'most reviewed' claim is made anywhere" (comment — honest, but confirms missing data) | `src/pages/doctors.astro:4`, `lawyers.astro:5`, `tutors.astro:4` |

No `TODO` / `FIXME` / `XXX` strings exist anywhere in `src/` (grep returns nothing).

### 8.2 Hardcoded photo reuse (the image problem)

- **`coverImage` is `null` for all 23,090 businesses** (verified by counting `src/data/seed.json`; `docs/image-sources.md` confirms it). No business has its own photo.
- Only **8 category cover photos** exist (`public/images/categories/`: restaurants, cafes, hotels, beauty-spa, shopping, health-medical, education, services) for **16 taxonomy categories** — 8 categories have no cover at all (`bars-nightlife`, `automotive`, `professionals`, `courier-delivery`, `weddings-events`, `tours-activities`, `legal-services`, `sports-fitness`).
- `src/components/BusinessCard.astro:21` renders `business.coverImage ?? categoryCover(category)` — so **every card in a category shows the same single stock photo** (e.g. all 5,722 restaurants show the same Unsplash restaurant-interior photo). The 8 covered categories reuse one photo each across thousands of listings; the other 8 fall back to a coloured icon placeholder.
- `src/pages/biz/[slug].astro:147-153` — the biz-page hero is **always** an empty peach/cream rectangle with a category icon (the comment admits `coverImage` is null for all seed businesses). There is no per-business photo anywhere on the site.
- `src/lib/site.ts:18` notes the split explicitly: "BusinessCard.astro itself still renders its coloured placeholder (components are owned by another agent…)" — i.e. the card and the data pages disagree about which fallback to use (card: category photo if available, else icon placeholder; biz page: icon placeholder always).
- No image-uniqueness validation exists anywhere (no SHA-256/pHash, no image-ownership table).

### 8.3 Dead / unused code

- **No dead components.** All 10 components in `src/components/` are referenced: `BusinessCard` (4 pages), `CategoryIcon` (6), `Footer` (BaseLayout), `Header` (BaseLayout + biz page), `Pagination` (5), `ProfessionalDirectory` (3), `RankBadge` (best/[list] only), `RatingBars` (biz only), `ReviewCard` (biz only), `StarRating` (5). Verified by grep per component.
- **Dead dependency (runtime):** `@neondatabase/serverless` is in `dependencies` but is imported only by `scripts/seed-db-http.mjs` — it is never imported by any `src/` file. It ships in the server bundle's dependency tree for no runtime purpose.
- **Dead config:** `robots.txt` disallows `/api/` and `/admin/` — neither route exists.
- **Dead sitemap filter:** `astro.config.mjs` sitemap `filter` excludes `/admin` — no admin route exists to exclude.
- **Unused taxonomy data:** `DOCTOR_SPECIALTIES` (36 entries) is used only as filter options on `/doctors`, but only 5 specialties have any doctors (§9). `LAWYER_PRACTICE_AREAS` (8) and `TUTOR_SUBJECTS` (11) are defined in `taxonomy.ts` but **only 1 practice area and 2 subjects have any professionals**. `CITIES` lists 20 cities; 16 have zero listings.
- **Unused script:** `scripts/daily-check.mjs` is a manual script with no cron/scheduler calling it (see §6); it was also the only file with uncommitted changes at audit time (`git status`: `M scripts/daily-check.mjs`).
- **`src/lib/site.ts:getBestListSummaries()`** is called by both the homepage and `/best` and recomputes every combo's ranking from scratch on each request (see §4.4) — not dead, but the most expensive function on the site.

### 8.4 Dead / misleading links

| Link | File | Problem |
|---|---|---|
| "Best of 2026 awards" → `/best` | `src/components/Footer.astro:40` | No awards page exists; the link just goes to the best-of index |
| "Pricing" → `/contact` | `src/components/Footer.astro:90` | No pricing page; goes to the placeholder contact page |
| "Trust & safety" → `/methodology` | `src/components/Footer.astro:109` | No trust-&-safety page; methodology does not cover moderation/appeals |
| "Best of Pakistan" / "Top rated" / "Newly added" / "A to Z directory" / "Cities" → `/best` or `/browse` | `Footer.astro:39, 49-52` | All collapse to two generic pages; "Cities" goes to the A–Z list, not a cities page |
| "Sign in" / "Sign up" → `/about#accounts` | `Header.astro:96-106` | Dead-end by design (see §5) |
| `hello@reviewguru-pakistan.vercel.app` (mailto) | `contact.astro:28` | Placeholder address, unmonitored inbox (§5) |
| Category tiles on homepage | `index.astro:33` | Only 10 of 16 categories linked; 6 categories unreachable from the homepage |
| Footer "Developers" column | `Footer.astro` | No API / MCP server / LLM manifest / Reviews RSS / Cookie policy links exist (footer has no such links at all) |

### 8.5 Broken / inconsistent behaviour (verified in code, not just style)

1. **No custom 404 page** (`src/pages/404.astro` absent). Unknown `/biz/*` and `/best/*` slugs return status 404 with an in-page message, but any other bad URL (e.g. `/nonexistent`, `/admin`) gets Vercel's default black 404.
2. **Biz-page reviews have no avatars, no sort control, no pagination.** Reviews render newest-first only (`biz/[slug].astro:49` sorts by `createdAt` desc); there is no "most helpful" / "highest" / "lowest" sort, no pagination, no report/edit/delete affordance. `ReviewCard.astro` shows reviewer name + relative date + stars + title + body + sub-ratings + source label — no avatar, no verified-visit badge.
3. **"Visit website" button missing for 97.3% of listings** — rendered only when `website` is set (`biz/[slug].astro:228-237`); 22,463 of 23,090 businesses have `website: null`.
4. **Phone missing for 85.6% of listings** (19,768 null) — contact details are mostly absent, yet the biz page has no "phone not listed" treatment noted in the audit scope (verified: no phone display block was found in the biz template's detail card beyond address/category — see §9 for counts).
5. **Sitemap is built from the seed file, not the DB** (§1.3) — a drift risk: if the DB is updated without re-committing `seed.json`, the sitemap lists stale combos.
6. **Trailing-slash duplication:** static pages are prerendered as `/about/index.html` (served at `/about/`) while all internal links use `/about`. Both URLs serve the same content with no canonical redirect.
7. **`/best` lists combos with 0 qualifying businesses as unlinked text** — honest, but it means most of the page is dead text: only 9 combos in the entire dataset have ≥1 qualifying business (see §9), so the "Best of Pakistan" index is overwhelmingly empty rows.
8. **`getBestListSummaries()` + homepage = N+1 full-dataset loads per request** (§4.4). No caching, no `Cache-Control`, no ISR.
9. **Search misses address/description** (§2.3) — a user searching "MM Alam Road" or "nihari" in a description gets nothing.
10. **`sub_ratings` is JSONB with no validation beyond the type** — the four known keys (service/value/ambiance/food) are enforced only in `ReviewCard.astro` rendering, not in the schema.
11. **`added_date` is a DATE with no time** and there is no `updated_at` — "Newly added" ordering ties on the same date and falls back to name sort in SQL (`ORDER BY added_date DESC, name ASC`), which is not a true recency order within a day.
12. **Review dates are dates only** (`created_at DATE`); `ReviewCard.astro` relative-date logic ("Today/Yesterday/N days ago") is computed from the date with no time, so same-day reviews are approximate.

---

## 9. Data inventory (from `src/data/seed.json` — the file the site falls back to and the sitemap is built from; DB counts were reported as identical by the seed commit `2b4a305`: 23,090 / 41 / 27)

### 9.1 Totals

| Table / set | Count |
|---|---|
| Businesses | **23,090** |
| Reviews | **41** |
| Professionals | **27** |
| Seed file size | 11.87 MB |

### 9.2 Businesses by city

| City | Count | Share |
|---|---|---|
| Karachi | 17,690 | 76.6% |
| Lahore | 2,747 | 11.9% |
| Islamabad | 2,084 | 9.0% |
| Rawalpindi | 569 | 2.5% |
| Other 16 taxonomy cities | **0** | — |

16 of 20 taxonomy cities have **zero** listings: Faisalabad, Multan, Peshawar, Quetta, Sialkot, Gujranwala, Hyderabad, Murree, Abbottabad, Bahawalpur, Sargodha, Sukkur, Larkana, Mardan, Gujrat, Jhelum.

### 9.3 Businesses by category (14 of 16 taxonomy categories have data)

| Category | Count |
|---|---|
| shopping | 6,945 |
| restaurants | 5,722 |
| health-medical | 2,776 |
| education | 2,333 |
| automotive | 1,703 |
| hotels | 1,125 |
| beauty-spa | 875 |
| cafes | 796 |
| sports-fitness | 269 |
| tours-activities | 219 |
| courier-delivery | 166 |
| bars-nightlife | 62 |
| legal-services | 60 |
| services | 39 |
| **professionals** | **0** |
| **weddings-events** | **0** |

Categories with zero businesses: `professionals`, `weddings-events`. Note `bars-nightlife` (62 listings) exists in a country where bars are not a meaningful category — worth a data-quality review, not verified as wrong.

### 9.4 Field completeness (businesses)

| Field | Non-null | Null / empty | Notes |
|---|---|---|---|
| `coverImage` | **0** | 23,090 (100%) | No business photo exists (§8.2) |
| `website` | 627 | 22,463 (97.3%) | |
| `phone` | 3,322 | 19,768 (85.6%) | |
| `subcategory` | 12,271 | 10,819 (46.9%) | |
| `description` | 23,090 | 0 | All present |
| `address` | 23,090 | 0 | All present (some are city/locality fallbacks per `osm-import.mjs` comments) |
| `priceRange` | not counted separately | — | Field exists in schema/seed; coverage not measured in this audit |

### 9.5 Reviews

- **41 reviews total, all `source: 'google-maps'`, zero `source: 'native'`** — no review has ever been written on the platform.
- Spread across only **9 businesses** (all 9 have ≥3 reviews, so all 9 qualify for best-of lists): Monal (4), Savour Foods Blue Area (5), Kolachi (5), Cooco's Den (5), Salt'n Pepper Village (3), Xanders (4), Phajja Siri Paye (5), Haveli (5), Spice Bazaar (5).
- Rating distribution: 5★: 22, 4★: 12, 3★: 2, 2★: 1, 1★: 4. (Global mean ≈ 4.2 — this is the `C` in the Bayesian formula, computed from just 41 reviews.)
- **23,081 of 23,090 businesses (99.96%) have zero reviews.** The entire ranking system (Bayesian + min-3) therefore operates on 9 businesses.
- Only **9 category×city combos** in the whole dataset have ≥1 qualifying business — that is the entire content of every "Best of" list on the site.

### 9.6 Professionals

| Type | Count | Cities | Specialties actually present |
|---|---|---|---|
| Doctor | 18 | Karachi 4, Lahore 9, Islamabad 5 | Cardiologist 9, Oncologist 6, Dermatologist 3, ENT Surgeon 1 — **4 of 36** taxonomy specialties |
| Lawyer | 6 | Karachi 2, Lahore 2, Islamabad 2 | Corporate Law 5, Civil Litigation 1 — **2 of 8** practice areas |
| Tutor | 3 | Lahore 3 | Mathematics 2, Physics 1 — **2 of 11** subjects |

Exact professional rows (from seed): doctors — Cardiologist Karachi ×4, Oncologist Lahore ×6, Cardiologist Islamabad ×3, Dermatologist Islamabad ×1, ENT Surgeon Islamabad ×1, Dermatologist Lahore ×3 (total 18); lawyers — Corporate Law Karachi ×1, Lahore ×2, Islamabad ×2, Civil Litigation Karachi ×1 (total 6); tutors — Mathematics Lahore ×2, Physics Lahore ×1 (total 3). No professional has a review, a photo, or a rating; the directory shows specialty/institution/city only, and institution→`/biz` links only when the institution name exactly matches a business name (`src/lib/site.ts: loadProfessionalDirectory`).

### 9.7 Duplicates / near-duplicates

- **Slug duplicates: 0** (23,090 unique slugs).
- **Name duplicates: 324 name groups** appear more than once (same lowercased name, different slugs/cities — mostly genuine chains/branches, e.g. Tehzeeb Bakers ×3, Savour Foods ×3, BBQ Tonight ×2, Dunkin' Donuts ×2). Not verified whether these are distinct branches or duplicate imports — the data carries no branch identifier.
- **Near-duplicate confirmed:** `14th street pizza` (slug `14th-street-pizza-karachi`, Karachi) vs `14th Street Pizza` (slug `14th-street-pizza-islamabad`, Islamabad) — same chain, different case in the stored name, different slugs. The "14 Street Pizza" vs "14th Street Pizza" pair from the visual audit is the same underlying issue: near-identical names with no canonicalisation.
- No automated duplicate detection exists (no script, no DB constraint beyond the review-uniqueness key).

---

## 10. Prioritised issue list for the rebuild

### CRITICAL

1. **No auth, no users, no sessions, no roles — the entire Phase 4 user system is missing.** No `users` table, no login/register/OAuth code, no middleware, no API layer (§3, §4.3, §5). Every account-dependent feature (review submit, voting, claiming, admin) is blocked on this.
2. **No write path at all: reviews cannot be submitted, votes cannot be saved, claims cannot be filed.** Write-review saves to localStorage only (`write-review/[slug].astro:226`); helpful votes are client-side only (`ReviewCard.astro:85`). The site is read-only by construction.
3. **Every page load pulls the entire database into memory, multiple times per request.** `loadFromDb()` runs three unfiltered `SELECT *` queries with no LIMIT and every content function re-runs them; the homepage triggers ≥4 full loads plus one per category×city combo inside `getBestListSummaries()` (`src/lib/content.ts:143-166`, `src/lib/site.ts:318-343`). No caching, no `Cache-Control`, default serverless function limits (`vercel.json` has no `functions` block). This will degrade sharply as the dataset grows past 23k rows.
4. **Silent seed fallback hides DB outages and serves stale data with no error.** `loadFromDb()` returns `null` on any failure and `loadData()` silently serves `seed.json`; all `catch {}` blocks swallow errors (`src/lib/content.ts:165-173, 187-196`). A broken `DATABASE_URL` or a failed migration is invisible to everyone, including the operator.
5. **99.96% of businesses have zero reviews and 100% have no photo.** 41 reviews across 9 businesses; `coverImage` null for all 23,090 rows. The ranking system, the "Best of" pages, and the review UI all operate on a dataset that is effectively empty of the content the site exists to show (§9.5, §8.2).
6. **No admin panel, no moderation, no audit log, no content-report handling.** No `/admin` route, no `reports`/`moderation`/`audit_log` tables, no RLS, no roles (§4.3, §5). There is no way to remove a fake listing, hide a bad review, or see who changed what. The single DB credential has full write access and the only write paths are manual seed scripts.

### HIGH

7. **Photo system is one stock photo per category reused across thousands of listings** — all 5,722 restaurants show the same Unsplash interior; 8 of 16 categories have no cover at all and fall back to an icon; every biz-page hero is an empty peach rectangle (`BusinessCard.astro:21`, `biz/[slug].astro:147-153`, `site.ts:22-31`). No uniqueness validation, no image-ownership table.
8. **No custom 404 page** — `src/pages/404.astro` does not exist; unmatched URLs get Vercel's default black 404. Biz/best slugs return a 404 status with an in-page message, but the rest of the site has no branded not-found handling.
9. **Geographic and category coverage is extremely skewed.** Karachi is 76.6% of listings; 16 of 20 cities and 2 of 16 categories have zero data; doctors cover 4 of 36 specialties; lawyers 2 of 8 practice areas; tutors 2 of 11 subjects (§9). The site presents itself as "Pakistan-wide" while being a Karachi-heavy directory with three other cities.
10. **Contact/claim surface is a dead end.** The only contact is an unmonitored placeholder `mailto:` (`contact.astro:30`); claims route to it (`biz/[slug].astro:424-425`); there is no inbox, no ticket, no acknowledgement. A business owner trying to claim a listing gets no reply by design.
11. **Sitemap is generated from the seed file, not the DB** (`astro.config.mjs: customPages()`), so it can go stale independently of the live data; `/biz/*` URLs are excluded by policy, so 23,090 pages depend entirely on internal linking for discovery.
12. **Search is a naive in-memory substring match** on 5 fields only — no address/description search, no ranking, no typo tolerance, and it loads the full dataset to do it (`content.ts:344-360`).

### MEDIUM

13. **CSP allows `'unsafe-inline'` for scripts and styles and `img-src https:` from any origin** (`vercel.json`) — the CSP exists but is permissive; no `report-uri`, no `object-src`, no `upgrade-insecure-requests`.
14. **No rate limiting, no CSRF protection, no request logging, no error tracking** — nothing exists yet to protect the write endpoints Phase 4 will add; there is also no Sentry/logging service wired (§3, §7).
15. **Footer links are misleading** — "Best of 2026 awards", "Pricing", "Trust & safety" all point at pages that do not cover those topics (§8.4); no API/MCP/LLM-manifest/RSS/cookie-policy links.
16. **Homepage hardcodes Lahore for "Top-rated" and shows only 10 of 16 category tiles** (`index.astro:21, 33`) — Karachi (76.6% of data) has no homepage top-rated section; 6 categories are unreachable from the homepage.
17. **Trailing-slash duplication** — static pages prerender to `/about/` while internal links use `/about`; no redirect/canonical rule in `vercel.json` (§8.5.6).
18. **Data quality: 324 duplicated business names, no branch identifier, no dedup tooling; phone missing on 85.6% and website on 97.3% of listings** (§9.4, §9.7). "Visit website" renders for only 627 businesses.
19. **No tests, no lint, no typecheck script** — `package.json` has no test runner and no `check`/`lint` script; the only verification is `npm run build` (which passed at audit time) and the manual `scripts/daily-check.mjs` (which has no scheduler — no cron in `vercel.json`).

### LOW

20. **`@neondatabase/serverless` is a runtime dependency used only by a seed script** — it should be a devDependency or removed from the server bundle's dependency tree (§8.3).
21. **README is still the stock Astro starter text**; there is no architecture/runbook doc beyond the four pipeline docs in `docs/`.
22. **Review dates are date-only** (`created_at DATE`), so relative dates ("Today/Yesterday") are approximate; businesses have no `updated_at`, so same-day "Newly added" order falls back to name sort (§8.5.11–12).
23. **Biz-page reviews have no sort control, no pagination, no avatars, no report/edit affordance** — acceptable at 5 reviews max today, but the UI has no affordance for growth (§8.5.2).
24. **`robots.txt` disallows `/api/` and `/admin/` routes that do not exist**, and the sitemap filter excludes `/admin` that does not exist — harmless, but indicates config written for a future state.

---

## Appendix — verification notes

- **Counts** were computed by reading `src/data/seed.json` directly with Node (read-only). The DB was not queried (no credential available in the repo, per task instructions) — DB counts are taken from commit `2b4a305`'s message (23,090 / 41 / 27), which matches the seed file exactly.
- **Build** was run once (`npm run build`, exit 0). This regenerated `dist/` and `.vercel/output/` (both gitignored build artifacts); no source file was modified. `git status` after the build shows only the pre-existing `M scripts/daily-check.mjs`.
- **Live site was not re-fetched** as part of this audit beyond the repo; claims about live behaviour (e.g. "homepage shows 23,090") are taken from the task context and the commit messages, not re-verified here. Where the repo and the live site could differ (notably the DB-vs-seed question), this is stated explicitly.
- **One correction to the task context:** the professional counts in the brief said "professionals (27)" — confirmed. The brief also said the DB has "reviews (41)" — confirmed, all `google-maps` source, zero native. The brief's "8 category cover photos for 16 categories" is confirmed exactly (8 files in `public/images/categories/`).
- **Not verified:** whether the live DB schema matches `db/migrations/001-init.sql` today (commit `2b4a305` notes the tables were once dropped and recreated because an older schema did not match the migration — the current live schema was not re-checked in this read-only audit); live HTTP status codes; live sitemap contents; whether `DATABASE_URL` is set for Preview vs Production in Vercel.

# ReviewGuru Pakistan — SEO + Performance Notes (Phase 8)

**Date:** 30 Nov 2026 · **Worker H (Phase 8)** · **HEAD:** `691e113` (+ uncommitted Phase 6/7 work from parallel workers — see §7)
**Live site:** https://reviewguru-pakistan.vercel.app/ · **Stack:** Astro 7 + Tailwind v4, Vercel serverless, Neon Postgres (seed fallback when DB unreachable).

All numbers below are **measured**, not estimated: `npm run build` timings, `curl -w` response times (median of 3 runs each, warm 60 s in-memory cache, dev server on localhost), byte counts from `curl`/`du`, and counts read from the built `dist/client/sitemap-0.xml`. Nothing here is a Lighthouse/PageSpeed score — see §6 for what could **not** be measured.

---

## 1. Measured performance (dev server, warm cache)

`npm run build`: **9.0 s total** (server built in 7.93 s), 0 errors. Pre-fix run: 12.1 s total / 7.53 s server — the difference is run-to-run noise, not a change.

Response times — median of 3 `curl` runs each (dev server, `DATABASE_URL` unset in sandbox so data comes from the seed fallback; the 60 s Phase 5 cache was warm):

| Page | Status | Median time | HTML bytes |
|---|---|---|---|
| `/` | 200 | 87 ms | 203,513 |
| `/biz/monal-restaurant-islamabad` | 200 | 97 ms | 192,045 |
| `/biz/bbq-tonight-karachi` (0 reviews) | 200 | 102 ms | 133,878 |
| `/best/restaurants-in-lahore` | 200 | 58 ms | 150,659 |
| `/best` | 200 | 65 ms | 115,300 |
| `/search?q=monal` | 200 | 128 ms | 117,501 |
| `/restaurants/karachi` | 200 | 112 ms | 285,317 |
| `/browse` | 200 | 36 ms | 134,300 |
| `/categories` | 200 | 25 ms | 165,991 |
| `/about` (prerendered static) | 200 | 6 ms | 90,107 |
| `/nonexistent` | 404 (branded) | — | — |

**Slowest page: `/search?q=monal` (128 ms).** Why, from the code (not a guess): search is an in-memory substring scan over the full 23,090-business dataset (`searchBusinesses` in `src/lib/content.ts`) plus the review-aggregate load — there is no SQL `WHERE`/index path for search, and every search request re-filters the whole set. Second-slowest is `/restaurants/karachi` (112 ms, 285 KB — the largest page: 50 business cards with photos on one page) and the homepage (87 ms — `getStats` + top-rated + newly-added + best-list summaries in one render; Phase 5's 60 s cache means repeat hits inside a minute do not re-run those loads). All of these are warm-cache numbers; a cold first hit after the cache expires re-loads the dataset and will be slower — that cold time was not measured (it needs the live DB, which the sandbox cannot reach).

### Bundle

- **Client JS: 0 bytes.** There is no client JS bundle at all — no `.js` file under `dist/client/_astro/`. The only interactive scripts are tiny inline ones (review draft saver, helpful button, cookie banner).
- **CSS: one file, 31 KB** (`dist/client/_astro/BaseLayout.*.css`, Tailwind v4 output).
- **Total `dist/`: 6.1 MB**, of which images are 5.8 MB and fonts 40 KB. No bundle problem.

### Images

- `public/images`: **37 files, 5,908,134 bytes total** (16 category covers + 21 business photos). `public/fonts`: **5 Poppins woff2 files, 39,272 bytes total**.
- **Largest image: 296,572 bytes** (`public/images/businesses/saltn-pepper-village-lahore.jpg`, ≈290 KB). **Zero images over 300 KB** — nothing needed re-encoding.
- Every `<img>` in `src/` (5 total) uses a local `/images/**` path — **no external image origins anywhere**. All have `decoding="async"`.
- Lazy-loading: `BusinessCard` images and best-list thumbnails use `loading="lazy"`; the three above-the-fold heroes (biz page, best list, category/city) use `loading="eager"` (or default eager) with `fetchpriority="high"` (added in Phase 8).
- Layout shift: no image can shift layout — cards use `aspect-[16/10]`, the biz hero `aspect-[16/6]`, the best-list thumbnail has explicit `width="128" height="96"`, and the other two heroes have fixed heights (`h-48 sm:h-60`, `h-56 sm:h-72`).
- The homepage has **no hero image** (text + search form only), so there was no homepage hero to give `fetchpriority` to — the three real heroes got it instead.

---

## 2. Caching

- **HTML:** verified live on the dev server — `GET /` and `GET /biz/...` return `cache-control: public, s-maxage=60, stale-while-revalidate=300` (set by `src/middleware.ts`, Phase 5). 404s correctly get **no** cache header. (`curl -I` shows no header because HEAD is not GET — the middleware only sets it for GET; verified with `GET -D`.)
- **Static assets (`/images/*`, `/fonts/*`):** added to `vercel.json` — `Cache-Control: public, max-age=86400, must-revalidate` (1 day). **Deliberately NOT `immutable` and NOT a year:** these files have fixed filenames (no content hash in the name), so a replaced photo/font under the same name must be re-fetchable within a day. If filenames ever become content-hashed, switch to `immutable, max-age=31536000`.
- **Caveat:** `vercel.json` headers only apply on Vercel. The dev server serves statics with `Cache-Control: no-cache`, so the asset headers **could not be verified until after deploy** — the coordinator should `curl -I` a live image/font URL and confirm `max-age=86400`.

---

## 3. SEO — what was verified and fixed

### 3.1 Titles + meta descriptions

Checked every public page by reading its `BaseLayout` call **and** by curling the rendered HTML (25 URLs, all 200 except the two logged-out redirects below). **All have a unique `<title>` and a unique `<meta name="description">`.**

- **Fixed:** `/search` title was `Search: monal | ReviewGuru Pakistan | ReviewGuru Pakistan` — the page appended the site name and `BaseLayout` appended it again. Now `Search: monal | ReviewGuru Pakistan` (single suffix).
- `/account` → 302 to `/login?next=/account` and `/claim/<slug>` → 302 to `/login?next=/claim/...` when logged out — correct behaviour, not an SEO gap (both pages have titles/descriptions for signed-in renders).
- Only `src/pages/logout.astro` has no `BaseLayout` — it is a redirect-only route (302 to `/`), so it correctly has no HTML.
- **False-alarm note:** the string `Read and share honest reviews of restaurants, hotels, and businesses across Pakistan.` appears in the rendered HTML of *every* page — but it is the **footer body copy** (`Footer.astro:33`), not a meta description. Every page's actual `<meta name="description">` is unique (spot-checked `/`, `/about`, and all others by reading their props). Do not re-flag this.
- No standalone `/cookie-policy` page existed at the start of Phase 8 — the footer linked to `/privacy#cookies`. The Phase 7 worker has since created `src/pages/cookie-policy.astro` (unique title + description, verified 200).

### 3.2 Canonical URLs — fixed

**Before:** `BaseLayout` emitted `<link rel="canonical" href={Astro.url.href}>` — the *request* URL. That leaked `http://localhost:4321/` in dev, kept `?q=` query strings (e.g. `/search?q=monal`), and kept trailing slashes (`/about/`).

**After:** the canonical is built from `Astro.site` (the production origin from `astro.config.mjs`) + the pathname with the trailing slash stripped (root `/` kept) and no query string. Verified in rendered HTML:

- `/` → `https://reviewguru-pakistan.vercel.app/`
- `/search?q=monal` → `https://reviewguru-pakistan.vercel.app/search`
- `/biz/monal-restaurant-islamabad` → `https://reviewguru-pakistan.vercel.app/biz/monal-restaurant-islamabad`
- Built prerendered `/about` → `https://reviewguru-pakistan.vercel.app/about`

`og:url` uses the same canonical value.

### 3.3 Open Graph — fixed

**Before:** `og:image` was emitted only when a page passed `ogImage` — the homepage and every biz page had **no `og:image` at all**, and the best-list page passed a **relative** path (`/images/categories/restaurants.jpg`), which is invalid for scrapers.

**After:** `BaseLayout` always emits an absolute `og:image` (and matching `twitter:image`). A passed `ogImage` is absolutised against the production origin; when none is passed the default is the real local photo `/images/categories/restaurants.jpg` (242 KB, freely licensed — see `docs/image-sources.md`), never a placeholder URL. The biz page now passes its own cover (`business.coverImage ?? categoryCover`), so Monal's og:image is its own photo. Verified: `/`, `/biz/monal-restaurant-islamabad`, `/best/restaurants-in-lahore` all emit absolute `og:image`; `og:title`, `og:description`, `og:type` (`website`), `og:url` present on all three.

### 3.4 robots.txt — verified, no change needed

`public/robots.txt` (200 on dev): `Allow: /`, `Disallow: /api/`, `Disallow: /admin/`, `Sitemap: https://reviewguru-pakistan.vercel.app/sitemap-index.xml`. Correct as-is.

### 3.5 Sitemap — fixed (auth pages removed, trailing slash normalised)

Built `dist/client/sitemap-0.xml` (+ `sitemap-index.xml` pointing at it):

| Check | Result |
|---|---|
| Total URLs | **72** (was 78 before Phase 8) |
| `/biz/*` URLs | **0** — exclusion is policy (Kalu, 30 Nov), **unchanged** |
| `/search` URLs | **0** — unchanged |
| Best-of lists | **3** (`restaurants-in-islamabad/karachi/lahore`) + the `/best/` index |
| Category×city combos | 56 (14 categories × 4 cities) |
| Trailing-slash URLs (other than root) | **0** — was 21 |
| Auth/private pages | **0** — was 7 |

**Fixes in `astro.config.mjs`:** the sitemap `filter` now also excludes `/account`, `/login`, `/logout`, `/register`, `/forgot-password`, `/reset-password`, `/verify-email` (private pages that must never be indexed; `/logout` is a redirect-only route). A `serialize` hook strips the trailing slash from every sitemap URL except the root, so sitemap URLs now match the canonical URLs exactly. `/admin` and `/search` exclusions unchanged. The sitemap is still built from `src/data/seed.json` at build time, not from the live DB (SEC-13 drift risk — Phase 5's job, unchanged here).

Note: `/sitemap-index.xml` returns **404 on the dev server** — `@astrojs/sitemap` only generates at build time. Verified from the built `dist/` output instead.

### 3.6 Trailing-slash duplication — fixed (edge redirect still needs a live check)

- `vercel.json`: added `"trailingSlash": false` — Vercel will redirect `/about/` → `/about` (and every other trailing-slash URL to its no-slash form) at the edge.
- Canonicals now point at the no-slash URL (§3.2) and the sitemap emits no-slash URLs (§3.5), so all three signals agree.
- **Not verifiable in the sandbox:** the actual 301 redirect happens on Vercel's edge, not in the dev server. After deploy the coordinator should `curl -I https://reviewguru-pakistan.vercel.app/about/` and confirm a redirect to `/about`.

### 3.7 404 page — verified

`src/pages/404.astro` is branded (same header/footer, "Page not found", search box). `curl /nonexistent` returns **404** with that page. It correctly gets no `Cache-Control` header from the middleware.

### 3.8 Structured data

**Verified in rendered HTML (not just source):**

- **Biz page, reviewed business** (Monal, 4 reviews): `LocalBusiness` + `AggregateRating` (`reviewCount: 4`, real) + `FAQPage`. No `Review` type.
- **Biz page, 0-review business** (BBQ Tonight, Karachi): `FAQPage` only — **no `LocalBusiness` aggregateRating is emitted when `reviewCount` is 0**. The code gates the whole `LocalBusiness` block on `hasReviews` (`reviewCount > 0`), so no fake rating can ever be emitted. Verified, not assumed.
- **Best list** (`/best/restaurants-in-lahore`): `FAQPage` + **new `ItemList`** (added in Phase 8) with 5 `ListItem`s, positions 1–5, each with the business name and its absolute `/biz/...` URL. Positions, names and URLs only — no ratings, no reviews.
- **No `Review` JSON-LD anywhere** (`"@type":"Review"` count is 0 on `/`, `/biz/monal-…`, `/best/restaurants-in-lahore`).

**Decision — no Review JSON-LD, deliberately.** Google's current structured-data guidelines do not allow self-serving Review markup: a site may not mark up reviews of its own listings that it collected itself. The existing scope — `LocalBusiness` (only when real reviews exist, with the real count), `FAQPage`, and `ItemList` for ranked lists — is the compliant scope. Do not add `Review` or `AggregateRating` for 0-review businesses, and do not add review text as structured data, without a fresh check of Google's guidelines.

**Escaping:** all JSON-LD goes through `jsonLd()` (`src/lib/site.ts`), which `JSON.stringify`s and escapes every `<` as `\u003c`, so a `</script>` breakout is impossible by construction. No payload test was run (no business name in the data contains `<`); the guarantee rests on reading that function.

### 3.9 Files changed in Phase 8

| File | Change |
|---|---|
| `src/layouts/BaseLayout.astro` | Production-origin canonical (no slash/query/localhost); absolute `og:image` with a real local default; `og:url` = canonical |
| `src/pages/search.astro` | Title no longer double-appends `\| ReviewGuru Pakistan` |
| `src/pages/biz/[slug].astro` | Passes its cover photo as `ogImage`; hero `<img>` gains `fetchpriority="high"` |
| `src/pages/best/[list].astro` | New `ItemList` JSON-LD (gated on `hasRanked`); hero `<img>` gains `fetchpriority="high"` |
| `src/pages/[category]/[city].astro` | Hero `<img>` gains `fetchpriority="high"` |
| `astro.config.mjs` | Sitemap filter excludes auth pages; `serialize` strips trailing slashes |
| `vercel.json` | `"trailingSlash": false`; `Cache-Control: public, max-age=86400, must-revalidate` for `/images/*` and `/fonts/*` |
| `docs/seo-notes.md` | This file |

**Not changed (out of scope):** `src/lib/db.ts`, `src/lib/content.ts`, `src/lib/site.ts`, `src/middleware.ts`, `src/lib/auth.ts`, admin/auth/review API code, `db/migrations/*`. No commit, no push, no deploy. No secret in any file. Brand colours (`#FF4C28` + `#FFF5F0`, Poppins) untouched.

---

## 4. Verification summary

- `npm run build` — **passes, 0 errors** (9.0 s total; server built in 7.93 s).
- `npm test` — **69/69 passed**.
- Dev-server curl matrix — `/` (200 + canonical + OG), `/biz/monal-restaurant-islamabad` (200 + `LocalBusiness` JSON-LD, real `reviewCount: 4`), `/biz/bbq-tonight-karachi` (200, no `aggregateRating`), `/best` (200), `/best/restaurants-in-lahore` (200 + new `ItemList`), `/search?q=monal` (200, fixed title, canonical without query), `/nonexistent` (404, branded), `/robots.txt` (200), `/sitemap-index.xml` (404 on dev — build-time only; verified in `dist/` instead).
- `vercel.json` is valid JSON. Sitemap re-verified from the fresh build: 72 URLs, 0 trailing-slash, 0 auth, 0 `/biz/`, 0 `/search`.

---

## 5. What could NOT be verified (needs the live URL after deploy)

1. **Real-browser Core Web Vitals — LCP, INP, CLS.** There is no headless browser in this sandbox, so no LCP/INP/CLS score exists for this site. What *can* be said from the code + measurements: HTML is 90–285 KB, CSS is 31 KB, client JS is 0 bytes, images are lazy-loaded below the fold with reserved aspect ratios / fixed heights (no image-driven layout shift), and the three heroes are `fetchpriority="high"`. The coordinator should run **PageSpeed Insights on the live URL after deploy** and record the real LCP/INP/CLS.
2. **Vercel edge behaviour:** the `/about/` → `/about` redirect from `"trailingSlash": false`, and the `max-age=86400` headers on `/images/*` and `/fonts/*`, only exist on Vercel. Verify with `curl -I` on the live URL after deploy.
3. **Live sitemap/robots:** verified from `dist/`; confirm the live `/sitemap-index.xml` serves the same 72 URLs after deploy.
4. **Cold-cache response times:** all timings above are warm-cache dev-server numbers with the seed fallback (no `DATABASE_URL` in the sandbox). Production times against Neon will differ; re-measure on the live URL.
5. **Google Search Console:** no access from here — sitemap submission and index-coverage checks belong to the coordinator after deploy.

---

## 6. Pre-existing issues noticed (not Phase 8's to fix)

- **Middleware + prerendered pages:** every build logs `Astro.request.headers was used when rendering the route …` warnings for the prerendered static pages (the middleware reads request headers, which do not exist at prerender time). Harmless warnings, pre-existing, owned by the middleware (Phase 5) — flagged, not fixed.
- **`/search` is the slowest page** (128 ms, §1) because search is an in-memory scan of the full dataset with no SQL path. If search latency ever matters, it needs a DB-backed search (Phase 4/5 territory), not an SEO fix.

## 7. Parallel-worker note (30 Nov ~14:18–14:22 PKT)

While Phase 8 was running, the Phase 7 worker's new files landed in the working tree with their frontmatter opening `---` fence missing (`src/components/CookieBanner.astro` and `src/pages/cookie-policy.astro` both started with `//` comments and only had the *closing* `---`). That broke **every** page in the dev server (500, `Expected } but found :` at `CookieBanner.astro:10:18`) and would have broken the build. The files had not been touched for several minutes, so I added the single missing `---` line to each — no content changed, no other edit to those files. If the Phase 7 worker re-saves them, the fix is one line to re-check. The `/cookie-policy` page itself (title, description, content) is Phase 7's work and was only verified for 200 + title, not reviewed in depth.

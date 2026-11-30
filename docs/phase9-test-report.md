# ReviewGuru Pakistan — Phase 9 Test Report (automated testing)

**Date:** 30 Nov 2026 · **Worker A (Phase 9)** · **HEAD at test time:** `e3f38dd` + the
two Phase 9 fixes below (auth.ts session-query fix, Header + write-review fixes).
**Live site:** https://reviewguru-pakistan.vercel.app/ · **Local dev server:**
http://localhost:4321 (pre-existing process, DATABASE_URL unset — seed fallback).
**DB-backed dev server (§9):** http://localhost:4322 (project copy,
DATABASE_URL = scratch Postgres 16.2 on 127.0.0.1:5433).

**Rule obeyed throughout:** no writes to the live Neon DB, ever. The only live
checks were read-only GETs (homepage, `/api/health`, `/admin` redirect, response
headers). All write-path tests ran against an in-memory pg-mem stand-in or
against the local dev server, where every write correctly answers 401/403/503.

## 1. Exact results from my own runs (never copied from commit messages)

| Suite | Command | Result |
|---|---|---|
| Unit (pure functions) | `npm test` (`node scripts/test-auth.mjs`) | **69/69 passed** |
| SQL lint | `npm run check-sql` | **PASS** — no SQL string-interpolation in `src/` |
| Image uniqueness | `node scripts/test-images.mjs` | **7/7 passed** |
| Daily check | `node scripts/daily-check.mjs` | **48/0 ALL GREEN** (includes its own build) |
| Build | `npm run build` | **0 errors** (after the Phase 9 fixes; re-run at the end) |
| API + public pages (NEW) | `node scripts/test-api-local.mjs` | **52/52 passed** |
| DB journey (NEW) | `node scripts/test-journey-db.mjs` | **97/97 passed** (1 noted gap, see §4) |
| Playwright E2E + responsive + a11y (NEW) | `node scripts/test-e2e-playwright.mjs` | **49/49 passed** |
| DB journey — real Postgres (NEW, §9) | `RGP_TEST_DATABASE_URL=… node scripts/test-journey-db.mjs` | **99/99 passed** (same 97 as pg-mem + the 2 real-only checks: `ANY($2::int[])` and the `updated_at` trigger) |
| Playwright DB E2E — full HTTP happy path (NEW, §9) | `RGP_BASE_URL=http://localhost:4322 RGP_TEST_DATABASE_URL=… node scripts/test-e2e-db.mjs` | **33/33 passed** |
| **Total** | | **357 distinct checks passed, 0 failed** (69 + 7 + 48 + 52 + 97 + 49 + 33 + 2 real-only; the 99-check real-mode run overlaps the 97-check pg-mem run in 97 checks, plus check-sql + build) |

New scripts are wired in `package.json`: `test:journey`, `test:api`, `test:e2e`,
`test:journey:real`, `test:e2e:db`, and `test:all` (the four no-server suites
in one command). `npm test` is unchanged (`test-auth.mjs`) because
`test:api`/`test:e2e` need a running dev server. New devDependencies:
`playwright-core` 1.65.1, `pg-mem` 3.0.14.

## 2. Customer-journey coverage — what is really tested vs not

| Step | Covered by | How |
|---|---|---|
| (1) Homepage loads | test-api-local (5 checks) + E2E (3) | 200, real count 23090, `x-request-id`, no scaffold/placeholder strings |
| (2) Search finds a business | test-api-local (5) + E2E (2) | `/search?q=monal` → Monal link; SQLi payload `?q=' OR '1'='1` → 200, no error |
| (3) Business profile loads | test-api-local (4) + E2E (3) | 200, name + reviews + Visit website; unknown slug → 404 |
| (4) Register account | journey-db (14) + api-local (8) + E2E (3) + **e2e-db (2)** | createUser happy path, duplicate 409 (incl. case-insensitive), invalid email 400, weak password 400, bad role/name 400, hash never returned, email lowercased; HTTP: validation 400, no-CSRF 403, no-DB honest 503; **real HTTP: register in the browser → success box → one-time link verifies the email (§9)** |
| (5) Verify email | journey-db (6) + **e2e-db (4)** | single-use token, replay fails, garbage fails, expired fails, unverified stays unverified; **real HTTP: the link from the register success box verifies in the browser, 4 users** |
| (6) Submit review | journey-db (5) + api-local (2) + E2E (3) + **e2e-db (4)** | pending-by-default, invisible publicly until approved, duplicate pre-check (409 decision), XSS body stored verbatim as plain text; HTTP signed-out → 401; write-review page: no JS errors, sign-in box when signed out; **real HTTP: 4th star click → label "4 stars", submit → success box, /account shows pending, duplicate submit → 409 in the browser (§9)** |
| (7) Edit review | journey-db (5) | owner edit → back to pending, leaves public list; **IDOR: other user updates 0 rows (403 decision)**; hidden review → 409 guard |
| (8) Report suspicious content | journey-db (3) + api-local (1) + **e2e-db (2)** | open report + `report_count` 1; duplicate open report pre-check (409); signed-out → 401; **real HTTP: Bob reports via the biz-page form (spam) → confirmation (§9)** |
| (9) Owner claims a listing | journey-db (5) + api-local (1) + **e2e-db (3)** | pending claim, duplicate pre-check (409), approve → `hasApprovedClaim` true + visible on /account; signed-out → 401; **real HTTP: claim form → done box → admin approves in the UI → "Verified owner" badge on the biz page (§9)** |
| (10) Moderator reviews a report / review | journey-db (8) + api-local (3) + **e2e-db (6)** | approve → public + verified; reject with reason readable back from audit log; resolve report → dismissed, re-resolve caught (409); signed-out admin routes → 401; **real HTTP: moderator clicks Approve in /admin/reviews (confirm dialog accepted) → review public + Verified badge; report resolved in /admin/reports → 0 open reports (§9)** |
| (11) Admin checks audit trail | journey-db (12) + **e2e-db (4)** | `getAdminStats` counts, `getRecentAuditLog` newest-first + prefix filter + actor emails, `requireRole` 403, hide/unhide business; **real HTTP: /api/admin/stats returns 4 users / 0 open reports / 0 pending claims / 2 approved reviews; /admin/audit-log shows `moderation.review_approved` (§9)** |
| Unauthorised access | journey-db + api-local | 401 signed-out on all write routes + `/api/auth/me` + `/api/admin/stats`; 403 wrong role; `/admin` → 302 to login (local + live) |
| Expired sessions / tokens | journey-db (5) | expired session → null; expired verify/reset tokens → null; reset destroys all sessions |
| Invalid requests | api-local (5) + journey-db | malformed JSON → 400; bad slug → 400; bad rating/body (unit tests); missing password → 400 |
| Duplicate submissions | journey-db (4) | duplicate email, duplicate review, duplicate report, duplicate claim |
| Helpful votes | journey-db (7) | +1/−1/remove recompute `helpful_count`; ON CONFLICT upsert keeps 1 row; own-review vote forbidden by guard |
| Rate limits | unit tests only (see §4) | `InMemoryRateLimiter` 69/69 suite covers allow/block/isolate/reset; live 429 NOT hammered (shared dev server) |
| Soft-delete | journey-db (2) | status `hidden`, row survives, hidden review uneditable |

### How the DB-backed journey tests run (no live DB)
`scripts/test-db-pgmem.mjs` is an in-memory Postgres (pg-mem) that applies
migrations 001–006 verbatim except two documented shims: (a) `gen_random_uuid()`,
`char_length()`, `length()` are registered as JS functions (pg-mem ships almost
no native functions) — `gen_random_uuid` MUST be `impure: true` or pg-mem
memoises it and every INSERT collides on the PK (found by the journey test);
(b) the plpgsql `set_updated_at()` function + triggers are stripped (pg-mem has
no plpgsql), so `updated_at` is not auto-maintained in tests. `scripts/test-db-hooks.mjs`
redirects the `./db` import of `src/lib/auth.ts`, `reviews.ts`, `moderation.ts`
to the stand-in. Fixture data: Monal + Butt Karahi businesses, 1 approved
google-maps review.

### Route-SQL replay — read this before quoting coverage
The write paths live in Astro API routes, which need the Astro runtime and a
TCP Postgres, so they cannot run under pg-mem. For those steps the journey
test executes the route's **exact SQL, copied verbatim** from the route file,
plus the same lib calls the route makes, and asserts the same decisions the
route makes from the query results (409 duplicate, 403 IDOR, …). The full HTTP
happy path through the real routes is now ALSO covered — see §9 (real
Postgres + DB-backed dev server + `test-e2e-db.mjs`, 33/33).

## 9. Real PostgreSQL — G1/G2/G3/G4 CLOSED (post-restart addendum)

After the task's service restart (which wiped `/tmp`, killed the `apt-get
update` that had been crawling 30+ min, and stopped the dev server), a real
PostgreSQL 16.2 was stood up without apt: `pip install pgserver` in a venv
(`python3 -m venv /tmp/pgvenv`), then a second cluster created with the
bundled binaries and started on TCP `127.0.0.1:5433` as the unprivileged
`pgserver` user. Three setup gotchas, recorded so the next run doesn't
re-discover them: (1) pgserver's own instance is Unix-socket-only, and the
app's `db.ts` forces SSL for any URL without `localhost`/`127.0.0.1`, so a
socket URI fails with "server does not support SSL" — the TCP instance is
required; (2) `initdb` refuses to run as root and `runuser` strips
`LD_LIBRARY_PATH` in secure-exec mode, so the hashed libs
(`libpq-084d956f.so.5.16` etc.) were copied to `/usr/local/lib` + `ldconfig`;
(3) the pgserver tree ships mode-770 files, so the `pgserver` user couldn't
read them until `chmod -R a+rX` on the package dir. The scratch DB
`rgp_test` has migrations 001–006 applied (15 tables) + the same 2 fixture
businesses + 1 seed review as the pg-mem stand-in. A DB-backed dev server
runs from a project copy on port 4322 (`/tmp/rgp-copy`, symlinked
`node_modules`, `DATABASE_URL=postgresql://postgres@127.0.0.1:5433/rgp_test`)
because Astro allows only one dev server per project directory and `:4321`
is the shared no-DB server. **Nothing in §9 touches live Neon.**

- **`test-journey-db.mjs` in real mode: 99/99 passed.** Same 97 checks as
  pg-mem, plus the two checks pg-mem cannot run: `getUserVotesForReviews`
  with `ANY($2::int[])` returns the vote map, and the `updated_at` trigger
  fires on UPDATE (read value, sleep 1.1s, `recordFailedLogin`, re-read —
  strictly greater). Real mode is selected by
  `RGP_TEST_DATABASE_URL` and refuses any URL that is not localhost /
  127.0.0.1 / a Unix socket; it wipes the previous run's test rows first so
  runs are repeatable. `npm run test:journey:real`.
- **`test-e2e-db.mjs`: 33/33 passed** — the full HTTP happy path in a real
  browser against the DB-backed dev server: Alice registers → verifies via
  the one-time link → submits a review (real star picker) → pending on
  /account, invisible publicly → duplicate submit → 409 in the browser →
  moderator (promoted via SQL — the documented first-admin path) approves
  in `/admin/reviews` → review public + Verified badge → Bob votes Helpful
  (count 0→1) and reports it (spam) → moderator resolves the report in
  `/admin/reports` → 0 open reports → Alice claims Butt Karahi → admin
  approves in `/admin/claims` → "Verified owner" badge → admin stats
  (4 users, 0 open reports, 0 pending claims, 2 approved reviews) and the
  audit log shows `moderation.review_approved`. Zero uncaught JS errors
  across all visited pages. `npm run test:e2e:db`.

Two test-harness lessons from this run (both fixed in the scripts, both
worth knowing before trusting any Playwright result):
1. **`page.waitForFunction` with an async function is a false pass.**
   Playwright treats the returned Promise object as truthy and resolves on
   the first poll — my approval check passed while the review was still
   pending (proved: the same poll resolved against a pending review, while
   a direct `evaluate` of the identical fetch returned `some: false`).
   `test-e2e-db.mjs` now polls in Node (`waitFor()` helper) and asserts on
   the real API/HTML response.
2. **Admin approve/resolve/decide buttons `confirm()` first, and
   Playwright auto-dismisses dialogs by default** — the approve click was a
   silent no-op (no POST, no audit row) until the script registered
   `page.on('dialog', d => d.accept())`. Same for the report-resolve and
   claim-decide confirms. The admin handlers also `window.location.reload()`
   on success, so any `page.evaluate` after a click must wait for the
   `load` event first (else "execution context was destroyed").
3. Minor: `GET /api/admin/stats` returns `{ ok: true, stats: {...} }` —
   the counts live under `stats`, not at the top level (the first E2E run
   read `body.usersTotal` and got `undefined`).

## 3. Bugs found by Phase 9 (all fixed, all re-verified green)

### BUG-1 — CRITICAL-ish: every authenticated request failed (ambiguous `id`)
**File:** `src/lib/auth.ts`, `getSessionUser()` — **fixed.**
The session lookup selected the unqualified `USER_COLUMNS` (`id, email, …`)
from `sessions s JOIN users u` — both tables have `id` AND `created_at`, so
real Postgres raises 42702 "column reference id is ambiguous". That means
`getCurrentUser()` threw on **every** signed-in request: login would set the
cookie, then `/api/auth/me`, `/account`, review submit, and every admin page
would fail (500). pg-mem raised the identical error, which is how the journey
test caught it. No live login had ever been tested, so it was unnoticed.
**Fix:** qualify the user columns (`u.id, u.email, …`). Verified: all other
JOINs in `src/lib` and `src/pages/api` + admin pages were grepped — every one
already qualifies its columns; this was the only ambiguous query.
**Live impact note:** this bug is live in production until the fix deploys.
It could not be verified against live (logging in would write a user to the
live DB, which is forbidden); it is proven from the SQL text + Postgres
semantics + the identical pg-mem failure.

### BUG-2 — write-review page JavaScript was entirely dead (raw TS in the browser)
**File:** `src/pages/write-review/[slug].astro` — **fixed.**
The page's `<script define:vars>` block contained two TypeScript casts
`(window as unknown as { rgToast?: … }).rgToast?.(…)`. Astro injects
`define:vars` scripts into the page **verbatim** (no esbuild/TS stripping),
so the browser received raw `as unknown as` and threw
`SyntaxError: Unexpected identifier 'as'` — killing the WHOLE script: star
picker, draft save/restore, char counter, and the submit handler never
attached. Served-HTML check confirmed `as unknown as` present twice on the
page (0 times on the biz page, whose scripts are bundled + stripped).
**Fix:** a plain-JS `toast()` helper (`window['rgToast']` + typeof check) and
both call sites use it, with a comment warning that only plain JS may go in
`define:vars` blocks. Verified: E2E reports zero page errors on the page.
**Scope check:** `as unknown as` was grepped across `src/` — the only other
uses are in `ReviewCard.astro` and `Toast.astro`, which are plain `<script>`
blocks (bundled, TS-stripped — verified 0 occurrences in served biz HTML).

### BUG-3 — horizontal overflow at 360/390px (header too wide)
**File:** `src/components/Header.astro` — **fixed.**
At 360px and 390px viewports `documentElement.scrollWidth` was 424: the
header's right cluster (Sign up + Write a review + hamburger, `shrink-0`)
measured 245px and the row totalled ~415px. At 430px it fit.
**Fix:** the Sign up button is now `hidden … sm:inline-flex`, exactly like
Sign in already was (it stays reachable in the hamburger panel, which lists
Sign in + Sign up). Verified in a real browser: no overflow at 360/390/430px
on homepage and biz page.

## 4. Gaps — things NOT covered, stated plainly

- **G1 — CLOSED (§9).** The HTTP happy path through the real write routes
  now runs end-to-end: `test-e2e-db.mjs` 33/33 against real Postgres 16.2
  + a DB-backed dev server.
- **G2 — CLOSED (§9).** Write-review star/submit interaction in the
  browser: 4th star click sets "4 stars", submit → success box, duplicate
  → 409 — all in `test-e2e-db.mjs`.
- **G3 — CLOSED (§9).** `getUserVotesForReviews` (`ANY($2::int[])`) runs
  in real mode (99/99).
- **G4 — CLOSED (§9).** `updated_at` triggers run in real mode (99/99).
- **G5 — live 429 rate limiting.** Unit-tested (limiter logic) but never
  hammered live — the dev server is shared with other workers, so
  exhausting its per-instance limiter would have broken their checks.
- **G6 — `npm audit` still blocked in the sandbox** (403
  `policy_denied`, same as Phase 2). Transitive dependencies remain
  unaudited; run it from a machine with registry access.
- **G7 — cookie flags on the live session cookie** (`HttpOnly`, `Secure`,
  `SameSite=Lax`) are code-verified only — no login could be performed
  without writing to the live DB.

## 5. Playwright E2E — what actually ran

Real Chromium 1255 (`playwright-core` 1.65.1, cached binary
`~/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome`, `--no-sandbox`)
against the local dev server. **49/49 passed**, including: homepage → search
"monal" → biz page navigation; register invalid email → visible 400 error;
register valid data → honest 503 "being set up" (never a fake success);
write-review page zero JS errors; a11y audits on homepage/biz/register
(lang=en, header/nav/main/footer, exactly one h1, every image has alt,
every control labelled, every button named; h1 contrast 18.88:1);
responsive 360/390/430px (no horizontal overflow, hamburger opens the nav,
mobile targets ≥40px). Screenshots (evidence, not committed):
`/tmp/rgp-e2e/home-{360,390,430}.png`, `biz-{360,390,430}.png`.

## 6. Security regression mapping (Phase 2 findings, SEC-01–SEC-21)

Verified against HEAD + the Phase 9 fixes by code inspection and the tests
above. "Test" names the suite that covers it.

| ID | Sev | Status | Evidence / test |
|---|---|---|---|
| SEC-01 Broken access control | HIGH | **FIXED** (partial: see below) | RBAC (`requireRole`), `adminApiGuard`, middleware. Tests: journey-db (403/401) + test-api-local (401s). **Open part:** no least-privilege DB roles / RLS — single `DATABASE_URL` still has full read/write (see SEC-18). |
| SEC-02 Unverified DB TLS | HIGH | **FIXED** | `rejectUnauthorized:true` + ISRG Root X1 CA + `stripSslMode`. Test: journey-db `stripSslMode` checks. Live `/api/health` ok implies the TLS path works in prod. |
| SEC-03 Silent seed fallback | HIGH | **FIXED** | Structured logging + `/api/health` reports `degraded`/`fallback`. Test: test-api-local asserts `degraded` + `fallback`; daily-check asserts the live count. |
| SEC-04 DoS / no rate limit | HIGH | **FIXED** | Middleware 100/min/IP on `/api/*` (429 + `Retry-After`), pool/query timeouts, paginated SQL, `Cache-Control`. Test: unit limiter tests. Live 429 untested (G5). |
| SEC-05 SQL injection | MEDIUM | **FIXED / no surface** | `check-sql` PASS (no interpolation); all journey queries parameterised. Test: `?q=' OR '1'='1` → 200, no error. |
| SEC-06 Stored XSS via reviews | MEDIUM | **FIXED by design** | Reviews stored as plain text, rendered through Astro escaping; no sanitiser needed (no HTML rendering). Tests: XSS body stored verbatim (journey-db); `?q=` escaping incl. quote-breakout (test-api-local, verified `&quot;` in every attribute). Pager `innerHTML` still interpolates **integers only** (biz page lines 659–668) — safe, fragile by construction. |
| SEC-07 Unvalidated URL scheme | MEDIUM | **OPEN (latent)** | `href={business.website}` with NO scheme check at write or render time (`src/pages/biz/[slug].astro:296-298, 500`). Not exploitable today: all 628 seed websites are http(s), and no owner can edit a URL yet. **Fix when owners can edit:** allowlist `https://` at write time + render only if `^https?://`, plus a DB CHECK. |
| SEC-08 Auth failures | MEDIUM | **FIXED** | Real auth now exists: scrypt, sessions, lockout (5/15 min), CSRF, reset tokens, Google OAuth code (Cloud Console client still open — needs Kalu's action). Tests: journey-db. |
| SEC-09 No logging/monitoring | HIGH | **FIXED** | Structured JSON logger (request id, route, status), `audit_logs`, per-request log lines. Tests: journey-db audit-log + stats checks. |
| SEC-10 Vulnerable components | MEDIUM | **UNVERIFIED (process)** | `npm audit` still 403-blocked in the sandbox (G6). Direct versions unchanged since Phase 2 (Astro 7.4.13, sharp 0.35.6, pg 8.23.1 — past the known CVEs named in Phase 2). No audit gate exists. |
| SEC-11 Headers / CSP | MEDIUM | **FIXED** | CSP now has `object-src 'none'`, `upgrade-insecure-requests`, `img-src 'self' data:` (broad `https:` removed); HSTS is sent by the Vercel edge (verified live: `max-age=63072000; includeSubDomains; preload`). Test: test-api-local asserts the `vercel.json` declarations; live headers re-verified with curl 30 Nov. `generator` meta removed (SEC-16). |
| SEC-12 Third-party scripts | LOW | **FIXED** | Poppins self-hosted (`public/fonts/`), 0 Google Fonts refs in `src/` (only a comment in `global.css` mentions the old domains). |
| SEC-13 Seed/DB drift | MEDIUM | **OPEN (partial)** | Sitemap is still built from `seed.json` (`astro.config.mjs` `customPages`), not the DB. Mitigation in place: daily-check asserts the live business count (23090). No seed checksum / schema validation on load. |
| SEC-14 Password design | LOW | **SUPERSEDED by design** | Phase 2 recommended Google-only; the project instead added scrypt passwords with lockout, single-use reset tokens (1h), session revocation on reset, and no password in logs/responses. Controls are in place and tested (journey-db). |
| SEC-15 IDOR | MEDIUM | **FIXED** | Owner-only `WHERE id AND user_id` updates; tests: journey-db IDOR (0 rows → 403 decision) + edit/delete guards. |
| SEC-16 Info disclosure | LOW | **FIXED** | `generator` meta removed (grep-verified). XML escaping in RSS unchanged and correct. |
| SEC-17 SSRF | INFO | **No surface** | No server fetch of user URLs; nothing to test. |
| SEC-18 Credential scope | MEDIUM | **OPEN** | Single full-privilege `DATABASE_URL` for runtime + scripts; no least-privilege roles, no RLS, Preview/Production env separation unverified. Same as Phase 2. |
| SEC-19 No audit trail | MEDIUM | **FIXED** | `audit_logs` table + every admin/moderation mutation audit-logged. Tests: journey-db audit trail + stats. |
| SEC-20 No moderation | MEDIUM | **FIXED** | Pending-by-default reviews, server-side validation (rating 1–5, body 40–5000), report flow + queue, `status` flags on reviews/businesses. Tests: journey-db + test-api-local. |
| SEC-21 Cookies/localStorage | LOW | **FIXED** | Session cookie `HttpOnly`, `SameSite=Lax`, `Secure` in prod; CSRF cookie not httpOnly by design (page JS reads it); consent banner + cookie policy. Cookie flags code-verified only (G7). |

**Count:** 16 fixed (incl. SEC-14 superseded), 1 no-surface, 3 open (SEC-07, SEC-13, SEC-18), 1 unverified (SEC-10). No CRITICAL findings. The three open items are all latent/design (none is exploitable with today's data and flows) except SEC-18, which is a standing credential-scope risk.

## 7. Responsive + accessibility — what was checked

- **Real browser viewports 360/390/430px** (Playwright): no horizontal
  overflow on homepage or biz page after BUG-3 fix; hamburger visible and
  opens the mobile nav; mobile nav targets ≥40px (44px design target).
  Code inspection agrees: mobile-first Tailwind (`sm:`/`md:`/`lg:`), viewport
  meta `width=device-width, initial-scale=1`, mobile menu below `lg`, mobile
  search row below `md`, `break-words`/overflow-x clip safety net.
- **Accessibility (real DOM audits):** `lang="en"`; header/nav/main/footer
  landmarks; exactly one `h1` per page; every `<img>` has `alt` (5 homepage,
  4 biz, 0 register); every form control labelled; every button named;
  h1-vs-background contrast 18.88:1 (≥4.5:1). **Not checked:** keyboard-only
  navigation, screen-reader pass, focus-visible states, reduced-motion
  behaviour in the browser (code has a reduced-motion rule, unexecuted).
- **Not pixel-verified:** the screenshots in `/tmp/rgp-e2e/` were captured
  but not visually inspected frame-by-frame in this task (the overflow
  numbers + DOM checks are the evidence). A human glance at `home-390.png`
  is still worthwhile before calling mobile "done".

## 8. Files added / changed (Phase 9)

- `scripts/test-api-local.mjs` (NEW) — 52 checks, local dev server.
- `scripts/test-journey-db.mjs` (NEW) — 97 checks, pg-mem journey.
- `scripts/test-db-pgmem.mjs` (NEW) — pg-mem stand-in + migrations + fixtures.
- `scripts/test-db-hooks.mjs` (NEW) — resolve hook redirecting `./db` to pg-mem.
- `scripts/test-e2e-playwright.mjs` (NEW) — 49 checks, real Chromium.
- `scripts/test-e2e-db.mjs` (NEW) — 33 checks, real Chromium against a
  DB-backed dev server (real Postgres); `test-journey-db.mjs` also gained
  a real-Postgres mode (99/99) selected by `RGP_TEST_DATABASE_URL`.
- `docs/phase9-test-report.md` (NEW) — this file.
- `package.json` — new scripts (`test:all`, `test:journey`,
  `test:journey:real`, `test:api`, `test:e2e`, `test:e2e:db`); new devDeps
  `playwright-core`, `pg-mem`.
- `src/lib/auth.ts` — BUG-1 fix (qualified session-query columns).
- `src/components/Header.astro` — BUG-3 fix (Sign up hidden below `sm`).
- `src/pages/write-review/[slug].astro` — BUG-2 fix (plain-JS toast helper).

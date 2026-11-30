# Removal of login / register / admin — 30 Nov 2026

**Order:** Kalu, 30 Nov 2026 ~20:26 PKT — the site must be same-to-same
with ReviewGuru.lk, no matter what any other order said. The Master
Execution Order's login/admin/user-account features were a mistake.
**Rule (absolute, overrides everything):** if a feature is not in the
original, it does NOT belong on the site. Do NOT re-add these features.

## What was removed (all of it)

**Pages (deleted):** `/account`, `/login`, `/logout`, `/register`,
`/forgot-password`, `/reset-password`, `/verify-email`, and all of
`/admin/*` (index, login, users, businesses, reviews, reports, claims,
appeals, audit-log, settings). `src/components/AdminNav.astro` deleted.

**API routes (deleted — they 404 now):** all of `/api/admin/*`
(8 routes) and `/api/auth/*` except the Google pair — deleted:
change-password, delete-account-request, forgot-password, login,
logout, me, register, reset-password, verify-email.
Also deleted: `POST /api/reviews/[id]/appeal` (needed an account to
appeal your own review — no anonymous form exists for it) and
`PUT/DELETE /api/reviews/[id]` (owner/moderator-only edit/delete —
not in the original; no UI used them after the account page went).

**Code (deleted):** `src/lib/auth.ts` (sessions, passwords, users,
roles, email verification, password reset, audit log) and
`src/lib/admin-guard.ts`. The pure crypto helpers that had lived in
auth.ts (tokens, SHA-256, CSRF) moved to `src/lib/security.ts`.

**Site chrome:** the header no longer reads any auth state — no
sign-in / sign-up links, no account menu, no avatar. Footer, biz
page, about/privacy/terms/cookie-policy and the cookie banner were
rewritten to the no-accounts wording (no `/login`, `/register`,
`/admin` or `/account` links anywhere).

## What replaced it (the original's patterns)

| Feature | How it works now |
|---|---|
| Write a review | Form renders for every visitor. On submit, Google sign-in happens **at post time only** (`GET /api/auth/google?next=/write-review/{slug}` → callback sets a signed `rgp_reviewer` cookie → back to the form, draft intact → submit). No user row, no session. Reviews start `pending` (moderation). One review per Google identity per business (migration 007 `reviewer_key`). |
| Helpful voting | Anonymous, one vote per browser: `rgp_voter` id + `rgp_votes` cookie guard, `helpful_count` adjusted on the reviews row. No login. |
| Reporting a review | Anonymous form (reason + details). Stored as a `review_reports` row keyed by the browser id (migration 007 `reporter_key`); before 007 is applied it is counted + logged instead. |
| Claiming a business | Simple form: name + business email + phone (optional) + how you will prove ownership. Stored in `business_claims` with contact details (migration 007). One pending claim per email per business. Approved claim → Verified owner badge (unchanged). |
| Hidden businesses | `business_status` read path kept (`src/lib/moderation.ts` now only has `isBusinessHidden` / `getHiddenBusinessSlugs`). Hiding is a moderation record applied via the data pipeline / DB, not a web UI. |

## Migration 007 — must be applied in Neon (one paste)

`db/migrations/007-anonymous.sql` is additive and idempotent (same
manual pattern as 004/005/006 — paste it in the Neon SQL Editor).
It adds: `reviews.reviewer_key` + `reviewer_email_verified`,
`review_votes.voter_key`, `review_reports.reporter_key`, and
`business_claims.claimant_name/email/phone`, and makes the three
`user_id`/`reporter_user_id` columns nullable. **No table was
dropped, no user/admin/test account was created.**

Until 007 is applied the app still works, with honest fallbacks:
review posting falls back to a name-based duplicate check; reports
fall back to counted + logged; claims answer an honest 503
("Claiming is being set up"). Helpful voting needs no migration.

## What was kept untouched

Visual fixes from the v2 rebuild (dark nav, two-word logo, hero,
5 distinct photos, cream best-of panel, dense newly-added list,
light footer, branded 404, Monal rooftop photo + website button,
distinct business photos, image uniqueness system), search,
categories, best-of, doctors/lawyers/tutors, browse, all static
pages, `/api/health`, sitemap, `reviews.xml`.

## Superseded docs (historical record — do not follow)

`docs/admin.md`, `docs/auth-foundation.md`, `docs/moderation-queue.md`,
`docs/privacy-policy.md` and the `rgp_session` rows of
`docs/cookie-audit.md` describe the removed account/admin system.
The live privacy/cookie pages (`src/pages/privacy.astro`,
`src/pages/cookie-policy.astro`) are the current wording.
`docs/google-oauth-setup.md` was updated for the reviewer-cookie flow.

## Verification (30 Nov 2026, this removal)

- `npm run build` — 0 errors.
- `npm test` (rewritten no-accounts unit tests) — 78/78.
- `npm run test:journey` (anonymous journey, pg-mem, migrations 001–007) — 36/36.
- `node scripts/test-images.mjs` — 7/7. `node scripts/check-sql.mjs` — OK.
- Dev server (no DB): `/login`, `/register`, `/account`, `/admin`,
  `/admin/login`, `/forgot-password`, `/reset-password`,
  `/verify-email`, `/logout` all 404; `/api/auth/register` and
  `/api/admin/stats` 404; homepage / biz / `/best` / `/categories` /
  `/search` 200; header has no sign-in link; write-review shows
  "Continue with Google to post"; claim form has name + email fields.
- `node scripts/test-api-local.mjs` — 66/66 pass.
- `node scripts/test-e2e-playwright.mjs` — 57/57 pass (real Chromium,
  incl. removed pages 404 in-browser, claim validation, write-review
  stars + draft).
- DB-backed E2E (`scripts/test-e2e-db.mjs`) needs a local scratch
  Postgres with migrations 001–007 — not run in the sandbox (no
  local Postgres); run it before relying on the happy path live.

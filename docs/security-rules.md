# ReviewGuru Pakistan — Security Rules (Phase 5)

Standing rules from the Phase 2 assessment
(`docs/phase2-security-assessment.md`, SEC-01–SEC-21). This file is the
enforceable subset Phase 5 implemented. Break one of these and the
fix is to revert, not to argue the rule.

## SEC-05 — Parameterised SQL only (enforced by `npm run check-sql`)

- EVERY SQL statement uses `$n` placeholders + a `params` array.
  Never interpolate a value into SQL text — not a filter, not a
  search term, not a LIMIT/OFFSET, not an ORDER BY column.
- LIMIT / OFFSET: validate as integers (`clampLimit` / `clampOffset`
  in `src/lib/content.ts`) and pass as `$n` parameters.
- ORDER BY: fixed strings only. If a future feature needs a
  user-chosen sort, allowlist the column name in code first, then
  interpolate ONLY the allowlisted constant — and extend
  `scripts/check-sql.mjs` to know about that allowlist. Never
  interpolate raw input.
- LIKE / ILIKE: escape `\`, `%`, `_` in user input first
  (`escapeLike` in `src/lib/content.ts`) and bind the whole pattern
  as one parameter.
- ONE exception, allowlisted in the script: `${USER_COLUMNS}` in
  `src/lib/auth.ts` — a fixed column list defined as a constant in
  that same file, never user input, never a function argument.
- `npm run check-sql` fails on: `${...}` in a `query()` template
  literal (except the allowlist), `+` concatenation in a query
  call, any `.query(` outside `src/lib/db.ts`, and `${...}` next to
  ORDER BY / LIMIT / OFFSET.
- Test idea for Phase 9: pass `' OR '1'='1` through the search path
  and assert it returns no rows / no error leak.

## SEC-02 — Verified DB TLS (db.ts)

- `ssl: { rejectUnauthorized: true, ca: <ISRG Root X1> }`. NEVER
  `rejectUnauthorized: false` again — that was a live MITM hole.
- The CA is the public ISRG Root X1 (Let's Encrypt), which Neon
  documents at https://neon.com/docs/connect/connect-securely.
  Same PEM committed at `certs/isrg-root-x1.pem`; fingerprint
  `96:BC:EC:06:26:49:76:F3:74:60:77:9A:CF:28:C5:A7:CF:E8:A3:C0:AA:E1:1A:8F:FC:EE:05:C0:BD:DF:08:C6`
  (verify: `openssl x509 -in certs/isrg-root-x1.pem -noout -fingerprint -sha256`).
  A public CA cert is not a secret.
- The PEM is embedded in `db.ts` (not read from disk) because the
  Vercel serverless bundle cannot be relied on to ship files outside
  `src/`.
- `sslmode` is STRIPPED from `DATABASE_URL` before it reaches `pg`:
  node-postgres parses `sslmode` out of the URL and then silently
  ignores the `ssl` object — without the strip, the verified-TLS
  config would never apply. Neon's console strings ship
  `?sslmode=require&channel_binding=require`; only `sslmode` is
  removed.
- **Coordinator verification (REQUIRED before production):** the
  sandbox cannot reach Neon over TCP (port 5432 blocked), so the
  TLS handshake was NOT verified live here. Deploy to Preview,
  hit `/api/health`, and confirm `db: "ok"`. If Preview reports
  `db: "fallback"` with a certificate error in the logs, do NOT
  promote — the CA or the strip logic needs a fix first. The site
  stays up on seed data while degraded, so a bad TLS config fails
  safe, not loud — check the health endpoint, don't assume.

## SEC-03 / SEC-09 — Loud fallback + structured logging

- The seed fallback is DEGRADED MODE, never silent. Every DB
  failure logs `db_fallback: ...` (warn, with the real error) via
  `src/lib/logger.ts` and sets the `dbDegraded` flag
  (`isDbDegraded()` in `src/lib/content.ts`, shared with `site.ts`
  via `setDbDegraded()`).
- Logger: one JSON object per line on stdout (Vercel captures it).
  Fields: `ts, level, msg, requestId?, route?, status?,
  durationMs?, error?` (error reduced to name/message/code).
- NEVER log: passwords, session/token values, raw IPs,
  `DATABASE_URL`, or any credential. IPs only as SHA-256 hashes
  (`hashIp` in `auth.ts`).
- Never ship a bare `catch {}` on a DB path again — at minimum a
  `logWarn` line.
- Health signal: `GET /api/health` →
  `{ status: 'ok'|'degraded', db: 'ok'|'fallback', businesses,
  reviews, timestamp }`. No auth, no sensitive data, `no-store`.
  The daily-check script should assert `db: "ok"`.

## SEC-09 — Log retention + what the API routes log (Phase 7)

- **Stdout JSON lines are the production log; Vercel captures them.**
  Retention is Vercel's default for the plan — nobody controls it
  from the repo. The DURABLE record is the `audit_logs` table
  (DB-backed, 12-month retention — see `docs/privacy-policy.md`),
  not stdout. Never treat a Vercel log line as the only copy of an
  event that matters: security-relevant events are BOTH a structured
  log line AND an `audit_logs` row (via `safeAudit`).
- **Every API route logs a structured line for:** auth events
  (register, login success/failure, logout, Google sign-in
  start/success/failure, email verification, password change/reset
  request/completion, account-delete request), review changes
  (create/update/delete/vote/report), claim submissions, and API
  errors (4xx as `warn`, 5xx as `error`, always with route +
  status — see `handleApiError` in `src/lib/api-helpers.ts`, which
  logs centrally so no thrown error is silent). Each line carries
  the middleware `requestId` (via `getRequestId(locals)`) so one id
  greps the whole request. Ownership violations (edit/delete/vote
  on someone else's review) log a `warn` line.
- **NEVER log:** passwords, session/token values, raw emails on
  failed logins (log the SHA-256 `emailHash` — `hashToken(email)` —
  never the raw email), raw IPs (only `hashIp`), `DATABASE_URL`, or
  any credential. The old `console.error('[api/...] ...')` lines in
  API routes are replaced by structured `logWarn`/`logError` lines;
  do not reintroduce bare `console.error` in `src/pages/api/`.
- **Audit-log privacy fix (Phase 7):** `login.failed` /
  `login.locked_out` audit rows used to store the raw email in
  `details`; they now store `emailHash` only.
- **What is still NOT logged:** successful reads (GET /api/reviews,
  GET /api/auth/me) — the middleware request line already records
  method/path/status/duration for every request, so reads are
  covered there without doubling the volume.

## SEC-04 — Query optimisation + caching + timeouts

- Targeted queries in `src/lib/content.ts` (all parameterised):
  `getBusinessesByCategoryCityPaged`, `getBusinessesPaged`,
  `getNewlyAddedPaged`, `getReviewsByBusiness` (by
  `business_slug` index, LIMIT), `getBusinessBySlug` (single row
  by PK), `getStats` (COUNT(*) aggregates), `searchBusinesses`
  (parameterised ILIKE, LIMIT 200), `getBestOf` / `getTopRated`
  (reviewed-only JOIN: only businesses with ≥3 reviews in scope).
- Full-set callers (`getBusinesses`, browse A–Z, combo scans)
  share ONE 60-second in-memory cache per serverless instance
  (`DATASET_CACHE_TTL_MS` in `content.ts`) — the homepage does
  one DB load per minute per instance, not 4+ per request.
- Pool timeouts in `db.ts`: `connectionTimeoutMillis` 5000,
  `query_timeout` 10000, `idleTimeoutMillis` 30000.
- Cache-Control (set in `src/middleware.ts`, NOT in vercel.json,
  so `/api/*` is excluded): successful GET HTML pages get
  `public, s-maxage=60, stale-while-revalidate=300`. `/api/health`
  sets its own `no-store`.
- Middleware rate limit: `/api/*` except `/api/health`, 100/min
  per hashed IP, 429 + `Retry-After`. Per-instance guard only
  (Vercel functions don't share memory) — see the header note in
  `src/lib/rate-limit.ts`. Auth lockout is DB-backed in `auth.ts`
  and is the real control.

## SEC-11 — Headers (vercel.json)

- CSP now: `default-src 'self'; script-src 'self' 'unsafe-inline'
  https://va.vercel-scripts.com; style-src 'self' 'unsafe-inline';
  font-src 'self'; img-src 'self' data:; connect-src 'self'
  https://va.vercel-scripts.com; frame-ancestors 'none'; base-uri
  'self'; form-action 'self' mailto:; object-src 'none';
  upgrade-insecure-requests`.
- `img-src` tightened to `'self' data:` — verified: all images are
  local `/images/**`; no external image origin is used in `src/`
  (only outbound <a> links to openstreetmap.org / Google Maps,
  which are links, not loads, and need no CSP origin).
- `fonts.googleapis.com` / `fonts.gstatic.com` REMOVED from the CSP
  (fonts are self-hosted now, SEC-12).
- `script-src` / `style-src` KEEP `'unsafe-inline'` for now:
  Astro emits inline scripts/styles and the build was verified
  with it in place. TODO (Phase 8): move to nonces/hashes and drop
  `'unsafe-inline'` — do NOT drop it blindly; verify in a real
  browser that nothing breaks first. CSP-violation behaviour in a
  real browser was NOT tested in this phase (no headless browser
  in the sandbox) — the coordinator should confirm rendering in
  Preview.
- `Strict-Transport-Security` is DELIBERATELY NOT in vercel.json:
  the coordinator verified Vercel already sends HSTS
  (`max-age=63072000`) at the edge; adding it would double-send.
- `<meta name="generator">` removed from `BaseLayout` (SEC-16).

## SEC-12 — Self-hosted Poppins

- `public/fonts/poppins-{400,500,600,700,800}.woff2` (latin subset,
  Poppins v24, downloaded 30 Nov 2026 from fonts.gstatic.com;
  magic `wOF2` verified). `@font-face` rules in
  `src/styles/global.css`. No Google Fonts `<link>` / preconnects
  remain in `BaseLayout`. If a non-latin script is ever needed,
  download that subset too — do not re-add the Google Fonts link.

## SEC-10 / SEC-20 — Dependencies

- `@neondatabase/serverless` moved from `dependencies` to
  `devDependencies` (only used by `scripts/seed-db-http.mjs`).
  NOTE: `package-lock.json` was NOT regenerated (sandbox registry
  access is restricted) — the coordinator should run
  `npm install` outside the sandbox so the lockfile reflects the
  move; the build does not depend on it.
- `npm audit` could NOT be run in the sandbox (registry proxy
  returns 403, same as Phase 2). It MUST be run outside the
  sandbox and the counts recorded; add it as a recurring check.

## What Phase 5 did NOT do (explicitly out of scope)

- No auth routes/pages, no review/claim APIs, no admin panel
  (Phase 4 / Phase 6 owners).
- No migration applied to Neon (coordinator does that via the
  Neon SQL Editor); `db/migrations/004-auth.sql` untouched.
- No `security.txt`, no CSP `report-uri` (no collector exists yet)
  — both are Phase 8 follow-ups, not silently dropped.
- No least-privilege DB roles / Preview-vs-Production env split
  (SEC-01 / SEC-18) — needs Vercel/Neon dashboard work the
  sandbox cannot do; flagged for the coordinator.

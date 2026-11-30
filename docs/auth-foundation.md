# ReviewGuru Pakistan — Auth Foundation (Worker C)

**Status:** DB + library built, unit-tested. **Not yet live:** migration 004 has
NOT been applied to Neon (nobody can apply it from the sandbox), and there
are still NO API routes and NO UI pages — those come from the next worker,
built on top of this library.

**Files**

| File | What it is |
|---|---|
| `db/migrations/004-auth.sql` | Tables: `users`, `sessions`, `email_verification_tokens`, `password_reset_tokens`, `oauth_identities`, `audit_logs` + `updated_at` trigger |
| `src/lib/auth.ts` | Passwords, tokens, sessions, lockout, verification/reset, guards, audit, CSRF, `getCurrentUser` |
| `src/lib/validation.ts` | Pure input validators returning `{ ok, errors }` |
| `src/lib/rate-limit.ts` | In-memory per-instance rate limiter (+ shared presets) |
| `scripts/test-auth.mjs` (+ `scripts/test-ts-hooks.mjs`) | Unit tests for the pure functions — **69/69 pass** |
| `package.json` | Added `"test": "node scripts/test-auth.mjs"` |

---

## 1. Applying migration 004

Direct Postgres TCP (5432) is **blocked from the sandbox**, so no script
applies this migration. Apply it by hand:

1. Open the **Neon SQL Editor** for the ReviewGuru project.
2. Paste the whole of `db/migrations/004-auth.sql` and Run it.
3. Verify:
   ```sql
   SELECT table_name FROM information_schema.tables
   WHERE table_schema = 'public'
   AND table_name IN ('users','sessions','email_verification_tokens',
   'password_reset_tokens','oauth_identities','audit_logs');
   -- expect 6 rows
   ```
   (Or from a machine with psql: `psql "$DATABASE_URL" -f db/migrations/004-auth.sql`.)

The file is idempotent (`IF NOT EXISTS` / `OR REPLACE` /
`DROP TRIGGER IF EXISTS`) — re-running it is safe.

**Schema decisions worth knowing**

- Email is `TEXT`, always lowercased by the app, with a DB
  `CHECK (email = lower(email))` enforcing the invariant. CITEXT was
  deliberately not used (the extension was never enabled on this project).
- `password_hash` is nullable: Google-only accounts have `NULL`.
  A `NULL` hash can never verify.
- `role` is `customer | business_owner | moderator | admin`.
  **There is deliberately NO single-admin rule** — that was Rozgar's
  rule, not ReviewGuru's.
- Sessions / tokens store **only SHA-256 hashes**; the raw token is
  returned once to the caller and never stored or logged.
- `ip_hash` is a SHA-256 hash — raw IPs are never stored.
- `audit_logs.actor_user_id` is `NULL` for anonymous/system actions
  and `ON DELETE SET NULL`, so log rows survive user deletion.
- Expired sessions/tokens are **not** auto-deleted; a cleanup sweep
  (`DELETE ... WHERE expires_at < now()`) belongs to a future cron.

---

## 2. Hashing choice — scrypt, not bcrypt

`bcryptjs` was checked and is **not** a dependency (`package.json` +
`node_modules`, 30 Nov 2026). Rather than add a new dependency, this
library uses **Node's built-in `crypto.scrypt`** — zero install, no new
supply-chain surface, an OWASP-accepted KDF.

- Config: `N=16384, r=8, p=1`, 32-byte random salt, 64-byte key.
- Stored format: `` `scrypt$v1$16384$8$1$<salt-hex>$<hash-hex>` ``.
- Verification is constant-time (`timingSafeEqual`) and **never throws**
  on attacker-controlled input: malformed hashes and out-of-range
  parameters (e.g. a huge `N`, which would be a CPU/memory DoS) return
  `false`. See `verifyPasswordHash` in `src/lib/auth.ts`.

---

## 3. Session / cookie design

- Session token: `crypto.randomBytes(32)` → base64url (43 chars).
  Stored as SHA-256 hex in `sessions.token_hash`.
- Session lifetime: **7 days** (`SESSION_TTL_DAYS`).
- `getSessionByToken(rawToken)` hashes the token, looks up a
  non-expired session for an active user, refreshes `last_seen_at`,
  returns the user (`{ id, email, displayName, role, emailVerifiedAt }`)
  or `null`. `getSessionUser(tokenHash)` is the same lookup for an
  already-hashed token.
- `getCurrentUser(Astro.cookies)` reads the `rgp_session` cookie and
  returns the user or `null` — use it in pages and API routes.
- `destroySession(tokenHash)` logs out one device;
  `destroyAllSessionsForUser(userId)` logs out everywhere (called
  automatically by `resetPasswordWithToken`).

**Cookie flags the API-route worker MUST set** (on the `Set-Cookie`
for `rgp_session`):

| Flag | Value |
|---|---|
| `httpOnly` | `true` (page JS must never read the session token) |
| `Secure` | `true` in production (HTTPS only) |
| `SameSite` | `Lax` |
| `Path` | `/` |
| `Max-Age` | `604800` (7 days) |

**Never return `password_hash` in any response.** `createUser` and all
session/token functions return the `PublicUser` shape (no hash).
`getUserByEmail` / `getUserById` return the hash — they are for the
login flow only and their result must never be serialised.

---

## 4. Lockout policy

- **5 consecutive failed logins** (since the last successful login)
  → **15-minute lockout** (`MAX_FAILED_LOGIN_ATTEMPTS = 5`,
  `LOCKOUT_MINUTES = 15`, stored in `users.failed_login_attempts` +
  `locked_until` — mirrors the Rozgar pattern).
- `isLockedOut(email)` returns `true` while inside a lockout. When a
  lockout has expired, the stale counter is cleared lazily so one
  later typo does not instantly re-lock the account.
- `resetFailedLogins(email)` clears the counter — call it on every
  successful login.
- **Unknown emails:** there is no user row, so no DB counter exists
  for them. The login route must therefore behave **identically** for
  unknown emails, or an attacker can enumerate accounts:
  1. Always run a dummy password verification (same timing) —
     `verifyPassword` already does this for `NULL`-hash accounts;
     for an unknown email, call `verifyPasswordHash` against any
     well-formed hash or just run the same code path.
  2. Always return the same generic error: `Invalid email or password`
     (never "email not found" / "wrong password").
  3. Apply the in-memory `authAttemptsLimiter` (key
     `login:<ip-hash>:<email>`, 10 attempts / 15 min) — it is the only
     throttle that exists for unknown emails.

---

## 5. Tokens: email verification + password reset

- Email verification: `createEmailVerificationToken(userId)` → raw
  token (email it in the link), 24h expiry. `verifyEmailToken(raw)`
  claims the token atomically (`used_at` set only if still unused
  and unexpired — a replayed link fails), marks
  `email_verified_at`, returns the user or `null`.
- Password reset: `createPasswordResetToken(userId)` → raw token,
  **1h expiry**. `verifyPasswordResetToken(raw)` checks without
  consuming (so the reset page can show valid/expired first).
  `resetPasswordWithToken(raw, newPassword)` validates the new
  password, claims the token atomically, sets the new hash, clears
  the failed-login counter, and **destroys all sessions** (every
  device logged out — a reset may mean compromise). Returns the
  user or `null`.

---

## 6. CSRF — double-submit cookie

- `generateCsrfToken()` → 32 random bytes, base64url. Set it as the
  `rgp_csrf` cookie (**NOT `httpOnly`** — page JS must read it) and
  embed the same value in the form / `fetch` header.
- `validateCsrfToken(submitted, stored)` compares with
  `timingSafeEqual` (length-checked first — `timingSafeEqual` throws
  on unequal lengths). Apply on **every state-changing route**
  (POST / PUT / DELETE). One token per session is enough; rotate on
  login.
- Login / signup themselves: CSRF-check them too once the cookie
  exists; on the very first anonymous request there is no cookie to
  compare against, so set the CSRF cookie on the login page load.

---

## 7. Rate limiting — honest limits

`src/lib/rate-limit.ts` is an **in-memory, per-instance** limiter.
Vercel serverless instances do **not** share memory, so it is a
best-effort guard only — it slows a casual abuser on one warm
instance, it does not stop a distributed attack. The **database**
failed-login counter is the source of truth for auth lockout.

- `InMemoryRateLimiter({ windowMs, max, now? })` — fixed window,
  `check(key)` → `{ allowed, remaining, resetAt }`, `reset(key)`,
  `cleanup()`. `now` is injectable for tests.
- Shared presets (import these; never construct a new limiter per
  request — it would never see a second hit):
  - `authAttemptsLimiter` — 10 / 15 min, key `login:<ip-hash>:<email>`
  - `apiLimiter` — 100 / min, key `api:<ip-hash>`
- Keys must use the **hashed** IP (`hashIp` in `auth.ts`), never the
  raw IP — the limiter map lives in memory and must not hold PII.
- A future step (Phase 9) can swap the store for Upstash Redis or a
  DB-backed bucket if real cross-instance limiting is needed.

---

## 8. Contract for the API-route worker

Import from `src/lib/auth.ts` (all parameterised via `src/lib/db.ts`
`query()` — never interpolate user input into SQL):

```ts
createUser({ email, password, displayName, role? }): Promise<PublicUser>
// throws AuthError 'invalid_email' (400) / 'weak_password' (400) /
// 'validation' (400) / 'duplicate_email' (409)

getUserByEmail(email): Promise<UserWithHash | null>   // login flow only
verifyPassword(user, password): boolean               // NULL hash => false
isLockedOut(email): Promise<boolean>
recordFailedLogin(email): Promise<void>
resetFailedLogins(email): Promise<void>               // on successful login
createSession(userId, userAgent, ipHash): Promise<{ token, sessionId, expiresAt }>
//   ^ token is RAW — set it as the rgp_session cookie (flags in §3), never store/log it
getSessionByToken(rawToken): Promise<PublicUser | null>
getSessionUser(tokenHash): Promise<PublicUser | null>
getCurrentUser(Astro.cookies): Promise<PublicUser | null>
destroySession(tokenHash): Promise<void>
destroySessionByToken(rawToken): Promise<void>
destroyAllSessionsForUser(userId): Promise<void>
createEmailVerificationToken(userId): Promise<string> // RAW token — email it
verifyEmailToken(rawToken): Promise<PublicUser | null>
createPasswordResetToken(userId): Promise<string>     // RAW token — email it
verifyPasswordResetToken(rawToken): Promise<string | null> // user id or null
resetPasswordWithToken(rawToken, newPassword): Promise<PublicUser | null>
requireRole(user, ...roles): PublicUser               // throws 401 / 403 AuthError
requireAuth(user): PublicUser                         // throws 401 AuthError
auditLog({ actorUserId, action, entityType?, entityId?, details?, ipHash? }): Promise<void>
//   ^ NEVER put passwords, tokens, or raw IPs in `details`
generateCsrfToken(): string
validateCsrfToken(submitted, stored): boolean
generateToken(): string
hashToken(token): string
hashIp(ip): string | null
```

Validation (`src/lib/validation.ts`, all return `{ ok, errors }`):

```ts
validateEmail(email)            // required, local@domain.tld, <=254 chars
validatePassword(password)      // 8-128 chars, >=1 letter + >=1 number
validateDisplayName(name)       // 2-80 chars, no control chars
validateReviewTitle(title)      // optional, <=120 chars
validateReviewBody(body)        // required, 40-5000 chars (content policy)
validateSlug(slug)              // lowercase letters/digits/hyphens
validatePagination(page, pageSize, maxPageSize = 50)
  // -> { ok, errors, page, pageSize }; never throws, safe defaults (1 / 20)
```

**Suggested login flow** (for the route worker — not implemented here):

1. Rate-limit by `login:<ip-hash>:<email>` (`authAttemptsLimiter`).
2. `isLockedOut(email)` → if locked, return generic 429 + audit
   `login.locked_out` (actor `null`, `ipHash` only).
3. `getUserByEmail(email)` → if none, run a dummy verify + return
   generic `Invalid email or password` (do NOT reveal the miss).
4. `verifyPassword(user, password)` → if false, `recordFailedLogin`
   + audit `login.failed` + same generic error.
5. On success: `resetFailedLogins`, `createSession`,
   set the `rgp_session` cookie (§3 flags), rotate the CSRF token,
   audit `login.succeeded` (actor = user id).

**Error mapping:** `AuthError` carries `.code` + `.status` — map
`unauthenticated` → 401, `forbidden` → 403, `validation` /
`weak_password` / `invalid_email` → 400, `duplicate_email` → 409,
`locked_out` → 429, `invalid_token` → 400. Do not leak stack traces
or DB errors to clients.

---

## 9. What was verified — and what was NOT

**Verified by Worker C (30 Nov 2026)**

- `node scripts/test-auth.mjs` — **69/69 passed** (exit 0). Covers
  only the pure functions: scrypt hash/verify round-trip + tamper /
  malformed / DoS-guard cases, token generation + SHA-256, CSRF
  generate/validate, `requireRole` / `requireAuth` 401/403, all
  validators, pagination, rate-limiter windows/isolation/cleanup.
  Also `npm test` runs the same suite.
- `npm run build` — **passes, 0 errors** (server built in ~9s).
- Migration 004 SQL — structurally validated with a parser script
  (19 statements; balanced parens; every `REFERENCES` and
  `CREATE INDEX ... ON` target is a table the file creates; all six
  tables, the role/provider CHECKs, the `UNIQUE (provider,
  provider_user_id)`, and the `updated_at` trigger are present).
- No secret in any file written (grep for credential patterns over
  all new files — no matches; `DATABASE_URL` was never looked for,
  never written anywhere).

**NOT verified — coordinator must do these live**

- **Migration 004 has NOT been applied to Neon.** It was never run
  against a live database (direct Postgres is blocked from the
  sandbox; the coordinator applies it via the Neon SQL Editor and
  verifies the six tables exist).
- **DB-backed functions are NOT tested.** `createUser`,
  `createSession`, `getSessionByToken`, `verifyEmailToken`,
  `resetPasswordWithToken`, `auditLog`, lockout counters, etc. have
  no integration test yet — Phase 9 covers them after the migration
  is live. Do not claim they are tested.
- **No live typecheck was possible:** no TypeScript compiler is
  installed in this repo (`npx tsc` resolves to an unrelated package;
  `astro check` needs `@astrojs/check`, not installed). The lib files
  follow the exact patterns already in `src/lib/content.ts`
  (`interface XRow` + `query<XRow>`) and compile under `astro build`;
  a real `tsc --noEmit` should be run by the coordinator once a
  compiler is available.
- Mobile/responsive, UI, and API routes are out of scope for this
  worker (no pages or routes were created).

---

## 10. Phase 4 (Worker E, 30 Nov 2026) — pages + API routes built on this lib

- **Migration:** `db/migrations/005-reviews-auth.sql` (NOT yet applied to
  Neon — coordinator applies via the Neon SQL Editor, after 004).
  Adds `reviews.user_id / status / updated_at / report_count` plus
  `review_votes`, `review_reports`, `business_claims`, and
  `users.deletion_requested_at`. Imported google-maps reviews are
  backfilled to `status='approved'`; new native reviews start
  `status='pending'`.
- **Helpers:** `src/lib/api-helpers.ts` (JSON envelope, 503-when-tables-
  missing, CSRF double-submit, session-cookie flags, crash-proof
  `getCurrentUserSafe` for pages), `src/lib/oauth-google.ts` (full
  OAuth code flow; hidden when env vars are missing),
  `src/lib/reviews.ts` (approved-native reads, id map, account reads).
- **Pages:** `/register`, `/login`, `/logout` (GET), `/forgot-password`,
  `/reset-password`, `/verify-email`, `/account`, `/claim/[slug]`.
  Header shows Sign in / Sign up logged-out, name + menu logged-in.
  Write-review requires login and POSTs to the API; biz page renders
  approved native + google-maps reviews only, with server Helpful
  voting, Report, Verified badge (verified email + approved) and
  Verified owner badge (approved claim only).
- **API:** `/api/auth/*` (register, login, logout, forgot/reset/
  verify-email, change-password, delete-account-request, me, google,
  google/callback), `/api/reviews` (POST + GET approved-only),
  `/api/reviews/[id]` (PUT owner-only, DELETE soft-delete),
  `/api/reviews/[id]/helpful`, `/api/reviews/[id]/report`,
  `/api/claims`. All parameterised, CSRF on POST/PUT/DELETE,
  rate-limited, audit-logged, never return hashes/tokens/traces.
- **Gaps (honest):** no email provider yet — verification/reset links
  are created but cannot be emailed (see the register/forgot pages and
  the Worker E report); Google OAuth needs a Console client (exact
  steps in `docs/google-oauth-setup.md`); moderation UI is Phase 6 —
  the queue queries live in `docs/moderation-queue.md`.

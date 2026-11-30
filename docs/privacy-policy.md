# ReviewGuru Pakistan — Data Retention Policy (Phase 7)

**Date:** 30 November 2026 · **Owner:** Phase 7 (Worker G).
**Published wording:** `src/pages/privacy.astro` ("How long we keep your
data" + "Deleting your account"). This file is the internal record of
the decisions behind that wording, including what is NOT yet automated.

## Retention decisions

| Data | Kept for | Why / notes |
|---|---|---|
| Reviews (native + imported) | Indefinitely, unless deleted | Public content; rankings and business pages are built on them. A user-deleted review is SOFT-deleted (`status='hidden'`) — the row stays so moderators can see it existed. |
| Accounts (`users`) | Until deletion is requested and an admin acts | Request via `/account` → `users.deletion_requested_at` → admin action (Phase 6 admin). Nothing is deleted automatically. |
| Audit logs (`audit_logs`) | 12 months | Accountability for sign-ins, review changes and moderation. Rows never contain passwords, tokens, or raw IPs — IP only as SHA-256 (`ip_hash`). |
| Sessions (`sessions`) | 7 days (session lifetime) | `SESSION_TTL_DAYS` in `src/lib/auth.ts`. Expired rows are not auto-deleted by any job yet (see below). |
| Email verification tokens | 24 h (expiry) | Expired rows are not auto-deleted by any job yet. |
| Password reset tokens | 1 h (expiry) | Single-use; consumed on reset. Expired rows are not auto-deleted by any job yet. |
| Votes (`review_votes`), reports (`review_reports`), claims (`business_claims`) | While the account exists | Deleted with the account (`ON DELETE CASCADE` on `user_id`). A report that led to a moderation decision may survive in anonymised form inside the 12-month audit log. |
| Cookie consent (`rgp-consent` / `rgp_consent`) | 1 year (cookie Max-Age) | Stored in the visitor's browser only — never sent to our server as data. Re-asked when it expires or is cleared. |
| Server log lines (stdout JSON) | Vercel's default retention | Vercel captures stdout; retention is whatever the Vercel plan keeps. The `audit_logs` table — not stdout — is the durable record. |

## What account deletion does (grounded in migrations 004/005)

When an admin deletes a user row, the database itself enforces:

- **Deleted with the account** (`ON DELETE CASCADE`): `sessions`,
  `email_verification_tokens`, `password_reset_tokens`,
  `oauth_identities`, `review_votes`, `review_reports`
  (as reporter), `business_claims`.
- **Kept, unlinked** (`ON DELETE SET NULL`): `reviews.user_id` — the
  review text stays visible with the display name the user chose when
  they published it, but is no longer linked to any account. An admin
  can remove the review itself at the user's request. `audit_logs`
  rows survive with `actor_user_id` set to NULL (actor anonymised).
- **Never stored, so nothing to delete:** passwords (only a scrypt
  hash ever existed, deleted with the row), raw IP addresses (only
  SHA-256 hashes were ever stored).

## Honest gaps (not yet automated — do not claim otherwise)

- **No cleanup job exists yet** for expired sessions/tokens or for
  audit-log rows older than 12 months. Migration 004's notes already
  flag this ("a cleanup job (Phase 9/ops) should DELETE rows past
  `expires_at`"). Until that job exists, "kept 12 months" for audit
  logs and "expired rows are cleaned up periodically" are policy
  intent, not enforced behaviour. Phase 9/ops must add the sweep
  (e.g. a Vercel cron) and record here when it lands.
- **Admin deletion itself is Phase 6** (admin panel + moderation).
  Until it ships, a deletion request sits in
  `users.deletion_requested_at` and can only be actioned by a manual
  DB delete by whoever holds `DATABASE_URL`. The privacy page says
  this honestly ("an admin reviews it").

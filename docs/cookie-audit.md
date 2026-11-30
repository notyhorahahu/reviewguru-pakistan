# ReviewGuru Pakistan — Cookie + Storage Audit (Phase 7)

**Date:** 30 November 2026 · **Owner:** Phase 7 (Worker G).
**Method:** grep of `src/` for `cookies.set` / `cookies.delete` /
`document.cookie` / `localStorage` + reading `src/lib/api-helpers.ts`,
`src/components/CookieBanner.astro`, `src/pages/api/auth/google.ts`,
`src/pages/api/auth/google/callback.ts`, `src/components/ReviewCard.astro`,
`src/pages/write-review/[slug].astro`. The user-facing version of this
table is `src/pages/cookie-policy.astro` — the two must match.
**Verified complete 30 Nov 2026:** no other cookie or storage key exists
in `src/` (grep below returns only the rows in this table).

## Cookies (set by the server or by page JS)

| Cookie | Set by | Purpose | Expiry | HttpOnly | Secure | SameSite |
|---|---|---|---|---|---|---|
| `rgp_session` | `setSessionCookie` (`src/lib/api-helpers.ts`) on login / register / Google sign-in; cleared by `clearSessionCookie` on logout | Random session token identifying the signed-in account (server-side session, SHA-256 hash stored in DB) | 7 days (`Max-Age: 604800`) | Yes | Yes in production | Lax |
| `rgp_csrf` | `getOrSetCsrfToken` (`src/lib/api-helpers.ts`, called on auth pages); rotated on login in `setSessionCookie` | CSRF double-submit token: page JS reads it and sends it as the `X-CSRF-Token` header | 7 days | **No** — page JS must read it | Yes in production | Lax |
| `rgp_consent` | `CookieBanner.astro` client script on Accept / Reject / Save preferences | The visitor's cookie choice: `{ essential: true, analytics: bool, marketing: bool, updatedAt, version: 1 }`. Same JSON as localStorage `rgp-consent`, so the server can read the choice too | 1 year (`Max-Age: 31536000`) | **No** — the banner script must read it; it holds only three booleans + a timestamp, no identifier or personal data | On HTTPS only | Lax |
| `rgp_oauth_state` | `GET /api/auth/google` (`src/pages/api/auth/google.ts`); deleted by `GET /api/auth/google/callback` | Random `state` protecting the Google sign-in round-trip (checked by the callback) | 10 minutes (`Max-Age: 600`) | Yes | Yes in production | Lax |

## localStorage (never leaves the device)

| Key | Set by | Purpose | Expiry |
|---|---|---|---|
| `rgp-consent` | `CookieBanner.astro` client script | Same consent JSON as the `rgp_consent` cookie, for the banner script to read without a server round-trip | Until site data is cleared |
| `rg-review-draft:{slug}` | `src/pages/write-review/[slug].astro` | The visitor's unsent review draft for one business (`{ businessSlug, rating, title, text, visitDate, savedAt }`) | Deleted on successful submit; otherwise until cleared |
| `rg-helpful:{businessSlug}:{index}` | `src/components/ReviewCard.astro` | Per-device flag (`'1'`) that the visitor already voted "helpful" on a review (local fallback; the server vote on the account is authoritative) | Until site data is cleared |

## Third-party script (no cookie of its own)

| Script | Loaded when | Purpose |
|---|---|---|
| `https://va.vercel-scripts.com/v1/script.js` (Vercel Analytics) | **Only after consent**: injected dynamically by `CookieBanner.astro` when `consent.analytics` is true. Never in the initial HTML; never loaded on Reject or before any choice. | Counts page visits. Per Vercel: sets no cookies, does not track individuals across sites. CSP allowlists `va.vercel-scripts.com` for `script-src` + `connect-src` (`vercel.json`). |

## What does NOT exist

- No advertising / tracking / third-party cookies. No marketing
  cookies at all (the consent panel's Marketing toggle is honestly
  labelled "nothing to turn on").
- No auth token, email, or personal data in localStorage (SEC-21 rule
  — tokens live only in the `HttpOnly` `rgp_session` cookie).
- No other `Set-Cookie`, `document.cookie` write, or storage key in
  `src/`. Vercel (hosting) may set its own technical cookies at the
  edge; no map or other external service is embedded in any page.

## Verification greps (run 30 Nov 2026)

```
grep -rn "cookies.set\|cookies.delete" src/   # 4 cookies above, nothing else
grep -rn "document.cookie" src/              # CookieBanner (read+write rgp_consent),
                                             # ReviewCard (read rgp_csrf only)
grep -rn "localStorage" src/                 # 3 keys above, nothing else
grep -rn "va.vercel-scripts.com" src/        # CookieBanner.astro only (dynamic load);
                                             # BaseLayout no longer renders <Analytics />
grep -rn "Analytics" src/layouts/BaseLayout.astro  # no match
```

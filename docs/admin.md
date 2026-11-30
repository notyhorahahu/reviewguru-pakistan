# ReviewGuru Pakistan — Admin + Moderation (Phase 6)

**Status:** pages + API + migration built, unit tests pass. **Not yet live:**
migrations 004/005/006 have NOT been applied to Neon, and there is no
admin user yet — until the coordinator applies them, every admin page
shows an honest "admin is being set up" state and every admin API
route answers 503, never a crash and never fake zeros.

## 1. What was built

### Migration — `db/migrations/006-admin.sql` (NOT applied)

- `business_status` — one row per moderated business (`business_slug`
  PK → businesses, `status` visible/hidden, `reason`, `set_by`,
  `set_at`). Hiding is a moderation record, not a column on
  `businesses` and never a delete. No row = visible.
- `review_appeals` — one appeal per review per user
  (`UNIQUE (review_id, appellant_user_id)`), `status` open/upheld/
  overturned, `decided_at`/`decided_by`.
- Indexes: `business_status(status)`, `review_appeals(status)`,
  `review_appeals(review_id)`, `users(role)`, `users(email)`.
- Rejection/hide reasons are NOT a new column: the admin API writes
  them into `audit_logs.details.reason` (`moderation.review_rejected` /
  `moderation.review_hidden`), and the appeals page reads the latest
  one back via `getReviewModerationReason()` in `src/lib/moderation.ts`.

### Library — `src/lib/moderation.ts`, `src/lib/admin-guard.ts`

- `isBusinessHidden(slug)` / `getHiddenBusinessSlugs()` — read path;
  return "not hidden" on ANY error (missing table / DB down), so a
  missing migration can never hide a public page by accident.
- `getAdminStats()` — dashboard counts, all real `COUNT(*)`; throws
  on DB error so callers can answer 503 honestly.
- `getReviewModerationReason(reviewId)` — latest reject/hide reason
  from the audit log.
- `getRecentAuditLog(limit, action?, actor?)` — latest audit entries.
- `adminApiGuard(request, cookies, roles?)` — rate-limit → session →
  role → CSRF (POST/PUT/DELETE only; GETs are reads). Returns the
  acting user + hashed IP, or a Response error.
- `requireConfirm(body)` — destructive actions need `{ confirm: true }`.

### Admin pages (all `prerender = false`, all server-side RBAC)

| Page | Who | What |
|---|---|---|
| `/admin/login` | anyone | Email + password via the same `/api/auth/login` (same lockout, same generic error). A customer/business_owner who signs in is signed straight back out with a clear message — never a redirect loop. |
| `/admin` | moderator+ | Dashboard: real counts (users by role, businesses, reviews by status, open reports, pending claims, open appeals, delete requests, DB health) + latest 20 audit entries. |
| `/admin/users` | moderator+ | 50/page, search email/name. Change role, deactivate/reactivate. |
| `/admin/businesses` | moderator+ | 50/page, search name/slug, filter category/city. Review count + cover-photo status + hidden flag. Hide/unhide. |
| `/admin/reviews` | moderator+ | Pending first (newest first), filter by status. Approve / Reject (reason required) / Hide. |
| `/admin/reports` | moderator+ | Open first. Mark reviewed / actioned (note required) / dismissed. |
| `/admin/claims` | **admin only** | Pending first (oldest first). Approve grants business_owner role (customers only) + Verified owner badge (derived from the approved claim). Reject needs a reason. |
| `/admin/appeals` | moderator+ | Open appeals with the review, the moderation reason, and the appeal reason. Uphold / overturn (overturn re-approves the review). |
| `/admin/audit-log` | moderator+ | Read-only, 50/page, filter by action prefix + actor id. |
| `/admin/settings` | **admin only** | Read-only: site facts, DB health, env-var presence (`set` / `not set`) — values are never printed. |

### Admin API routes (all `prerender = false`, CSRF + rate-limited + audit-logged)

- `POST /api/admin/reviews/[id]/moderate` `{ action, reason?, confirm: true }`
- `POST /api/admin/reports/[id]/resolve` `{ status, note?, confirm: true }`
- `POST /api/admin/claims/[id]/decide` (admin only) `{ decision, reason?, confirm: true }`
- `POST /api/admin/appeals/[id]/decide` `{ decision, reason?, confirm: true }`
- `POST /api/admin/users/[id]/role` `{ role, confirm: true }`
- `POST /api/admin/users/[id]/active` `{ active, confirm: true }`
- `POST /api/admin/businesses/[slug]/visibility` `{ status, reason?, confirm: true }`
- `GET /api/admin/stats` (moderator+)

### Appeal route

- `POST /api/reviews/[id]/appeal` `{ reason }` — logged-in owner only,
  review must be rejected/hidden, one open appeal per review per user.
  The form lives on `/account` under each rejected/hidden review.

### Hidden-business wiring (public pages)

- `/biz/[slug]` returns 404 for a hidden business.
- `/browse`, `/search`, `/{category}/{city}` filter hidden slugs out
  before paginating.
- NOT yet wired (needs `src/lib/content.ts` / `src/lib/site.ts`,
  which this worker was told not to touch — coordinator follow-up):
  the homepage Top-rated / Best-of / Newly-added sections and the
  `/best/*` ranked lists still load through `getBestOf` /
  `getBestListSummaries`, so a hidden business could still appear
  there. The fix is one filter in `getBestOf` (or in the callers):
  `const hidden = await getHiddenBusinessSlugs();` then drop those
  slugs from the returned list. Until then, hiding is fully effective
  on the biz page, browse, search, and category/city lists.

## 2. Creating the first admin (RECOMMENDED: direct DB insert)

**Recommended — direct DB insert in the Neon SQL Editor.** The
one-time setup pattern (a setup route / setup token) would need a new
endpoint, a secret, and an expiry — more attack surface for a
one-off task. A direct insert uses the same hashing the app uses, is
done once by the operator, and leaves no setup code in production.

1. Apply 004, then 005, then 006 in the Neon SQL Editor (in that order).
2. Register a normal account at `/register` (or insert the row below
   with a password hash you generate — see step 3 for the hash).
3. Promote it (replace the email):

```sql
UPDATE users SET role = 'admin' WHERE email = 'you@example.com';
-- verify:
SELECT email, role, is_active FROM users WHERE role = 'admin';
```

If no account exists yet, create one with a hash from Node (run
locally, never paste a plaintext password into the SQL Editor):

```js
// node -e (uses the same scrypt config as src/lib/auth.ts)
const { scryptSync, randomBytes } = require('node:crypto');
const salt = randomBytes(32);
const hash = scryptSync('YOUR-PASSWORD-HERE', salt, 64, { N: 16384, r: 8, p: 1 });
console.log(`scrypt$v1$16384$8$1$${salt.toString('hex')}$${hash.toString('hex')}`);
```

```sql
INSERT INTO users (email, password_hash, display_name, role, email_verified_at)
VALUES ('you@example.com', '<hash from above>', 'Admin', 'admin', now());
```

4. Sign in at `/admin/login`. Change the password immediately on
   `/account` (Change password) if anyone else saw it.

**Why not a setup route:** a `/api/admin/setup` endpoint would be a
privilege-escalation vector if ever left enabled or guessed; the
direct insert is auditable (the `UPDATE`/`INSERT` is in the Neon
query history), needs no new code, and cannot be triggered by a
visitor. If a second admin is ever needed, an existing admin promotes
them from `/admin/users`.

## 3. Security rules enforced (server-side, not just UI)

- Every admin page checks the role in frontmatter; a non-moderator
  gets a 403 page, a logged-out visitor a 302 to `/admin/login`.
- Every admin API route goes through `adminApiGuard` (role + CSRF +
  rate limit) and every action writes an `audit_logs` row.
- Nobody can change their own role (no self-escalation, no
  self-lockout). A moderator can never grant `admin`. An admin cannot
  be demoted through the UI (needs a second admin + direct DB change).
- Nobody can deactivate their own account; a moderator cannot touch
  a moderator/admin account.
- Claims are admin-only because approval grants a role.
- Admin login uses the same lockout as `/login` (5 failed attempts →
  15-minute lockout + in-memory limiter).

## 4. Live test steps (for the coordinator, after migrations are applied)

1. Create the first admin (section 2 above).
2. As that admin: `/admin` shows real counts; `/admin/login` while
   signed in redirects to `/admin`.
3. Register a second (customer) account, write a review on any
   business (it starts `pending`), then as admin approve it on
   `/admin/reviews` — the review appears on the biz page; reject
   another and confirm it disappears from the biz page and shows as
   rejected on `/account`.
4. As the customer, appeal the rejected review from `/account`; as
   admin, overturn it on `/admin/appeals` — the review is public again.
5. As the customer, report a review; as admin, resolve it on
   `/admin/reports` with status `actioned` + a note.
6. As the customer, claim a business; as admin, approve it on
   `/admin/claims` — the claimant becomes `business_owner` and the biz
   page shows the Verified owner badge.
7. As admin, hide a business on `/admin/businesses` — its `/biz/*`
   page returns 404 and it vanishes from `/browse` and `/search`.
8. Check `/admin/audit-log` — every action above appears with actor,
   action, entity, and timestamp.

## 5. What was NOT verified live

- **Migrations 004/005/006 are not applied** (TCP blocked from the
  sandbox; coordinator applies via Neon SQL Editor). No real admin
  user exists, so no live moderation flow (approve → biz page,
  claim → role grant, hide → 404) has been exercised against the
  database. The code paths are the same parameterised queries + audit
  pattern as the verified Phase 4 routes, but the live flow is
  unverified until section 4 is run.
- Dev-server checks (no `DATABASE_URL`) verified the honest
  degradation instead: admin pages redirect / show the setup state,
  admin APIs answer 401 without auth and 503 without tables — see the
  Worker F report for exact statuses.
- The homepage / best-of hidden-business filter is still open (section 1).

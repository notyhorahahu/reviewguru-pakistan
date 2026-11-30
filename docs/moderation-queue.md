# ReviewGuru Pakistan — Moderation Queue (Phase 4 foundation)

**Status:** schema + write paths built (migration 005, Worker E).
**Not yet built:** the admin/moderation UI — that is Phase 6. Until then,
a moderator works directly against the database with the queries below
(Neon SQL Editor). No review, report, or claim is ever handled by
deleting a row: statuses change, rows stay for audit.

## The rules the code already enforces

- Every new native review starts `status = 'pending'` and is **not**
  shown publicly until approved. Pending reviews are visible only to
  their author, on `/account`.
- The 41 imported `google-maps` reviews were backfilled to
  `status = 'approved'` by migration 005 (they were already public).
- Helpful votes live in `review_votes` (one per user per review);
  `reviews.helpful_count` is recomputed from them by the API.
- Reports live in `review_reports` (`status = 'open'` on creation).
- Claims live in `business_claims` (`status = 'pending'` on creation).
- **Never label anything verified unless it is:** a review shows the
  Verified badge only when the author's email is verified AND the
  review is approved; a business shows the Verified owner badge only
  when a claim is approved.

## Queue queries (run in the Neon SQL Editor)

### 1. Pending reviews — oldest first

```sql
SELECT r.id, r.business_slug, b.name AS business_name,
       r.reviewer_name, u.email AS author_email,
       r.rating, r.title, r.body, r.created_at
FROM reviews r
JOIN businesses b ON b.slug = r.business_slug
LEFT JOIN users u ON u.id = r.user_id
WHERE r.source = 'native' AND r.status = 'pending'
ORDER BY r.created_at ASC;
```

### 2. Open reports — most-reported reviews first

```sql
SELECT r.id AS review_id, r.business_slug, r.reviewer_name,
       r.rating, r.title, r.body, r.status AS review_status,
       r.report_count, COUNT(rep.id) AS open_reports,
       MAX(rep.created_at) AS latest_report
FROM reviews r
JOIN review_reports rep ON rep.review_id = r.id
WHERE rep.status = 'open'
GROUP BY r.id, r.business_slug, r.reviewer_name, r.rating,
         r.title, r.body, r.status, r.report_count
ORDER BY open_reports DESC, latest_report ASC;
```

Report detail for one review:

```sql
SELECT rep.id, rep.reason, rep.details, rep.created_at,
       u.email AS reporter_email
FROM review_reports rep
JOIN users u ON u.id = rep.reporter_user_id
WHERE rep.review_id = $1 AND rep.status = 'open'
ORDER BY rep.created_at ASC;
-- $1 = the review id
```

### 3. Pending business claims — oldest first

```sql
SELECT c.id, c.business_slug, b.name AS business_name,
       u.email AS claimant_email, u.display_name AS claimant_name,
       c.verification_note, c.created_at
FROM business_claims c
JOIN businesses b ON b.slug = c.business_slug
JOIN users u ON u.id = c.user_id
WHERE c.status = 'pending'
ORDER BY c.created_at ASC;
```

### 4. Queue counts at a glance (daily check)

```sql
SELECT
  (SELECT COUNT(*) FROM reviews WHERE status = 'pending') AS pending_reviews,
  (SELECT COUNT(*) FROM review_reports WHERE status = 'open') AS open_reports,
  (SELECT COUNT(*) FROM business_claims WHERE status = 'pending') AS pending_claims,
  (SELECT COUNT(*) FROM users WHERE deletion_requested_at IS NOT NULL) AS delete_requests;
```

## Moderator actions (SQL — until the Phase 6 admin UI exists)

```sql
-- Approve a review (it becomes public immediately)
UPDATE reviews SET status = 'approved' WHERE id = $1;

-- Reject a review (author still sees it on /account, with status)
UPDATE reviews SET status = 'rejected' WHERE id = $1;

-- Hide a review that is already public (e.g. after an upheld report)
UPDATE reviews SET status = 'hidden' WHERE id = $1;

-- Resolve a report (use 'actioned' when the review was hidden/rejected,
-- 'dismissed' when the report was not upheld)
UPDATE review_reports
SET status = 'actioned', resolved_at = now(), resolved_by = $2
WHERE id = $1;

-- Approve a claim (business page shows the Verified owner badge)
UPDATE business_claims
SET status = 'approved', decided_at = now(), decided_by = $2
WHERE id = $1;

-- Reject a claim (the user may file a new claim afterwards)
UPDATE business_claims
SET status = 'rejected', decided_at = now(), decided_by = $2
WHERE id = $1;
-- $1 = the row id, $2 = the moderator's user id (UUID)
```

Every moderator action should also be written to `audit_logs`
(`action` like `moderation.review_approved`, `actor_user_id` = the
moderator, `entity_type` / `entity_id` = the row acted on). The Phase 6
admin UI must do this automatically — a manual SQL action without an
audit row is unaccountable.

## What "approved" does NOT mean

- Approving a review does not verify the author. The Verified badge
  needs a verified email too.
- Approving a claim does not give the owner edit rights over reviews.
  Owners can never edit or delete honest feedback (see `/about`).
- Rejecting a review is not deleting it. The row stays, the author
  sees the status, and the decision can be appealed (appeals flow is
  Phase 6).

-- ReviewGuru Pakistan — 007: anonymous review / vote / report / claim identity.
--
-- WHY: login/register/admin were removed (30 Nov 2026 — the site must
-- match ReviewGuru.lk same-to-same, and the original has no accounts).
-- Reviews are posted with Google sign-in at post time only, helpful
-- votes and reports are anonymous (one per browser), and claims are a
-- simple form with contact details. Migrations 004/005 made the
-- identity columns NOT NULL foreign keys to users, so the anonymous
-- flows need their own identity columns — WITHOUT dropping any table
-- and WITHOUT creating any user/admin/test account.
--
-- HOW TO APPLY (same manual pattern as 004/005/006 — direct Postgres
-- TCP 5432 is blocked from the sandbox, so this file is NOT applied by
-- any script):
--   1. Open the Neon SQL Editor for the ReviewGuru project.
--   2. Paste this whole file and Run it.
--   3. Verify with:
--        SELECT column_name FROM information_schema.columns
--        WHERE table_name = 'reviews'
--        AND column_name IN ('reviewer_key','reviewer_email_verified');
--        -- expect 2 rows
--        SELECT column_name, is_nullable FROM information_schema.columns
--        WHERE table_name = 'business_claims'
--        AND column_name IN ('user_id','claimant_name','claimant_email','claimant_phone');
--        -- expect user_id YES, claimant_* YES
--
-- IDEMPOTENT: every statement uses IF NOT EXISTS, so re-running it is
-- safe. Until it is applied, the app still works: review posting falls
-- back to a name-based duplicate check, reports fall back to a counted
-- + logged report, and claims answer an honest 503 ("being set up").
-- Helpful voting needs no migration at all (browser-cookie guard +
-- helpful_count on reviews).
--
-- DESIGN NOTES
-- * reviews.reviewer_key: SHA-256 of the Google `sub` (never the raw
--   sub, never an email) — one review per Google identity per business.
-- * reviews.reviewer_email_verified: Google said the email is verified
--   at post time, so the review keeps its Verified badge without a
--   users row (see src/lib/reviews.ts).
-- * review_votes.voter_key / review_reports.reporter_key: random
--   per-browser UUID from the `rgp_voter` cookie — one vote / one open
--   report per browser per review. user_id / reporter_user_id become
--   NULLABLE so anonymous rows can exist alongside legacy account rows.
-- * business_claims.claimant_*: the claim form's contact details
--   (name + email required, phone optional). user_id becomes NULLABLE;
--   anonymous claims have user_id NULL. One PENDING claim per
--   (business, email) — the partial unique index below; the API also
--   enforces it and answers 409.

-- --- reviews: Google identity key + verified flag -------------------------
ALTER TABLE reviews
    ADD COLUMN IF NOT EXISTS reviewer_key TEXT;

ALTER TABLE reviews
    ADD COLUMN IF NOT EXISTS reviewer_email_verified BOOLEAN NOT NULL DEFAULT FALSE;

CREATE UNIQUE INDEX IF NOT EXISTS idx_reviews_one_per_reviewer
    ON reviews (business_slug, reviewer_key)
    WHERE reviewer_key IS NOT NULL;

-- --- review_votes: anonymous voter key -------------------------------------
ALTER TABLE review_votes
    ADD COLUMN IF NOT EXISTS voter_key TEXT;

ALTER TABLE review_votes
    ALTER COLUMN user_id DROP NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_review_votes_one_per_voter
    ON review_votes (review_id, voter_key)
    WHERE voter_key IS NOT NULL;

-- --- review_reports: anonymous reporter key -------------------------------
ALTER TABLE review_reports
    ADD COLUMN IF NOT EXISTS reporter_key TEXT;

ALTER TABLE review_reports
    ALTER COLUMN reporter_user_id DROP NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_review_reports_one_open_per_reporter
    ON review_reports (review_id, reporter_key)
    WHERE reporter_key IS NOT NULL AND status = 'open';

-- --- business_claims: claimant contact details -----------------------------
ALTER TABLE business_claims
    ADD COLUMN IF NOT EXISTS claimant_name TEXT;

ALTER TABLE business_claims
    ADD COLUMN IF NOT EXISTS claimant_email TEXT;

ALTER TABLE business_claims
    ADD COLUMN IF NOT EXISTS claimant_phone TEXT;

ALTER TABLE business_claims
    ALTER COLUMN user_id DROP NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_business_claims_one_pending_per_email
    ON business_claims (business_slug, claimant_email)
    WHERE status = 'pending' AND claimant_email IS NOT NULL;

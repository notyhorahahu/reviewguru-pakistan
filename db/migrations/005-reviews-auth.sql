-- ReviewGuru Pakistan — 005: reviews + votes + reports + claims (Phase 4).
--
-- HOW TO APPLY (direct Postgres TCP 5432 is blocked from the sandbox,
-- so this migration is NOT applied by any script):
--   1. Apply db/migrations/004-auth.sql FIRST (users table must exist).
--   2. Open the Neon SQL Editor for the ReviewGuru project.
--   3. Paste this whole file and Run it.
--   4. Verify with:
--        SELECT column_name FROM information_schema.columns
--        WHERE table_name = 'reviews'
--        AND column_name IN ('user_id','status','updated_at','report_count');
--        -- expect 4 rows
--        SELECT table_name FROM information_schema.tables
--        WHERE table_schema = 'public'
--        AND table_name IN ('review_votes','review_reports','business_claims');
--        -- expect 3 rows
--   Or from a machine with psql access:
--      psql "$DATABASE_URL" -f db/migrations/005-reviews-auth.sql
--
-- IDEMPOTENT: every statement uses IF NOT EXISTS / OR REPLACE /
-- DROP TRIGGER IF EXISTS, so re-running the file is safe.
--
-- DESIGN NOTES
-- * New native reviews start status='pending' and are NOT shown
--   publicly until a moderator approves them. The 41 imported
--   google-maps reviews are backfilled to status='approved' below,
--   because they were already public before this migration.
-- * reviews.user_id is NULL for the imported google-maps reviews
--   (they have no account behind them). Native reviews always carry
--   the author's user id. ON DELETE SET NULL keeps the review text
--   when an account is deleted; the reviewer name stays as written.
-- * helpful_count stays a cached count on reviews, recomputed by the
--   API from review_votes (COUNT on each vote) — no trigger needed
--   at this scale. review_votes enforces one vote per user per
--   review (UNIQUE + vote IN (1,-1)); vote 0 means "remove my vote"
--   and deletes the row via the API, it is never stored.
-- * business_claims: one PENDING claim per user per business
--   (partial unique index). A moderator approves/rejects in Phase 6;
--   only an APPROVED claim shows a "Verified owner" badge.
-- * users.deletion_requested_at: set by the account page's
--   delete-account request. It is a REQUEST only — actual deletion
--   is an admin action (Phase 6). No user row is ever hard-deleted
--   by the app itself.
-- * updated_at trigger reuses the set_updated_at() function from
--   migration 004, re-created here so this file also works standalone
--   after 004 (CREATE OR REPLACE is safe if it already exists).

CREATE OR REPLACE FUNCTION set_updated_at() RETURNS trigger AS $$
BEGIN
    NEW.updated_at = now();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- --- reviews: authorship + moderation ------------------------------------
ALTER TABLE reviews
    ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES users (id) ON DELETE SET NULL;

ALTER TABLE reviews
    ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'approved', 'rejected', 'hidden'));

ALTER TABLE reviews
    ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

ALTER TABLE reviews
    ADD COLUMN IF NOT EXISTS report_count INTEGER NOT NULL DEFAULT 0
        CHECK (report_count >= 0);

DROP TRIGGER IF EXISTS trg_reviews_updated_at ON reviews;
CREATE TRIGGER trg_reviews_updated_at
    BEFORE UPDATE ON reviews
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Imported google-maps reviews were already public: keep them public.
UPDATE reviews SET status = 'approved' WHERE source = 'google-maps' AND status = 'pending';

CREATE INDEX IF NOT EXISTS idx_reviews_business_status
    ON reviews (business_slug, status);
CREATE INDEX IF NOT EXISTS idx_reviews_user_id
    ON reviews (user_id);
CREATE INDEX IF NOT EXISTS idx_reviews_status_created
    ON reviews (status, created_at DESC);

-- --- review_votes: one vote per user per review ---------------------------
CREATE TABLE IF NOT EXISTS review_votes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    review_id INTEGER NOT NULL REFERENCES reviews (id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    vote SMALLINT NOT NULL CHECK (vote IN (1, -1)),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (review_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_review_votes_review_id
    ON review_votes (review_id);
CREATE INDEX IF NOT EXISTS idx_review_votes_user_id
    ON review_votes (user_id);

DROP TRIGGER IF EXISTS trg_review_votes_updated_at ON review_votes;
CREATE TRIGGER trg_review_votes_updated_at
    BEFORE UPDATE ON review_votes
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- --- review_reports: user reports on a review ----------------------------
CREATE TABLE IF NOT EXISTS review_reports (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    review_id INTEGER NOT NULL REFERENCES reviews (id) ON DELETE CASCADE,
    reporter_user_id UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    reason TEXT NOT NULL,
    details TEXT,
    status TEXT NOT NULL DEFAULT 'open'
        CHECK (status IN ('open', 'reviewed', 'actioned', 'dismissed')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    resolved_at TIMESTAMPTZ,
    resolved_by UUID REFERENCES users (id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_review_reports_review_id
    ON review_reports (review_id);
CREATE INDEX IF NOT EXISTS idx_review_reports_status_created
    ON review_reports (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_review_reports_reporter
    ON review_reports (reporter_user_id);

-- --- business_claims: "I own this business" ------------------------------
CREATE TABLE IF NOT EXISTS business_claims (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    business_slug TEXT NOT NULL REFERENCES businesses (slug) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'approved', 'rejected')),
    verification_note TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    decided_at TIMESTAMPTZ,
    decided_by UUID REFERENCES users (id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_business_claims_business_slug
    ON business_claims (business_slug);
CREATE INDEX IF NOT EXISTS idx_business_claims_user_id
    ON business_claims (user_id);
CREATE INDEX IF NOT EXISTS idx_business_claims_status_created
    ON business_claims (status, created_at DESC);
-- One pending claim per user per business (a user may re-claim after
-- a rejection, but never hold two open claims for the same business).
CREATE UNIQUE INDEX IF NOT EXISTS idx_business_claims_one_pending
    ON business_claims (business_slug, user_id)
    WHERE status = 'pending';

-- --- users: delete-account request flag -----------------------------------
ALTER TABLE users
    ADD COLUMN IF NOT EXISTS deletion_requested_at TIMESTAMPTZ;

-- ReviewGuru Pakistan — 006: admin + moderation systems (Phase 6).
--
-- HOW TO APPLY (direct Postgres TCP 5432 is blocked from the sandbox,
-- so this migration is NOT applied by any script):
--   1. Apply db/migrations/004-auth.sql FIRST, then 005-reviews-auth.sql.
--   2. Open the Neon SQL Editor for the ReviewGuru project.
--   3. Paste this whole file and Run it.
--   4. Verify with:
--        SELECT table_name FROM information_schema.tables
--        WHERE table_schema = 'public'
--        AND table_name IN ('business_status', 'review_appeals');
--        -- expect 2 rows
--   Or from a machine with psql access:
--      psql "$DATABASE_URL" -f db/migrations/006-admin.sql
--
-- IDEMPOTENT: every statement uses IF NOT EXISTS, so re-running it is safe.
--
-- DESIGN NOTES
-- * business_status is a SEPARATE table, not a column on businesses:
--   hiding a business is a moderation record (who hid it, when, why),
--   not a data edit. A business with no row here is visible. The
--   public read path treats a 'hidden' row as "this listing does not
--   exist" (see src/lib/moderation.ts isBusinessHidden + the biz page
--   404 check; the list pages filter hidden slugs the same way).
--   Nothing is ever deleted from this table by the app — unhiding
--   flips the row back to 'visible' so the history survives.
-- * review_appeals: a review author whose review was rejected or
--   hidden can appeal once per review (UNIQUE (review_id,
--   appellant_user_id); the API also enforces "one OPEN appeal per
--   review per user" and that the appellant owns the review).
--   The rejection/hide REASON itself is recorded in audit_logs
--   (action moderation.review_rejected / moderation.review_hidden,
--   details.reason) by the admin API — no extra column is needed,
--   and the appeals page reads it back from there.
-- * users.role index: role-filtered admin queries (users by role)
--   had no index; 004 created none for role.

-- --- business_status: hide/unhide a business (moderation record) -----
CREATE TABLE IF NOT EXISTS business_status (
    business_slug TEXT PRIMARY KEY REFERENCES businesses (slug) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'visible'
        CHECK (status IN ('visible', 'hidden')),
    reason TEXT,
    set_by UUID REFERENCES users (id) ON DELETE SET NULL,
    set_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_business_status_status
    ON business_status (status);

-- --- review_appeals: author appeals a rejected/hidden review ---------
CREATE TABLE IF NOT EXISTS review_appeals (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    review_id INTEGER NOT NULL REFERENCES reviews (id) ON DELETE CASCADE,
    appellant_user_id UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    reason TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open'
        CHECK (status IN ('open', 'upheld', 'overturned')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    decided_at TIMESTAMPTZ,
    decided_by UUID REFERENCES users (id) ON DELETE SET NULL,
    UNIQUE (review_id, appellant_user_id)
);
CREATE INDEX IF NOT EXISTS idx_review_appeals_status
    ON review_appeals (status);
CREATE INDEX IF NOT EXISTS idx_review_appeals_review_id
    ON review_appeals (review_id);

-- --- users.role index (admin user list filters by role) ---------------
CREATE INDEX IF NOT EXISTS idx_users_role
    ON users (role);
CREATE INDEX IF NOT EXISTS idx_users_email
    ON users (email);

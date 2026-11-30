-- ReviewGuru Pakistan — 002: composite index for the hot query.
--
-- Audit of db/migrations/001-init.sql against the queries src/lib/content.ts
-- actually runs (checked 30 Nov 2026):
--   * businesses.slug lookups            -> PRIMARY KEY on slug            OK
--   * category lookups                   -> idx_businesses_category        OK
--   * city lookups                       -> idx_businesses_city            OK
--   * category + city lookups            -> idx_businesses_category_city   OK
--   * reviews by business_slug           -> idx_reviews_business_slug      OK
--   * reviews ordered by created_at DESC -> idx_reviews_created_at         OK
--   * professionals by type/city/specialty -> idx_professionals_*          OK
--   * businesses ordered by added_date DESC (loadFromDb loads the whole
--     table with ORDER BY added_date DESC, name ASC) -> idx_businesses_added_date
--     covers the date, but NOT the name tiebreaker.
--
-- So exactly one index was missing: the composite that matches
-- loadFromDb's ORDER BY exactly. At 40k+ rows this keeps the homepage /
-- every-page full load sorted from the index instead of a sort step.
-- 001-init.sql is NOT modified; this file only adds the missing index.
-- Idempotent: safe to run more than once.

CREATE INDEX IF NOT EXISTS idx_businesses_added_date_name
	ON businesses (added_date DESC, name ASC);

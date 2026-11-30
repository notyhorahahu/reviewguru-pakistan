-- ReviewGuru Pakistan — 001: initial schema.
-- Mirrors src/lib/types.ts exactly (businesses / reviews / professionals)
-- and src/data/seed.json. Idempotent: safe to run more than once.
-- Run via the Neon SQL Editor (direct Postgres from the sandbox is
-- blocked) or psql against DATABASE_URL.

CREATE TABLE IF NOT EXISTS businesses (
    slug TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    category TEXT NOT NULL,
    subcategory TEXT,
    city TEXT NOT NULL,
    city_name TEXT NOT NULL,
    address TEXT NOT NULL,
    phone TEXT,
    website TEXT,
    description TEXT NOT NULL,
    cover_image TEXT,
    price_range TEXT,
    added_date DATE NOT NULL,
    source TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_businesses_category ON businesses (category);
CREATE INDEX IF NOT EXISTS idx_businesses_city ON businesses (city);
CREATE INDEX IF NOT EXISTS idx_businesses_category_city ON businesses (category, city);
CREATE INDEX IF NOT EXISTS idx_businesses_added_date ON businesses (added_date DESC);

CREATE TABLE IF NOT EXISTS reviews (
    id SERIAL PRIMARY KEY,
    business_slug TEXT NOT NULL REFERENCES businesses (slug) ON DELETE CASCADE,
    reviewer_name TEXT NOT NULL,
    rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
    title TEXT,
    body TEXT NOT NULL,
    sub_ratings JSONB,
    source TEXT NOT NULL CHECK (source IN ('native', 'google-maps')),
    created_at DATE NOT NULL,
    helpful_count INTEGER NOT NULL DEFAULT 0,
    -- Seed idempotency key: the same person reviewing the same business
    -- on the same day is one review. scripts/seed-db.mjs upserts on it.
    UNIQUE (business_slug, reviewer_name, created_at)
);

CREATE INDEX IF NOT EXISTS idx_reviews_business_slug ON reviews (business_slug);
CREATE INDEX IF NOT EXISTS idx_reviews_created_at ON reviews (created_at DESC);

CREATE TABLE IF NOT EXISTS professionals (
    slug TEXT PRIMARY KEY,
    type TEXT NOT NULL CHECK (type IN ('doctor', 'lawyer', 'tutor')),
    name TEXT NOT NULL,
    specialty TEXT NOT NULL,
    city TEXT NOT NULL,
    city_name TEXT NOT NULL,
    institution TEXT,
    phone TEXT,
    source TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_professionals_type ON professionals (type);
CREATE INDEX IF NOT EXISTS idx_professionals_city ON professionals (city);
CREATE INDEX IF NOT EXISTS idx_professionals_specialty ON professionals (specialty);

# Daily-Add Pipeline — ReviewGuru Pakistan

How new businesses, reviews and professionals get onto the site, one
day at a time. **This is a MANUAL daily routine, not an automation.**
There is no scraper, no auto-import job and no scheduled task behind
it: a person researches a real business, verifies it, and adds it by
hand. Any claim that listings appear "automatically" would be false.

## The rule that governs everything

**No business, review, phone number, address, price or rating is ever
fabricated.** If a fact cannot be verified from a public source, it is
left out (null) — never guessed. A listing with a missing phone number
is honest; a listing with an invented one is not a listing, it is a
lie. The same applies to reviews: only real reviews that exist
publicly, rewritten in our own words with the original rating,
sentiment and named entities preserved.

## The daily routine (repeat every day)

### 1. Pick what to add

- One city at a time, in launch order: Lahore, Karachi, Islamabad
  first, then the rest of the taxonomy cities.
- One category per day is enough to start; never add a business just
  to fill a category or city — the taxonomy covers the whole of
  Pakistan from day one, the data grows progressively.

### 2. Research a real business

- Find the business on a public source: its own website, Google Maps,
  Facebook page, or a reputable directory.
- Verify, from that public source: exact name, street address, phone
  (+92 format), official website, and price range — only if published.
- Record the verification source URL in the `source` field. Every
  listing carries its source; a listing without one does not ship.

### 3. Collect its real reviews (3+ if they exist publicly)

- Read the business's public reviews (Google Maps is the usual
  source).
- Rewrite each review in our own words — same rating, same sentiment,
  same named entities (dishes, staff names, places mentioned). Do not
  copy review text verbatim.
- Tag the review `source: "google-maps"`. Reviews written directly on
  this platform are `source: "native"`.
- Keep the reviewer's display name as first name + last initial
  (e.g. "Ayesha K.").
- If a business has fewer than 3 public reviews, add what exists —
  but know it will NOT appear on any best-of list: the min-3 rule in
  `src/lib/ranking.ts` excludes businesses with under 3 reviews from
  ranked lists entirely, whatever their rating.

### 4. Add it to the seed file

- Append the business to `businesses`, its reviews to `reviews`
  (and any doctor/lawyer/tutor to `professionals`) in
  `src/data/seed.json`, matching `src/lib/types.ts` exactly.
- `slug` must be unique and URL-safe (e.g.
  `monal-restaurant-islamabad`). `category` and `city` must be slugs
  from `src/data/taxonomy.ts`. `addedDate` is today, `YYYY-MM-DD`.
- Validate the file before going further: it must stay parseable JSON
  (`node -e "JSON.parse(require('fs').readFileSync('src/data/seed.json','utf-8'))"`).

### 5. Add it to the database

- Apply the migration first if it has never been run
  (`db/migrations/001-init.sql`, via the Neon SQL Editor — direct
  Postgres from the sandbox is blocked).
- Run the seed script from the project root (upserts, safe to re-run):
  `DATABASE_URL=postgres://... node scripts/seed-db.mjs`
- The script prints the counts upserted. If `seed.json` is missing it
  exits with a clear message instead of a stack trace.

### 6. Deploy and verify

- Deploy (Vercel auto-deploys on push to the repo).
- Check the live listing page, the business page, and the best-of
  list for its category + city. A business with fewer than 3 reviews
  correctly does NOT show on the best-of list — that is the rule
  working, not a bug.
- `getStats()` counts on the homepage are real counts from the
  dataset — they go up only when real listings go in.

## What this pipeline is NOT

- Not a scraper. Nothing is pulled automatically from Google Maps or
  any other source.
- Not a content farm. Reviews are rewritten from real public reviews,
  never generated.
- Not a shortcut. If a day's research finds nothing verifiable, that
  day adds nothing — an empty day is better than a fabricated listing.

## Files involved

| File | Role |
| --- | --- |
| `src/data/seed.json` | Source of truth until the DB is the source of truth; the site reads it when the DB is unreachable |
| `src/lib/content.ts` | Reads DB first, seed file second, empty arrays third — never throws |
| `src/lib/ranking.ts` | Bayesian score + min-3 rule for ranked lists |
| `db/migrations/001-init.sql` | Schema: businesses, reviews, professionals |
| `scripts/seed-db.mjs` | Idempotent upsert of the seed file into the DB |

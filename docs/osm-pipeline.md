# OSM Data Pipeline — ReviewGuru Pakistan

How the site gets from 50 hand-verified listings to 20,000–40,000 REAL
listings: bulk import from **OpenStreetMap (OSM)** via the public
**Overpass API**. OSM data is © OpenStreetMap contributors, licensed
under the **Open Database License (ODbL) 1.0**.

## The rules that govern everything

- **NEVER fabricate.** A listing is kept only if OSM gives it a real
  name, a mappable category and a resolvable taxonomy city. No address,
  phone, rating or review is ever invented — a missing field stays
  `null` (address falls back to the city / locality name, which is
  factual, never made up).
- **No reviews at volume.** OSM has no reviews. Imported listings have
  0 reviews, which is honest and expected. Never attach fake reviews.
- **Batch import, not live sync.** The script pulls a snapshot from
  Overpass and merges it into `src/data/seed.json`. Re-running it
  fetches the next batch / refreshes. Nothing updates itself.
- **Hand-verified seed wins.** The original 50 businesses + 41 reviews
  + 27 professionals in `src/data/seed.json` are never overwritten or
  deleted. An OSM duplicate of one of them is dropped, the verified
  entry is kept.

## How to run the import

From the project root:

```bash
# Full import: all 20 cities x all categories (slow — hours; run in stages)
node scripts/osm-import.mjs

# One city, one category (the unit of a retry after a failure)
node scripts/osm-import.mjs --city lahore --category restaurants

# Several at once (repeatable / comma-separated)
node scripts/osm-import.mjs --city lahore,karachi,islamabad --category restaurants,cafes

# See what would happen without writing anything
node scripts/osm-import.mjs --city murree --category cafes --dry-run

# Safety cap: at most N new listings per city x category query
node scripts/osm-import.mjs --city karachi --category shopping --limit 500

# Merge into a different seed file (testing)
node scripts/osm-import.mjs --city lahore --category hotels --out /tmp/test-seed.json

# Force one endpoint (default: rotate through the list)
node scripts/osm-import.mjs --city lahore --category cafes --endpoint https://z.overpass-api.de/api/interpreter
```

The script prints a per-query summary and a final JSON summary
(fetched / added / dropped by reason / by city / by category /
failed queries). It writes progress after each city, so a crash keeps
the finished cities — just re-run the failed ones with
`--city` / `--category`.

After the import, seed the DB (upsert, safe to re-run) and deploy as
usual — see `docs/daily-add-pipeline.md` steps 5–6:

```bash
DATABASE_URL=postgres://... node scripts/seed-db.mjs
```

## OSM tag → taxonomy mapping

Only these tags map to a category. Anything else is dropped with
reason `droppedUnmapped`. Subcategory is resolved from the tag value
where the taxonomy has one, else `null`.

| OSM tag | Category | Subcategory |
|---|---|---|
| `amenity=restaurant` | restaurants | from `cuisine=*` (see below), else `null` |
| `amenity=fast_food` | restaurants | Fast Food |
| `amenity=ice_cream` | restaurants | `null` |
| `shop=bakery`, `shop=confectionery` | restaurants | Bakery & Desserts |
| `amenity=cafe` | cafes | `null` |
| `tourism=hotel` / `guest_house` / `hostel` / `motel` | hotels | `null` |
| `shop=supermarket`, `shop=convenience` | shopping | Supermarkets & Grocery |
| `shop=mall`, `shop=department_store` | shopping | `null` |
| `shop=clothes` | shopping | Clothing |
| `shop=shoes` | shopping | Shoes & Footwear |
| `shop=jewelry` | shopping | Jewellery |
| `shop=electronics`, `shop=computer` | shopping | Electronics |
| `shop=mobile_phone` | shopping | Mobile Phones |
| `shop=books`, `shop=stationery` | shopping | Books & Stationery |
| `shop=furniture`, `shop=interior_decoration` | shopping | Home & Furniture |
| `shop=toys` | shopping | Toys & Kids |
| `shop=gift` | shopping | Gifts & Souvenirs |
| `shop=sports` | shopping | Sports & Outdoor |
| `shop=hardware` | shopping | Hardware Store |
| `shop=pet` | shopping | Pet Store |
| `shop=florist` | shopping | Florists |
| `shop=general`, `shop=variety_store` | shopping | `null` |
| `amenity=pharmacy` | health-medical | Pharmacy |
| `amenity=hospital` | health-medical | Hospital |
| `amenity=clinic`, `amenity=doctors` | health-medical | GP / Medical Clinic |
| `amenity=dentist` | health-medical | Dental Clinic |
| `shop=optician` | health-medical | Optician |
| `healthcare=laboratory` | health-medical | Medical Labs & Diagnostics |
| `healthcare=physiotherapist` | health-medical | Physiotherapy |
| `shop=hairdresser` | beauty-spa | Hair Salon (Barbershop if `hairdresser=barber`) |
| `shop=beauty` | beauty-spa | Skincare |
| `leisure=spa` | beauty-spa | Spa & Massage |
| `amenity=fuel` | automotive | `null` |
| `shop=car_repair`, `shop=car` | automotive | `null` |
| `shop=tyres` | automotive | Tyre Shop |
| `amenity=school` / `university` / `college` / `kindergarten` | education | `null` |
| `leisure=fitness_centre` | sports-fitness | Gym |
| `leisure=swimming_pool` | sports-fitness | Swimming Pool |
| `amenity=veterinary` | services | Veterinarian |
| `amenity=post_office` | courier-delivery | National Postal |
| `office=courier` | courier-delivery | `null` |
| `office=lawyer` | legal-services | Law Firm |
| `tourism=attraction` | tours-activities | `null` |
| `tourism=museum`, `tourism=gallery` | tours-activities | Cultural & Heritage Tours |
| `amenity=bar`, `amenity=pub`, `amenity=nightclub` | bars-nightlife | `null` |

**Cuisine → subcategory** (`amenity=restaurant` only, first known value
of a `;`-separated `cuisine=*` wins): `bbq`/`barbecue` → BBQ & Grill,
`bakery`/`dessert` → Bakery & Desserts, `buffet` → Buffet,
`burger` → Burgers, `chinese` → Chinese, `fast_food` → Fast Food,
`indian` → Indian, `italian` → Italian, `japanese` → Japanese,
`korean` → Korean, `pizza` → Pizza, `seafood` → Seafood,
`pakistani`/`desi` → Pakistani & Desi, `thai` → Thai,
`vegetarian`/`vegan` → Vegetarian & Vegan. Anything else → `null`.

**Deliberately NOT mapped** (dropped, not forced into a wrong
category): `amenity=bank` (no taxonomy slot), `amenity=atm`,
`amenity=place_of_worship`, `amenity=marketplace`, `tourism=viewpoint`,
`leisure=pitch`, `shop=tea` / `shop=coffee` (retail vs café is
ambiguous), `amenity=kindergarten` is mapped to education (see above).

## Field mapping (OSM element → Business)

| Business field | Source | Rule |
|---|---|---|
| `name` | `tags.name`, else `tags['name:en']` | **Required.** If `name` has no Latin letters at all (Urdu-script only), `name:en` is preferred when present. Dropped if missing, < 2 chars, or digits-only. |
| `category` / `subcategory` | tag mapping above | Dropped if no rule matches. |
| `city` / `cityName` | element coordinates | **Nearest taxonomy city centre** (haversine). Always resolves; overlapping metro bboxes (Islamabad / Rawalpindi) resolve deterministically. |
| `address` | `addr:housenumber` + `addr:street`, `addr:suburb` / `addr:neighbourhood` / `addr:district`, `addr:city` | Joined with commas. If no street info exists at all, the city name itself (factual, never invented). |
| `phone` | `phone`, else `contact:phone` | First number only; `0...` → `+92...`; `92...` → `+92...`; `+...` kept as published. `null` if absent or unusable (< 7 digits). |
| `website` | `website`, else `contact:website` | Kept only if `http(s)://` or `www.` (then `https://` prefixed). Else `null`. |
| `description` | built from tags only | `A {restaurant\|hotel\|café\|shop\|…} in {City}.` + for restaurants with a known subcategory: ` Serves {subcategory} cuisine.` Nothing else is claimed. |
| `coverImage` | — | Always `null` (pages use category placeholders). |
| `priceRange` | — | Always `null` (OSM has no prices). |
| `addedDate` | — | Import date, `YYYY-MM-DD`. |
| `source` | OSM type + id | `OpenStreetMap node/{id}` or `OpenStreetMap way/{id}` (or `relation/{id}`). Resolves to `https://www.openstreetmap.org/{type}/{id}`. Every entry is traceable. |
| `slug` | `name` + city | Slugified; `-2`, `-3`, … appended on collision. Never collides with the hand-verified 50. |

## Dedupe rules (in order)

1. **OSM id** — same `node/way/relation + id` seen before (e.g. fetched
   twice via overlapping city bboxes) → drop, keep first.
2. **Name + city + category** — normalised (lowercase, punctuation
   stripped) → drop, keep first.
3. **Name + city vs the hand-verified seed** — an OSM entry duplicating
   one of the original 50 (same normalised name + city, any category)
   → drop, keep the hand-verified entry. (Counted as
   `droppedDupSeed`. The check is frozen at load: it only ever matches
   the hand-verified entries, never earlier OSM imports.)
4. **Name + city under a different category** — one real place tagged
   twice (e.g. the same shop as both a bakery and a restaurant) →
   drop, keep the first category seen. (Counted as
   `droppedDupNameCity`.)

Re-running the script is safe: dedupe is checked against the live
`seed.json` every time, so nothing is ever imported twice.

## Validation rules

- Name required (see above); unmapped tags dropped; elements without
  coordinates dropped (ways/relations use their `center`).
- Phone/website are normalised, never invented; unusable values become
  `null`, the listing is kept.
- `slug` is unique across the whole file (checked against every
  existing slug before insert).
- After every run: `seed.json` must still parse
  (`node -e "JSON.parse(require('fs').readFileSync('src/data/seed.json','utf-8'))"`)
  and the original 50 businesses, 41 reviews and 27 professionals must
  still be present (the script never touches reviews/professionals).
- The script writes via a temp file + rename, so a crash cannot leave a
  half-written `seed.json`.

## Cities queried

All 20 taxonomy cities, each by a metro bounding box around its centre
(half-width in degrees in `scripts/osm-import.mjs`): Lahore 0.22,
Karachi 0.30, Islamabad 0.12, Rawalpindi 0.12, Faisalabad 0.15,
Multan 0.15, Peshawar 0.15, Quetta 0.12, Sialkot 0.10, Gujranwala 0.12,
Hyderabad 0.12, Murree 0.06, Abbottabad 0.08, Bahawalpur 0.10,
Sargodha 0.10, Sukkur 0.10, Larkana 0.08, Mardan 0.08, Gujrat 0.08,
Jhelum 0.08. City assignment is by nearest centre, not by bbox (see
above), so a listing near a bbox edge is still filed under its nearest
city.

## Daily batches

1. Run the import for the next city/category batch
   (`node scripts/osm-import.mjs --city <slug> --category <slug>`).
2. Check the printed summary: added counts, drop reasons, failed
   queries. Re-run failed queries alone — they are listed by name.
3. Validate `seed.json` parses and counts went up.
4. `DATABASE_URL=... node scripts/seed-db.mjs` (upsert; safe to re-run).
5. Deploy (Vercel auto-deploys on push) and spot-check a listing page.
6. Repeat the next day. At ~2,000–5,000 listings per city batch, the
   20k–40k target is reached in 4–5 days of staged runs.

Politeness: the script sleeps 5 s between Overpass queries, rotates
endpoints, and retries `502` / `429` / `504` / `406` / timeouts with
exponential backoff (up to 12 attempts, capped at 120 s between
tries). Stay under the public
instances' fair-use limits (well under 10,000 queries/day and 5 GB/day
on overpass-api.de's hosts). Do not parallelise the script against
itself.

## First batch (30 Nov 2026 — launch cities)

| City | Fetched | Added | Notes |
|---|---|---|---|
| Lahore | 3,574 | 2,727 | All 14 groups, 0 failed queries. Drops: 244 no-name, 362 dup-name, ~40 dup-seed (hand-verified), ~200 same-name-different-category. |
| Karachi | 19,887 | 17,674 | All 14 groups, 0 failed queries. Restaurants 4,512; shopping 5,835; health-medical 2,175; education 1,469; automotive 1,284; beauty-spa 805; cafes 594; hotels 496; sports-fitness 211; courier-delivery 101; tours-activities 81; bars-nightlife 46; legal-services 35; services 30. |
| Islamabad (+Rawalpindi spillover) | 3,197 | 2,639 | All 14 groups, 0 failed queries. Filed by nearest city centre: Islamabad 2,070, Rawalpindi 569 (the Islamabad bbox overlaps Rawalpindi — nearest-centre assignment working as designed). Restaurants 590, education 481, shopping 493, hotels 377, health-medical 226, automotive 201, cafes 120, tours-activities 49, courier-delivery 37, beauty-spa 27, sports-fitness 25, bars-nightlife 8, legal-services 4, services 1. |

Seed after Lahore + Karachi + Islamabad: **23,090 businesses** (50 hand-verified +
23,040 OSM), 41 reviews, 27 professionals (11.3 MB seed file). Spot-checked: Karachi
restaurant/shop names, streets and subcategories are real
(e.g. Kaybees Fast Food, Fatima Jinnah Road; Park Towers Supermarket,
Shahrah e Firdousi). Known limitation: dedupe is by exact normalised
name — 121 OSM entries share a name substring with a hand-verified
entry in the same city (mostly food-court stalls inside a mall, e.g.
"KFC - Emporium Mall" vs the "Emporium Mall" listing — genuinely
different businesses, correctly kept). Lahore re-run tail (cross-category recoveries,
~150 listings) and the remaining 17 cities are follow-up batches —
see "Daily batches" above, e.g.
`node scripts/osm-import.mjs --city rawalpindi,faisalabad,multan`.

## Measured OSM volume (Pakistan, 30 Nov 2026)

Counts are **named** elements only (`[name]` filter) — the importable
ceiling before dedupe and city/category mapping. Measured with
`out count` area queries (`area["ISO3166-1"="PK"][admin_level=2]`)
against the public Overpass instances. See the measurement table
below; the raw per-category queries are in `scripts/osm-import.mjs`
(the same filters, with `[name]` and a city bbox instead of the area).

| Category (named OSM elements, Pakistan-wide) | Count |
|---|---|
| Restaurants (`amenity=restaurant`) | 5,347 |
| Fast food (`amenity=fast_food`) | 1,593 |
| Cafés (`amenity=cafe`) | 1,174 |
| Hotels (`tourism=hotel`) | 1,361 |
| Guest houses / hostels / motels | 1,331 |
| **All shops (`shop=*`)** | **22,491** |
| — of which supermarkets (`shop=supermarket`) | 1,059 |
| — of which malls (`shop=mall`) | 614 |
| Pharmacies (`amenity=pharmacy`) | 859 |
| Hospitals (`amenity=hospital`) | 2,434 |
| Clinics / doctors / dentists | 1,232 |
| Schools (`amenity=school`) | 4,042 |
| Universities / colleges | 1,490 |
| Hairdressers / beauty shops | 1,002 |
| Automotive (`shop=car_repair` + `amenity=fuel`) | 3,307 |
| Fitness centres (`leisure=fitness_centre`) | 285 |
| Veterinary (`amenity=veterinary`) | 80 |
| Post offices (`amenity=post_office`) | 356 |
| Lawyers (`office=lawyer`) | 102 |
| Attractions / museums (`tourism=attraction` + `museum`) | 749 |
| Bars / pubs / nightclubs | 92 |
| Banks (`amenity=bank`) — informational only, NOT imported (no taxonomy slot) | 3,765 |
| **Headline total (distinct groups, no double-count)** | **49,327** |

Importable ceiling for the taxonomy: 49,327 − 3,765 banks = **45,562**,
minus unmapped `shop=*` values inside the 22,491 (e.g. `shop=tea`,
`shop=alcohol` are dropped, not forced into a category). The launch
cities confirm the real-world yield: 26,658 fetched → 23,040 added
(~14% dropped on no-name / duplicates). Realistic achievable total:
**~35,000–40,000 listings** — the 20k–40k target sits at the top of
what OSM actually holds. The remaining 17 cities should add roughly
another 10,000–15,000 on top of the 23,090 already in the seed.

## Overpass connectivity (verified 30 Nov 2026, from this sandbox)

| Endpoint | Result |
|---|---|
| `https://overpass-api.de/api/interpreter` (round-robin front) | **HTTP 406 on every request shape** (GET/POST, any User-Agent). `/api/status` works; the interpreter does not. Blocked from this sandbox. |
| `https://lz4.overpass-api.de/api/interpreter` | **Works.** Small count query ~40 s; at capacity (HTTP 502 with a retry message) at peak times — the script retries with backoff. |
| `https://z.overpass-api.de/api/interpreter` | **Works** (same as lz4). |
| `https://overpass.kumi.systems/api/interpreter` | `/api/status` works; interpreter hangs then HTTP 502. Down/overloaded on 30 Nov. Kept as a fallback in rotation. |
| `https://overpass.private.coffee/api/interpreter` | Hangs (timeout). Kept as a fallback in rotation. |
| `https://overpass.nchc.org.tw/api/interpreter` | Connection fails. Not used. |
| `https://overpass.osm.ch/api/interpreter` | Works, but **Switzerland-only data** (Zurich bbox: 790 restaurants; Lahore bbox: 0). Not used. |
| `https://overpass.openstreetmap.fr/api/interpreter` | **HTTP 403 — whitelist-only.** Not used. |
| `https://maps.mail.ru/osm/tools/overpass/api/interpreter` | Times out from this sandbox. Not used. |
| `https://overpass.openstreetmap.ru/api/interpreter` | Times out from this sandbox. Not used. |

The script therefore uses `lz4` → `z` → `kumi` → `private.coffee`
rotation, with the `overpass-api.de` front hostname deliberately
excluded. If all four fail for a sustained period, the fallback is a
Geofabrik Pakistan extract (`https://download.geofabrik.de/asia/pakistan/pakistan-latest.osm.pbf`,
same OSM data, same ODbL licence) parsed locally — reachable from this
sandbox (verified 30 Nov 2026), not yet needed.

## ODbL attribution (REQUIRED — pages agent: add to footer / about page)

OpenStreetMap data is © OpenStreetMap contributors, available under
the Open Database License (ODbL) 1.0. The site must show this credit
wherever OSM-sourced listings appear. **Exact attribution text:**

> **© OpenStreetMap contributors**
>
> Map data © OpenStreetMap contributors, available under the Open
> Database License (ODbL). https://www.openstreetmap.org/copyright

- The words "© OpenStreetMap contributors" must link to
  https://www.openstreetmap.org/copyright
- The words "Open Database License (ODbL)" must link to
  https://opendatacommons.org/licenses/odbl/1-0/
- Minimum compliant form (footer): `© OpenStreetMap contributors`
  (linked to https://www.openstreetmap.org/copyright). Full form
  (about page): the three lines above.
- Every imported listing also carries its own traceable source
  (`OpenStreetMap node/{id}`), so any listing can be checked against
  the original OSM object.

## DB readiness

`db/migrations/001-init.sql` already indexes everything
`src/lib/content.ts` queries: `slug` (PRIMARY KEY), `category`,
`city`, `category+city`, `added_date DESC`, `reviews.business_slug`,
`reviews.created_at DESC`, `professionals.type/city/specialty`.
**One gap found:** `loadFromDb` orders by `added_date DESC, name ASC`
and 001 only indexed `added_date DESC`. Fixed by
`db/migrations/002-indexes.sql` (composite
`idx_businesses_added_date_name`), which only adds that index — it
does not modify 001. 40k+ rows are fine for this schema (B-tree
indexes, upsert on slug).

## Files

| File | Role |
|---|---|
| `scripts/osm-import.mjs` | The import script (this pipeline). Zero new dependencies — Node built-ins only. |
| `src/data/seed.json` | The merged dataset (hand-verified 50 + OSM batches). Single file by design — `content.ts` reads it via `fs`. |
| `db/migrations/001-init.sql` | Schema (unchanged). |
| `db/migrations/002-indexes.sql` | The one missing composite index (see above). |
| `docs/osm-pipeline.md` | This document. |
| `docs/daily-add-pipeline.md` | The manual daily-add routine (hand-verified listings). |
| `docs/seed-sources.md` | Sources for the original 50 + 41 reviews + 27 professionals. |

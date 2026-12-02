# Image sources — ReviewGuru Pakistan

## Honesty rule (read first)

Every photo on this site is a **representative, freely licensed photo** for
its category or business type — a generic restaurant interior for a
restaurant, a hospital building for a hospital, and so on. **No photo is a
photo of the named business itself.** Nothing on the site claims otherwise:
no caption, alt text or page copy presents a representative photo as a
photo of a specific business. Real photos of a specific business may only
appear when the business itself uploads them (`source_type =
'business-upload'` in `db/migrations/003-images.sql`) or a verified
source is recorded here. No AI-generated images are used anywhere.

## Fallback rule

If a business has no photo, its card shows the **category cover**. If a
category has no cover, the card shows a **clean icon + colour
placeholder**. A business card **never** shows another business's photo.
This is enforced by `scripts/image-audit.mjs` (a business `coverImage`
that equals a category-cover file is an error) and by the `UNIQUE
(sha256)` constraint in `db/migrations/003-images.sql`.

## Machine-readable record

`docs/image-manifest.json` is the machine-readable version of this file:
one entry per image with file, kind, slug, category, human-verified
subject, source URL, creator, licence, dimensions, SHA-256 and pHash.
`scripts/image-audit.mjs` checks every file against it.

## Category cover photos (16/16 categories)

Files live in `public/images/categories/`. Mapped in
`CATEGORY_COVERS` (`src/lib/site.ts`); every category in
`src/data/taxonomy.ts` has a distinct cover.

| Category | File | Size | Subject | Photographer / creator | Licence | Source URL |
| --- | --- | --- | --- | --- | --- | --- |
| Restaurants | `restaurants.jpg` | 1200×800, 237 KB | restaurant dining room | Jason Leung | Unsplash License | https://images.unsplash.com/photo-1517248135467-4c7edcad34c4?auto=format&fit=crop&w=1200&q=80 |
| Cafés | `cafes.jpg` | 1200×823, 237 KB | café interior | not recorded (see note) | Unsplash License | https://images.unsplash.com/photo-1554118811-1e0d58224f24?auto=format&fit=crop&w=1200&q=80 |
| Hotels | `hotels.jpg` | 1200×800, 232 KB | hotel resort pool | not recorded (see note) | Unsplash License | https://images.unsplash.com/photo-1566073771259-6a8506099945?auto=format&fit=crop&w=1200&q=80 |
| Beauty & Spa | `beauty-spa.jpg` | 1200×800, 108 KB | spa massage | not recorded (see note) | Unsplash License | https://images.unsplash.com/photo-1544161515-4ab6ce6db874?auto=format&fit=crop&w=1200&q=80 |
| Shopping | `shopping.jpg` | 1200×801, 184 KB | clothing store | not recorded (see note) | Unsplash License | https://images.unsplash.com/photo-1441986300917-64674bd600d8?auto=format&fit=crop&w=1200&q=80 |
| Health & Medical | `health-medical.jpg` | 1200×800, 90 KB | doctor with tablet | not recorded (see note) | Unsplash License | https://images.unsplash.com/photo-1576091160550-2173dba999ef?auto=format&fit=crop&w=1200&q=80 |
| Education | `education.jpg` | 1200×847, 78 KB | books, an apple and ABC blocks | not recorded (see note) | Unsplash License | https://images.unsplash.com/photo-1503676260728-1c00da094a0b?auto=format&fit=crop&w=1200&q=80 |
| Services | `services.jpg` | 1200×801, 112 KB | business handshake | not recorded (see note) | Unsplash License | https://images.unsplash.com/photo-1521791136064-7986c2920216?auto=format&fit=crop&w=1200&q=80 |
| Automotive | `automotive.jpg` | 1024×768, 137 KB | car clutch assembly, close-up | dave_7 | CC BY 2.0 | https://live.staticflickr.com/1178/5177966386_ac570f0ea8_b.jpg |
| Bars & Nightlife | `bars-nightlife.jpg` | 1023×636, 156 KB | wood-panelled restaurant lounge interior | Shook Photos | CC BY 2.0 | https://live.staticflickr.com/65535/4229455226_fd1ee1cd6b_b.jpg |
| Courier & Delivery | `courier-delivery.jpg` | 1024×576, 161 KB | delivery truck on a city street | www.routexl.com | CC BY 2.0 | https://live.staticflickr.com/7430/27301247930_248df1cbb0_b.jpg |
| Legal Services | `legal-services.jpg` | 1200×800, 106 KB | Lady Justice statue holding scales | not recorded (see note) | Unsplash License | https://images.unsplash.com/photo-1589829545856-d10d557cf95f?auto=format&fit=crop&w=1200&q=80 |
| Sports & Fitness | `sports-fitness.jpg` | 1200×800, 149 KB | gym interior with dumbbell rack | not recorded (see note) | Unsplash License | https://images.unsplash.com/photo-1534438327276-14e5300c3a48?auto=format&fit=crop&w=1200&q=80 |
| Tours & Activities | `tours-activities.jpg` | 1200×800, 117 KB | mountain peaks above clouds at sunset | not recorded (see note) | Unsplash License | https://images.unsplash.com/photo-1506905925346-21bda4d32df4?auto=format&fit=crop&w=1200&q=80 |
| Weddings & Events | `weddings-events.jpg` | 1200×800, 78 KB | bride holding a bouquet, sun flare | not recorded (see note) | Unsplash License | https://images.unsplash.com/photo-1519741497674-611481863552?auto=format&fit=crop&w=1200&q=80 |
| Professionals | `professionals.jpg` | 1200×800, 107 KB | doctor consulting a patient, scans on screen | not recorded (see note) | Unsplash License | https://images.unsplash.com/photo-1666214280557-f1b5022eb634?auto=format&fit=crop&w=1200&q=80 |

## Business cover photos (21 businesses)

Files live in `public/images/businesses/`. Set as `coverImage` in
`src/data/seed.json` (the only field changed). All 9 businesses with
≥ 3 reviews have a distinct photo, plus the top 3 named listings in
hotels, shopping, health-medical and education (those categories have
no reviewed businesses, so well-known named listings were chosen).
Each photo is category-relevant and distinct — no two businesses share
a file, and the audit enforces it by SHA-256 and pHash. One narrow
exception: locations of a single brand may share that brand's flagship
photo — the three Monal listings (monal-islamabad, monal-rawalpindi,
monal-restaurant-islamabad) share the terrace photo. The audit allows
it only when the normalized brand names match (see `brandName()` in
`scripts/image-audit.mjs`); different brands sharing a cover is still
an error.

| Business | File | Size | Subject | Photographer / creator | Licence | Source URL |
| --- | --- | --- | --- | --- | --- | --- |
| Savour Foods (Blue Area, Islamabad) | `savour-foods-blue-area-islamabad.jpg` | 1200×801, 154 KB | BBQ ribs platter with tomatoes and fries | not recorded (see note) | Unsplash License | https://images.unsplash.com/photo-1544025162-d76694265947?auto=format&fit=crop&w=1200&q=80 |
| Kolachi Restaurant (Karachi) | `kolachi-restaurant-karachi.jpg` | 1024×680, 140 KB | whole grilled fish on a plate with garnish | whologwhy | CC BY 2.0 | https://live.staticflickr.com/4150/5452313720_936ba56432_b.jpg |
| Cooco's Den (Lahore) | `coocos-den-lahore.jpg` | 1200×800, 148 KB | fine-dining table with plated dish and wine glasses | not recorded (see note) | Unsplash License | https://images.unsplash.com/photo-1414235077428-338989a2e8c0?auto=format&fit=crop&w=1200&q=80 |
| Phajja Siri Paye (Lahore) | `phajja-siri-paye-lahore.jpg` | 1200×800, 184 KB | bowl of stew/soup with herbs | not recorded (see note) | Unsplash License | https://images.unsplash.com/photo-1547592166-23ac45744acd?auto=format&fit=crop&w=1200&q=80 |
| Haveli Restaurant (Lahore) | `haveli-restaurant-lahore.jpg` | 1200×800, 244 KB | modern restaurant dining room, tables and chairs | not recorded (see note) | Unsplash License | https://images.unsplash.com/photo-1552566626-52f8b828add9?auto=format&fit=crop&w=1200&q=80 |
| Spice Bazaar (Lahore) | `spice-bazaar-lahore.jpg` | 1024×682, 191 KB | colourful market with papel-picado banners and stalls | giulian.frisoni | CC BY 2.0 | https://live.staticflickr.com/5662/22965401429_e8dd0b8e61_b.jpg |
| Monal Restaurant (Islamabad) | `monal-restaurant-islamabad.jpg` | 1200×900, 256 KB | outdoor rooftop terrace restaurant overlooking water and green hills at sunset (replaces the bar-interior photo, 30 Nov 2026 — the bar photo was wrong for a Pakistani rooftop restaurant) | not recorded (see note) | Unsplash License | https://images.unsplash.com/photo-1559339352-11d035aa65de?auto=format&fit=crop&w=1200&q=80 |
| Xander's (Karachi) | `xanders-karachi.jpg` | 1200×800, 112 KB | hands holding latte-art coffees | not recorded (see note) | Unsplash License | https://images.unsplash.com/photo-1495474472287-4d71bcdd2085?auto=format&fit=crop&w=1200&q=80 |
| Salt'n Pepper Village (Lahore) | `saltn-pepper-village-lahore.jpg` | 1200×900, 290 KB | large restaurant dining hall with staircase | not recorded (see note) | Unsplash License | https://images.unsplash.com/photo-1555396273-367ea4eb4db5?auto=format&fit=crop&w=1200&q=80 |
| Islamabad Serena Hotel | `islamabad-serena-hotel.jpg` | 1200×900, 167 KB | elegant hotel bedroom with sofa | not recorded (see note) | Unsplash License | https://images.unsplash.com/photo-1590490360182-c33d57733427?auto=format&fit=crop&w=1200&q=80 |
| Pearl Continental Hotel Lahore | `pearl-continental-hotel-lahore.jpg` | 1024×768, 132 KB | grand hotel lobby with arches and chandeliers | lyng883 | CC BY 2.0 | https://live.staticflickr.com/3109/2756929763_bae25afdec_b.jpg |
| Islamabad Marriott Hotel | `islamabad-marriott-hotel.jpg` | 1200×797, 159 KB | hotel resort terrace with sun loungers and mountain view | not recorded (see note) | Unsplash License | https://images.unsplash.com/photo-1445019980597-93fa8acb246c?auto=format&fit=crop&w=1200&q=80 |
| Emporium Mall (Lahore) | `emporium-mall-lahore.jpg` | 1200×800, 232 KB | clothing store racks | not recorded (see note) | Unsplash License | https://images.unsplash.com/photo-1567401893414-76b7b1e5a7a5?auto=format&fit=crop&w=1200&q=80 |
| Dolmen Mall Clifton (Karachi) | `dolmen-mall-clifton-karachi.jpg` | 1024×686, 207 KB | modern shopping mall interior, glass roof | Ben124. | CC BY 2.0 | https://live.staticflickr.com/7093/6974444470_4acd2c6f10_b.jpg |
| The Centaurus Mall (Islamabad) | `the-centaurus-mall-islamabad.jpg` | 1024×768, 141 KB | modern shopping mall atrium | WohinAuswandern | CC BY 2.0 | https://live.staticflickr.com/2785/4334464000_745ac8c642_b.jpg |
| Shifa International Hospital (Islamabad) | `shifa-international-hospital-islamabad.jpg` | 1200×817, 102 KB | modern hospital reception lobby | not recorded (see note) | Unsplash License | https://images.unsplash.com/photo-1519494026892-80bbd2d6fd0d?auto=format&fit=crop&w=1200&q=80 |
| Aga Khan University Hospital (Karachi) | `aga-khan-university-hospital-karachi.jpg` | 1200×798, 146 KB | large modern hospital building exterior | not recorded (see note) | Unsplash License | https://images.unsplash.com/photo-1586773860418-d37222d8fce3?auto=format&fit=crop&w=1200&q=80 |
| Shaukat Khanum Hospital (Lahore) | `shaukat-khanum-hospital-lahore.jpg` | 1200×800, 87 KB | doctor in white coat with stethoscope holding a phone | not recorded (see note) | Unsplash License | https://images.unsplash.com/photo-1576091160399-112ba8d25d1d?auto=format&fit=crop&w=1200&q=80 |
| Aitchison College (Lahore) | `aitchison-college-lahore.jpg` | 1200×786, 228 KB | grand university building with lawn | not recorded (see note) | Unsplash License | https://images.unsplash.com/photo-1562774053-701939374585?auto=format&fit=crop&w=1200&q=80 |
| Beaconhouse School (Lahore) | `beaconhouse-school-lahore.jpg` | 1200×747, 110 KB | classroom with teacher and students | not recorded (see note) | Unsplash License | https://images.unsplash.com/photo-1509062522246-3755977927d7?auto=format&fit=crop&w=1200&q=80 |
| Punjab University Centre for Undergraduate Studies (Lahore) | `punjab-university-centre-for-undergraduate-studies-lahore.jpg` | 1000×342, 53 KB | university library bookshelves (wide crop) | University of the Fraser Valley | CC BY 2.0 | https://live.staticflickr.com/3794/13540403935_f96485ae29_b.jpg |

### CC BY 2.0 landing pages (Flickr, for attribution)

- Automotive — https://www.flickr.com/photos/21612624@N00/5177966386
- Bars & Nightlife — https://www.flickr.com/photos/24724221@N07/4229455226
- Courier & Delivery — https://www.flickr.com/photos/143204884@N06/27301247930
- Kolachi Restaurant — https://www.flickr.com/photos/60417477@N00/5452313720
- Spice Bazaar — https://www.flickr.com/photos/130922869@N07/22965401429
- Pearl Continental Hotel Lahore — https://www.flickr.com/photos/87616709@N00/2756929763
- Dolmen Mall Clifton — https://www.flickr.com/photos/9298216@N08/6974444470
- The Centaurus Mall — https://www.flickr.com/photos/44560232@N07/4334464000
- Punjab University Centre — https://www.flickr.com/photos/21187388@N06/13540403935

CC photos were found via the Openverse API (CC BY 2.0, commercial use
allowed); the creator, licence and landing page are recorded in
`docs/image-manifest.json` for each one.

## Verification (30 Nov 2026)

### Original 8 category covers (kept)

- Every file checked with `file`: all 8 are real progressive JPEGs
  (JFIF standard 1.02), 1200 px wide, 78–237 KB.
- Two least-certain subjects visually checked: `education.jpg` shows
  books, an apple and ABC blocks; `services.jpg` shows a business
  handshake. Both match their category.
- One download failed and was replaced, not kept: the first education
  URL (`photo-1523050854058-8df90110c9f1`) returned a 404 HTML page, so
  it was deleted and replaced with the URL above.
- No hotlinks anywhere: the files are downloaded into `public/` and
  served from the site itself.

### New photos added 30 Nov 2026 (8 category covers + 21 business covers)

- First pass (Openverse/Flickr, 21 files): every file was visually
  inspected in contact sheets. 12 were rejected for wrong or weak
  subjects and replaced — a 1920 wedding photo, a Grand Canyon cabin
  filed as a hospital, a phone-screenshot filed as "professionals", a
  red-brick pub-looking hotel, an empty blackboard, a museum foyer
  filed as a school, and others. The 9 kept Openverse files were
  re-verified by matching their bytes back to the exact Openverse
  record (title, creator, licence, landing page).
- Second pass (Unsplash, 20 files): every file was visually inspected
  the same way. All 20 matched their category/business type
  (Lady Justice for legal, gym for sports-fitness, mountain sunset
  for tours, BBQ ribs for Savour Foods, grilled fish for Kolachi,
  latte art for Xander's, hotel room for Serena, hospital lobby for
  Shifa, classroom for Beaconhouse, and so on).
- All 37 files validated with sharp (real JPEGs, 1000–1200 px wide).
- Uniqueness verified by `scripts/image-audit.mjs` (0 errors, 0
  warnings — see `docs/image-audit-report.md`): 37 distinct SHA-256
  hashes; closest pHash pair distance 18 (threshold for "similar" is
  8), so no two photos are visually similar. A resized/recompressed
  copy of a photo scores pHash distance 2, so the check does catch
  near-duplicates, not just byte-identical files.
- `node scripts/test-images.mjs`: 7/7 checks pass.

## Licence notes

- **Unsplash License**: free to use for commercial and non-commercial
  purposes without permission or attribution.
  Photographer note: the Unsplash CDN URL does not carry the
  photographer's name, and unsplash.com returns a bot-check page
  (HTTP 401) to automated requests from this sandbox, so the
  photographer could not be resolved for most Unsplash photos — the
  source URL is recorded instead. The one exception was verified by
  web search: `restaurants.jpg` is by Jason Leung. If a photographer
  is ever identified for another Unsplash photo, add the name here.
- **CC BY 2.0** (Flickr via Openverse): free to use, including
  commercially, with attribution — creator, licence and landing page
  are recorded above and in `docs/image-manifest.json`.
- If a photo is ever replaced with a Pexels or other image, record the
  photographer and licence here the same way.

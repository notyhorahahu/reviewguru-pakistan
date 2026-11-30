# ReviewGuru Pakistan — Seed Data Sources

Seed file: `src/data/seed.json` (50 businesses, 41 reviews, 27 professionals).
All entries verified from public sources on 2026-11-30. Nothing was invented: any
field that could not be verified is `null`, and any business that could not be
verified was left out.

## How the reviews were sourced

- Every review in the seed is an **imported Google Maps review**, `source:
  "google-maps"`. Google Maps review pages themselves are not fetchable as text,
  so the reviews were collected from **Wanderlog place pages**
  (`wanderlog.com/place/details/...`), which aggregate Google Maps data: each
  page states its rating is "From Google" and links its address to google.com.
  Each review was **rewritten in our own words**, preserving the original star
  rating, sentiment and named entities (dishes, people, prices). No long
  passages were copied verbatim.
- **Review dates:** Wanderlog pages expose aggregate counts but no per-review
  dates, except where a date is stated inside the review text itself. Only one
  review carries a real date (Kolachi / Ezekiel, "29 May 2026" in the text).
  Every other review uses `createdAt: "2026-11-15"` as an **approximate date**
  (mid-November 2026, when the reviews were collected) — flagged here so the
  date can be corrected later if exact dates become available.
- **Reviewer names** are reproduced as published on Google Maps via Wanderlog.
  Most are "first name + last initial"; a few are the reviewer's public
  username (`ThinkOcean`, `Zeee Z`, `Vagabond S`, `Nabeel685`, `SB`, `Dr. Y`,
  `Mrs W`, `Ezekiel`, `FARAZ A`, `ALI T`).
- **Titles:** none of the source reviews carry a title, so `title` is `null`
  for all reviews. **Sub-ratings:** no source review gave 1–5 sub-ratings
  (one Cooco's Den review gave 10-point scores, which were not converted), so
  `subRatings` is `null` for all reviews.
- **Excluded on purpose (not genuine individual reviews):**
  - The `5/5` "Google G" reviews on the Monal and Salt'n Pepper Wanderlog
    pages — their text duplicates the page's own AI summary word for word.
  - The `5/5` "Khalid P" review on the Xander's page — same, duplicates the
    page summary.
  - The `5/5` "Farrukh S" review on the Salt'n Pepper page — it reviews a
    salt-and-pepper shaker *product*, not the restaurant (misplaced review).
- **TripAdvisor reviews were NOT used:** the text fetch of TripAdvisor pages
  shows reviewer name, date, title and text but **no numeric star rating**,
  so no rating could be established. The five BBQ Tonight TripAdvisor reviews
  collected (Nofil, Haseeb S, kausarwali, Shoaib S, shumzzz, Aug 2018) were
  therefore left out.
- **Pages with zero usable individual reviews** (aggregate rating only, no
  named reviews exposed): Chaaye Khana F-6, Street 1 Café, Tehzeeb Bakers,
  Café Aylanto Lahore, Butler's Chocolate Café, TONI&GUY MM Alam Road,
  BBQ Tonight, Andaaz, Bundu Khan Liberty, Poet Heritage, The Mughal Court.
  These businesses are seeded with 0 reviews.

## Spot-checks (re-fetch verification, 2026-11-30)

The following 17 Wanderlog pages were re-fetched this session and the
name / address / phone on each were confirmed to match the seed entry:
Monal, Savour Foods, Kolachi, Cooco's Den, Salt'n Pepper Village,
Café Aylanto Lahore, Butler's Chocolate Café, Xander's, BBQ Tonight,
TONI&GUY MM Alam Road, Phajja Siri Paye, Haveli, Andaaz, Spice Bazaar,
Bundu Khan Liberty, Poet Heritage, The Mughal Court.

## Businesses (50)

| # | Name | City | Category | Source URL |
|---|---|---|---|---|
| 1 | Monal Restaurant | Islamabad | Restaurants | https://explorepakistan.live/destinations/guides/monal-restaurant-islamabad |
| 2 | Islamabad Serena Hotel | Islamabad | Hotels | https://www.serenahotels.com |
| 3 | Islamabad Marriott Hotel | Islamabad | Hotels | https://www.marriott.com/en-us/hotels/isbpk-islamabad-marriott-hotel/overview/ |
| 4 | Chaaye Khana | Islamabad | Cafés | https://www.chaayekhana.com/franchises-new |
| 5 | Street 1 Café | Islamabad | Cafés | https://branches.pk/branch-detail/Coffee-Houses-in-Islamabad-Street-1-Cafe-Islamabad |
| 6 | Des Pardes Restaurant | Islamabad | Restaurants | https://evendo.com/locations/pakistan/islamabad/restaurant/des-pardes-restaurant |
| 7 | La Montana Restaurant | Islamabad | Restaurants | https://rabaat.com/best-restaurants-in-pakistan/islamabad-best-restaurants |
| 8 | The Centaurus Mall | Islamabad | Shopping | https://www.icci.pk/listing/centaurus-mall/ |
| 9 | Shifa International Hospital | Islamabad | Health & Medical | https://shifa.com.pk/virtual-tour |
| 10 | Gloria Jean's Coffees | Islamabad | Cafés | http://branches.pk/branch-detail/Coffee-Houses-in-Islamabad-Gloria-Jeans-Coffees-F-7-3-Islamabad |
| 11 | Tehzeeb Bakers | Islamabad | Restaurants | https://wanderlog.com/place/details/2945959/tehzeeb-bakers-blue-area |
| 12 | Café Aylanto | Islamabad | Restaurants | https://www.tripadvisor.in/ShowUserReviews-g293960-d12964503-r738611578-Cafe_Aylanto-Islamabad_Islamabad_Capital_Territory.html |
| 13 | D.Watson Chemist & Super Store | Islamabad | Health & Medical | https://branches.pk/branch-detail/Departmental-Stores-in-Islamabad-DWatson-Chemist-and-Super-Store-F-7-Markaz-Islamabad |
| 14 | Savour Foods | Islamabad | Restaurants | https://wanderlog.com/place/details/2674211/savour-foods-islamabad |
| 15 | Cooco's Den | Lahore | Restaurants | https://wanderlog.com/place/details/2670136/coocos-den |
| 16 | Haveli Restaurant | Lahore | Restaurants | https://wanderlog.com/place/details/2670137/haveli-restaurant |
| 17 | Butt Karahi | Lahore | Restaurants | https://www.tripadvisor.in/Restaurant_Review-g295413-d7243327-Reviews-Butt_Karahi_Tikka-Lahore_Punjab_Province.html |
| 18 | Salt'n Pepper Village | Lahore | Restaurants | https://wanderlog.com/place/details/2670162 |
| 19 | Café Aylanto | Lahore | Restaurants | https://wanderlog.com/place/details/2670131 |
| 20 | Phajja Siri Paye | Lahore | Restaurants | https://wanderlog.com/place/details/4085705 |
| 21 | Andaaz Restaurant | Lahore | Restaurants | https://wanderlog.com/place/details/2670149/andaaz-restaurant |
| 22 | Pearl Continental Hotel Lahore | Lahore | Hotels | https://pk.asiafirms.com/punjab/pearl-continental-hotel-lahore-67639.html |
| 23 | Avari Hotel Lahore | Lahore | Hotels | https://www.zameen.com/blog/hotels-near-lahore-railway-station.html |
| 24 | Emporium Mall | Lahore | Shopping | https://www.graana.com/blog/shopping-malls-in-lahore/ |
| 25 | Packages Mall | Lahore | Shopping | https://www.graana.com/blog/shopping-malls-in-lahore/ |
| 26 | Shaukat Khanum Memorial Cancer Hospital & Research Centre | Lahore | Health & Medical | https://shaukatkhanum.org.pk/contact-us/ |
| 27 | TONI&GUY | Lahore | Beauty & Spa | https://wanderlog.com/place/details/2015320/toniguy--mm-alam-road-lahore |
| 28 | Butler's Chocolate Café | Lahore | Cafés | https://wanderlog.com/place/details/2846840/butlers-chocolate-caf |
| 29 | Depilex Beauty Clinic | Lahore | Beauty & Spa | https://lovinpakistan.com/salons-for-women-in-lahore/ |
| 30 | Arcadian Café | Lahore | Cafés | https://pinkbazaar.in/stores/lahore/cafe/ |
| 31 | Beaconhouse School System | Lahore | Education | https://bssweb.kinsta.cloud/ |
| 32 | Spice Bazaar | Lahore | Restaurants | https://wanderlog.com/place/details/2084163/spice-bazaar |
| 33 | Bundu Khan Restaurant - Liberty | Lahore | Restaurants | https://wanderlog.com/place/details/2846799/bundu-khan-restaurant-liberty |
| 34 | The Mughal Court | Lahore | Restaurants | https://wanderlog.com/place/details/3056499/the-mughal-court |
| 35 | BBQ Tonight | Karachi | Restaurants | https://wanderlog.com/place/details/10190824 |
| 36 | Kolachi Restaurant | Karachi | Restaurants | https://wanderlog.com/place/details/8052270 |
| 37 | Café Flo | Karachi | Restaurants | https://theneutral.pk/best-restaurants-in-karachi/ |
| 38 | Xander's | Karachi | Restaurants | https://wanderlog.com/place/details/2847380 |
| 39 | Okra | Karachi | Restaurants | https://www.zameen.com/blog/fine-dining-restaurants-karachi.html |
| 40 | Kababjees Restaurant | Karachi | Restaurants | https://localguideworld.com/places/298041/kababjees-restaurant-do-darya |
| 41 | Javed Nihari | Karachi | Restaurants | https://wanderlog.com/list/geoCategory/1409055 |
| 42 | LalQila | Karachi | Restaurants | https://www.tripadvisor.in/Restaurant_Review-g295414-d795251-Reviews-or60-LalQila-Karachi_Sindh_Province.html |
| 43 | Avari Towers Karachi | Karachi | Hotels | https://www.hotelsinpakistan.pk/sindh-2/karachi/ |
| 44 | Pearl Continental Hotel Karachi | Karachi | Hotels | https://zaereen.com/hotels/pakistan-hotels/karachi-hotels/pearl-continental-hotel-karachi |
| 45 | Mövenpick Hotel Karachi | Karachi | Hotels | https://movenpick.accor.com/en/hotels/karachi/B4N7.html |
| 46 | Dolmen Mall Clifton | Karachi | Shopping | https://saleboard.pk/promotion/charcoal-price-drop-sale-featuring-20-and-30-off-stock-2026-july |
| 47 | Lucky One Mall | Karachi | Shopping | https://beechtree.pk/pages/shopify-store-locator |
| 48 | Aga Khan University Hospital | Karachi | Health & Medical | https://heypakistani.com/best-hospital-in-karachi/ |
| 49 | South City Hospital | Karachi | Health & Medical | https://trek.pk/listings/route/n-10/hospitals |
| 50 | TCS Head Office | Karachi | Courier & Delivery | https://tcsexpress.com.pk/tcs-head-office-karachi/ |

### Business notes / conflicts found

- **Monal Restaurant (Islamabad):** the original Monal on Pir Sohawa Road,
  Margalla Hills, was demolished in September 2024 under a Supreme Court
  order. Monal reopened 13 March 2026 as a rooftop restaurant on the Mall of
  IMARAT Tower 1, IMARAT Downtown, Islamabad Expressway. The seed uses the
  NEW address, not Pir Sohawa Road. Phone +92 51 2898044 is the most-cited
  number (Wanderlog also shows +92 51 2898066).
- **Haveli Restaurant (Lahore):** phone +92 300 8414899 (Wanderlog, JoinPearl,
  TravelPal). MOFA / TripAdvisor list an older +92 321 4651051.
- **Des Pardes (Islamabad):** phone +92 51 2320009 (Evendo, MenuMoment).
  TripAdvisor lists +92 51 2320008; an old guide lists +92 51 2825151.
- **Café Aylanto (Lahore):** phone +92 42 35751886 (Wanderlog / Google Maps).
  TripAdvisor lists +92 42 35712580. Website is the official ordering page
  `cafeaylanto.org/orderonlinelhegulberg` (no plain homepage URL verified).
- **Salt'n Pepper Village (Lahore):** website is the village branch site
  `village.saltnpepper.com.pk` (verified on Wanderlog). Reservations phone
  +92 311 1101047; TripAdvisor also shows +92 42 35750735.
- **BBQ Tonight (Karachi):** the seed entry is the **Bilawal Chowrangi,
  Clifton branch** (address + phone +92 21 34903594 as verified on Wanderlog).
  The Boat Basin branch address/phone (+92 21 111 227 111) was seen in earlier
  research but is a different branch; it is NOT the seeded entry.
- **Javed Nihari (Karachi):** this is the **Alamgir Road / Bahadurabad**
  outlet, NOT the Burns Road original.
- **Café Flo (Karachi):** phone +92 21 35830018 (majority of sources).
  TripAdvisor lists +92 21 35877499.
- **Street 1 Café (Islamabad):** phone +92 51 2823431 (majority).
  Wanderlog shows +92 51 2832246.
- **Tehzeeb Bakers (Islamabad):** phone +92 51 2150047 (Wanderlog).
  TripAdvisor shows +92 51 2802191.
- **Okra (Karachi):** phone +92 300 8207539 (TripAdvisor). One source noted a
  renovation closure announced from 25 Feb 2026, but TripAdvisor reviews from
  Sept 2026 show it operating; kept without a closure flag.
- **La Montana (Islamabad):** a 2023 blog note said "permanently closed", but
  2026 guides (Rabaat, Foodnerd.pk Nov 2026) list it open with current buffet
  deals; kept, with this caveat recorded. `priceRange` left `null` (a
  PKR 4,000–7,000 "for two" figure exists on Rabaat but was not verified as a
  standard published range).
- **Arcadian Café (Lahore), Dolmen Mall Clifton, Lucky One Mall:** weakest
  verifications — directory/listing pages only (no phone confirmed for
  Arcadian or either mall; phone/website left `null`). Re-verify before
  promoting these in any featured list.
- **Poet Heritage Restaurant (Lahore):** verified (Minar-e-Pakistan, Greater
  Iqbal Park, +92 42 111 117 638, poetrestaurant.com) but **excluded** from the
  seed because Wanderlog flags it "Temporarily Closed".
- **Chaaye Khana:** the seeded branch is F-7 Markaz. Phone +92 329 1315050 is
  from the official site; an alternate +92 51 5147185 appears on food-book.app.
- **Avari Hotel Lahore:** website left `null` (avari.com was not verified as
  a live URL for this property). **Emporium / Packages Mall (Lahore):**
  websites left `null` (no official site URL verified).
- All businesses: `coverImage: null` (pages use category placeholders),
  `priceRange: null` (no verified published range), `addedDate: 2026-11-30`.

## Reviews by business (41 total)

| Business | Reviews | Source page |
|---|---|---|
| Monal Restaurant (Islamabad) | 4 — Muhammad R 4, Hassan M 5, Zain R 5, ALI T 5 | https://wanderlog.com/place/details/68344 |
| Savour Foods (Islamabad) | 5 — Zia G 5, ThinkOcean 4, Zeee Z 4, Abdullah I 5, Faizan Q 5 | https://wanderlog.com/place/details/2674211/savour-foods-islamabad |
| Kolachi Restaurant (Karachi) | 5 — Wahaj K 5, Aquil S 5, Salman H 4, Ezekiel 5 (real date 2026-05-29), Vagabond S 5 | https://wanderlog.com/place/details/8052270 |
| Cooco's Den (Lahore) | 5 — Dr. Y 5, Mrs W 1, Ahsan S 1, Azwer A 4, Annie P 5 | https://wanderlog.com/place/details/2670136/coocos-den |
| Salt'n Pepper Village (Lahore) | 3 — Umar B 5, Mian J 5, FARAZ A 4 | https://wanderlog.com/place/details/2670162 |
| Xander's (Karachi) | 4 — Muqadus M 5, Tasneem T 4, Aamir A 3, Muhammad H 5 | https://wanderlog.com/place/details/2847380 |
| Phajja Siri Paye (Lahore) | 5 — Imran N 5, Mudassir N 2, Ali N 4, Saqib S 4, Nabeel685 4 | https://wanderlog.com/place/details/4085705 |
| Haveli Restaurant (Lahore) | 5 — SB 5, Muhammad S 4, Rizwan G 5, Salma M 5, Azeem B 4 | https://wanderlog.com/place/details/2670137/haveli-restaurant |
| Spice Bazaar (Lahore) | 5 — Mudassar R 5, Damien S 3, Asif I 1, Waseem T 5, Fahad A 1 | https://wanderlog.com/place/details/2084163/spice-bazaar |

9 businesses have ≥3 reviews (the min-3 rule for best-of pages). The other 41
businesses have 0 reviews — no public individual reviews with a verifiable
rating could be accessed for them (see "How the reviews were sourced" above).
**Review total shortfall:** the target was ~80–120 reviews across 15–20
businesses. Only 41 reviews across 9 businesses were obtainable, because (a)
many Wanderlog pages expose only an aggregate rating, no individual reviews;
(b) TripAdvisor text fetch shows no numeric ratings; (c) Google Maps pages are
not fetchable as text. No review was invented to close the gap — the daily-add
pipeline should grow this count from real public reviews.

## Professionals (27)

### Doctors (18)

| Name | Specialty | City | Institution | Source URL |
|---|---|---|---|---|
| Jamshed Ali | Cardiologist | Karachi | Aga Khan University Hospital | https://hospitals.aku.edu/pakistan/doctor/dd7a3b14-0a96-4ddc-acd5-b576a2ed79ea |
| Ghulam Hussain Soomro | Cardiologist | Karachi | Aga Khan University Hospital | https://hospitals.aku.edu/pakistan/doctor/58ce5116-f4c3-41c1-b923-a8272cd2a9a2 |
| Zainab Samad | Cardiologist | Karachi | Aga Khan University Hospital | https://hospitals.aku.edu/pakistan/doctor/73a18f7c-4553-4eab-adf9-c76d28119476 |
| Javed Majid Tai | Cardiologist | Karachi | Aga Khan University Hospital | https://hospitals.aku.edu/pakistan/doctor/bfd9908f-fd53-4203-8b5d-9a764f207bcf |
| M Kamran Siddique | Oncologist | Lahore | Shaukat Khanum Memorial Cancer Hospital & Research Centre | https://oladoc.com/pakistan/lahore/h/shaukat-khanum-cancer-hospital/1/s/oncologist |
| Umm e Kalsoom | Oncologist | Lahore | Shaukat Khanum Memorial Cancer Hospital & Research Centre | https://oladoc.com/pakistan/lahore/h/shaukat-khanum-cancer-hospital/1/s/oncologist |
| Arif Jamshed | Oncologist | Lahore | Shaukat Khanum Memorial Cancer Hospital & Research Centre | https://oladoc.com/pakistan/lahore/h/shaukat-khanum-cancer-hospital/1/s/oncologist |
| Amina I. Khan | Oncologist | Lahore | Shaukat Khanum Memorial Cancer Hospital & Research Centre | https://oladoc.com/pakistan/lahore/h/shaukat-khanum-cancer-hospital/1/s/oncologist |
| Tahira Yasmeen | Oncologist | Lahore | Shaukat Khanum Memorial Cancer Hospital & Research Centre | https://oladoc.com/pakistan/lahore/h/shaukat-khanum-cancer-hospital/1/s/oncologist |
| Tabinda Sadaf | Oncologist | Lahore | Shaukat Khanum Memorial Cancer Hospital & Research Centre | https://oladoc.com/pakistan/lahore/h/shaukat-khanum-cancer-hospital/1/s/oncologist |
| Habib Ur Rehman | Cardiologist | Islamabad | Shifa International Hospital | https://Health.Hamariweb.com/articles/top-7-cardiologists-in-islamabad |
| Mohammad Asad A. Saleem | Cardiologist | Islamabad | Shifa International Hospital | https://Health.Hamariweb.com/articles/top-7-cardiologists-in-islamabad |
| Muhammad Abdul Azim | Cardiologist | Islamabad | Shifa International Hospital | https://Health.Hamariweb.com/articles/top-7-cardiologists-in-islamabad |
| Maria Syed | Dermatologist | Islamabad | Shifa International Hospital | https://health.hamariweb.com/islamabad/hospitals/shifa-international-hospital_hos49 |
| Mohammad Zafar Rabbani | ENT Surgeon | Islamabad | Shifa International Hospital | https://health.hamariweb.com/islamabad/hospitals/shifa-international-hospital_hos49 |
| Adnan Mehmood | Dermatologist | Lahore | Punjab Medical Centre | https://oladoc.com/pakistan/lahore/dr/dermatologist/adnan-mehmood/15522 |
| Quratul Ain Sajida | Dermatologist | Lahore | Doctors Hospital | https://oladoc.com/pakistan/lahore/dr/dermatologist/quratulain-sajida/1145 |
| Samina Kausar | Dermatologist | Lahore | Hameed Latif Hospital | https://oladoc.com/pakistan/lahore/dr/dermatologist/samina-kausar/14470 |

Note: no doctor phone numbers are published on the source pages (Oladoc's
042-38900939 is Oladoc's booking line, not the doctors'), so `phone` is `null`
for all doctors.

### Lawyers (6)

| Name | Practice area | City | Firm | Source URL |
|---|---|---|---|---|
| Bilal Shaukat | Corporate Law | Karachi | RIAA Barker Gillette | https://chambers.com/law-firm/riaa-barker-gillette-global-2:3042 |
| Hasnain Naqvee | Corporate Law | Lahore | RIAA Barker Gillette | https://chambers.com/law-firm/riaa-barker-gillette-global-2:3042 |
| Yousaf Khosa | Corporate Law | Islamabad | RIAA Barker Gillette | https://chambers.com/law-firm/riaa-barker-gillette-global-2:3042 |
| Nadir Altaf | Corporate Law | Islamabad | RIAA Barker Gillette | https://chambers.com/law-firm/riaa-barker-gillette-global-2:3042 |
| Mayhar Kazi | Civil Litigation | Karachi | RIAA Barker Gillette | https://chambers.com/law-firm/riaa-barker-gillette-global-2:3042 |
| Shahmeer N. Arshad | Corporate Law | Lahore | RIAA Barker Gillette | https://chambers.com/law-firm/riaa-barker-gillette-global-2:3042 |

Phones are the firm's published office numbers by city (Karachi +92 21 35836308,
Lahore +92 42 37881402, Islamabad +92 51 2806321).

### Tutors (3)

| Name | Subject | City | Platform | Source URL |
|---|---|---|---|---|
| Aimen | Mathematics | Lahore | Superprof | https://www.superprof.com/mphil-tutor-with-years-experience-teaching-chemistry-physics-maths-for-igcse-gcse-levels-mdcat.html |
| Ismail Kasuri | Mathematics | Lahore | Superprof | https://www.superprof.pk/pure-further-advance-math-physics-uni-years-experience-and-certified-cambridge-school-teacher-tutor-cie-gcse.html |
| Asma | Physics | Lahore | Superprof | https://www.superprof.pk/experienced-physics-graduate-with-years-teaching-and-school-leadership-experience-offers-personalized-online-physics-lessons.html |

No tutor phone numbers are published on the source pages, so `phone` is `null`
for all tutors. Only 3 tutors (not the 4–6 target) could be verified from
public Superprof listings in this pass.

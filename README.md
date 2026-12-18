# My House Check

An Android app for a pre-offer check of a house you might buy. Enter only the house number (or name) and the postcode. The app finds the street from the official records, searches the web for the advert, reads the estate agent's own page for the photos and floor plan, and:

1. checks free official data about the house and its surroundings, and
2. sends it to an AI, which writes a report with the **pros and cons first**, then the detail. Facts only: the report gives no valuation or price estimate.

Two AIs can write the report, chosen in Settings:

- **Google Gemini (free)**: the default, for testing and the free version. Free key, no card, a limited number of reports a day.
- **Claude (paid)**: for the paid version.

While a check runs, the app shows a completion percentage (the AI's answer is streamed, so the writing part follows how much has arrived). The check carries on with the app in the background or the phone locked, with a progress notification and a "Report ready" notification that opens the report.

The report (on screen and as a PDF) shows the house photo at the top, the floor plan in the layout section and the EPC in the energy section. The PDF ends with "What the app found": the sales, planning applications, designations, flood and landfill data behind the report.

The report follows a structured pre-offer assessment: sale and listing history, layout and floor plan (room table, bedroom sizes against the national space standard), energy and construction (each EPC element rated good or bad, running costs, improvements), planning at the house (all years), in the postcode (5 years) and larger schemes, restrictions on changes (Article 4, permitted development removed, conditions), flood risk, ground and environment, designations, crime, schools, broadband and 4G/5G, running costs and insurance, and market evidence. It ends with questions for the agent, solicitor and surveyor, and a "still needed" list.

## Install (test version)

1. On your Android phone, open https://github.com/BDS2929/House-check-app-and/releases/tag/latest
2. Tap **my-house-check.apk** under **Assets**, then open the download.
3. If Android asks, allow installs from your browser.

The test version is called **My House dev** on the phone. Each time it opens it checks GitHub for a newer build and offers it.

**Signing key.** Up to build 58 the app (uk.myhousecheck.dev) was signed with a key whose file and password were public in this repository, so anyone could sign an app as this one. Play Protect then blocked even builds that had installed before. Since then the test version is **uk.myhousecheck.home**, signed with a new key that only GitHub can read: the repository holds it encrypted (`app/signing.p12.enc`), and the build decrypts it with the `SIGNING_PASSWORD` secret (Settings > Secrets and variables > Actions). The first build with that secret makes the key. Never put the password in the repository.

Play Protect blocked builds 37 to 44 as harmful. The app is back to build 31, the last that installed without a warning: the "latest" release is build 31's own file, restored byte for byte. Android cannot install an older build over a newer one, so uninstall My House dev (and My House Check, builds 43 and 44) first. The features added in builds 37 to 43 are kept on the `later-features` branch.

## Set up

- **Google Gemini key** (free, for the report): create one at https://aistudio.google.com/apikey and paste it into the app's Settings.
- **Claude API key** (paid, optional): create one at https://platform.claude.com/settings/keys after adding credit at https://platform.claude.com/settings/billing, then choose Claude in Settings.
- Without a key the app still collects the data, and you can write the report later.
- **What you are looking for** (optional, in Settings): your brief, so each house is checked against it.

### Google Maps key (optional, for the flood map)

The report can show the official flood layers (Environment Agency, Natural Resources Wales or SEPA) over Google Maps, with the house and 50 m and 150 m rings, and the PDF gets the same map as a picture.

1. Create a key at [Credentials](https://console.cloud.google.com/apis/credentials) in Google Cloud.
2. Turn on [Maps JavaScript API](https://console.cloud.google.com/apis/library/maps-backend.googleapis.com) (the map on screen) and [Maps Static API](https://console.cloud.google.com/apis/library/static-maps-backend.googleapis.com) (the map in the PDF).
3. If the key has API restrictions, tick both. If it has a website restriction, include `https://appassets.androidplatform.net/*`. A key restricted to Android apps will not work.
4. Paste it in the app: Settings → Google Maps key.

Without the key the app still checks flood risk and puts the plain EA flood maps in the PDF.

### Ofcom keys (optional, for broadband and 4G/5G)

1. Sign up at [api.ofcom.org.uk](https://api.ofcom.org.uk/).
2. Under **Products**, subscribe to **Broadband Coverage** and to **Mobile Coverage**. Ofcom approves each subscription.
3. Copy each product's **Primary key** from your profile into Settings → Ofcom keys (one key per product).

### Schools data

The schools list for the whole UK is built once a month by `.github/workflows/schools.yml` and published on the `data` branch (`schools/<cell>.json`): England and Wales from the Department for Education's Get Information about Schools, with Ofsted grades from Ofsted's monthly management information; Scotland from the Scottish Government's School Roll and Locations; Northern Ireland from the Department of Education's School Locations (OpenDataNI; the open file dates from 2016). The same job builds `counciltax.json`: each council's Band D council tax for the current year from the official tables (England: Council Tax levels set by local authorities, Table 9 area Band D; Wales: Council Tax levels; Scotland: Band D council tax by council). The app multiplies Band D by the legal ratio for the house's band. Run it by hand from the Actions tab (Public data → Run workflow) to refresh it.

## Across the UK

The app works for any UK postcode. It reads the nation from the postcode and uses that nation's own official data. Where a nation has no open data for a check, the report says so and links to the official place to look, rather than showing nothing or another nation's data.

| Check | England | Wales | Scotland | Northern Ireland |
|---|---|---|---|---|
| Sale history | HM Land Registry | HM Land Registry | No open data: web search for past prices; Registers of Scotland | No open data: web search for past prices |
| EPC | EPC API | EPC API | Link to the Scottish EPC register | Link to the NI EPC register |
| Planning applications | PlanIt | PlanIt | PlanIt | PlanIt |
| Designations | planning.data.gov.uk | Link to Cadw | Link to Historic Environment Scotland | Link to the Department for Communities |
| Flood risk and map | Environment Agency | Natural Resources Wales (FRAW) | SEPA flood maps | Not open data: link to Flood Maps NI |
| Historic landfill | Environment Agency | Natural Resources Wales | Link | Link |
| Crime | police.uk | police.uk | Not published by street: link | police.uk |
| Schools | GIAS, Ofsted grades | GIAS (Estyn links) | Scottish Government school list | Department of Education school list |
| Broadband, 4G/5G | Ofcom | Ofcom | Ofcom | Ofcom |
| Advert | Web search | Web search | Web search | Web search |
| Council tax | Band from the advert, the buyer or the web search; council's Band D × band ratio | Same, bands A to I | Same, Scottish ratios | Domestic rates: link to the LPS valuation search |

## Where the data comes from

| Check | Source | Licence |
|---|---|---|
| Postcode position, parish, council | postcodes.io (ONS / OS data) | Open Government Licence |
| Sale history: every sale of the house, the rest of the postcode for 10 years, nearby sales (3 years, about 800 m) | HM Land Registry Price Paid Data (SPARQL) | Open Government Licence; attribution required |
| Planning applications: the house (all years), the postcode (5 years), larger schemes (any age close by; 2 km, 8 years). Searched by coordinates, so new postcodes work | PlanIt (planit.org.uk), from council registers | See planit.org.uk; rate limited |
| Crime within 500 m, last 12 months | police.uk street-level data | Open Government Licence |
| Schools within 5 km with Ofsted grades | Department for Education, Get Information about Schools | Open Government Licence |
| Broadband speeds and 4G/5G coverage (with free keys) | Ofcom Connected Nations API | Ofcom API terms of use |
| The advert, asking price and council tax band | Tavily web search (free key: 1,000 searches a month, no card; 3 or 4 per check), read by the user's Gemini model. Without that key: Gemini with Google Search, which Google only gives free on the 2.5 models | Search results; confirm on the advert and the official band search |
| Council tax for each band | Official Band D tables (MHCLG, Welsh Government, Scottish Government), built monthly | Open Government Licence |
| Council tax band lookup by hand | VOA (England and Wales), Scottish Assessors, Chimnie (links only: Chimnie's terms forbid automated collection) | – |
| Photos, floor plan, price, description | The estate agent's own advert page (read once during the check), or the advert the buyer opens in the app's browser | The agent's content: for the buyer's own use |
| Insurance average | Association of British Insurers, Property Insurance Premium Tracker (Q3 2026) | Quoted figure |
| Conservation areas, listed buildings, Article 4, TPOs, green belt, flood zones and more | planning.data.gov.uk | Open Government Licence |
| Flood risk from rivers and the sea, and from surface water, at the house and within 150 m | Environment Agency NaFRA maps (WMS) | © Environment Agency |
| Flood warning and alert areas within 1.5 km | Environment Agency flood monitoring API | Open Government Licence |
| Historic landfill within 1 km | Environment Agency historic landfill (OGC API) | Environment Agency Conditional Licence |
| EPC (with a free key) | Get energy performance of buildings data API (MHCLG) | OGL, except where stated (check address data terms before public use) |
| Listing, floor plan, EPC, council register pages | The buyer's own screenshots | – |

Rightmove, Zoopla and the other portals are never contacted by the app automatically: their terms do not allow automated access. The web search finds their adverts from Google's results; the buyer opens one in the app's browser and taps **Take photos, floor plan and price from this advert**. When the search also finds the advert on the estate agent's own website, the check reads that one page itself. Screenshots can still be added from the phone or shared into the app.

With a free key from the government's Get energy performance of buildings data service (GOV.UK One Login, then My account), the app looks up the house's EPC itself: rating, score, potential, floor area, every rated part, the insulation of walls, roof, floor and windows, the heating demand that insulation would save, and every recommended improvement with its cost, saving and the rating after it, with an EPC chart in the report and the PDF.

The report and the PDF say "public data" rather than naming the services. The attribution lines the licences require (Land Registry, Environment Agency, Natural Resources Wales, SEPA, Google) appear once, in small print at the end.

## Before going public

- Google Maps: check Google Maps Platform terms for keeping static map images in saved PDFs, and show the Google attribution (the app does). Each map load and static map counts against the key's free monthly allowance.

- Move the AI keys to a small server, so users don't need their own and each report can be paid for (Google Play Billing).
- Google's Gemini API terms allow only its paid service for apps offered to users in the UK, the EEA or Switzerland, so the public free version needs paid Gemini (cheap Flash models) or another provider.
- Check the licences for paid use: Environment Agency conditional licence (historic landfill), PlanIt's terms and rate limits, the EPC data licence, Ofcom's API terms, and Google's terms for Grounding with Google Search (its search suggestions must be shown with the results; the app shows them).
- Tavily: check its terms and pricing for a public app (one shared key on a server, or each user's own free key).
- Reading estate agents' own pages: check each large agent's website terms before going public, and keep it to one page per check.
- Keep the disclaimer on the welcome screen and in the PDF.

## Development

- `app/src/main/assets/`: the app (HTML and JavaScript). `checks.js` gathers the data, `ai.js` builds the Claude request and reads the report, `pdf.js` writes the PDF, `app.js` runs the screens.
- `app/src/main/java/`: the Android shell (web screen, web requests, files, sharing, PDF saving, self-update).
- Tests: `node --test tests/*.test.js`. GitHub Actions runs them, builds the APK and the Play bundle, and publishes them as the `latest` release.

## Area data (built monthly into the data branch)

`scripts/build_area.py`, run by the same monthly job (Actions › Public data › Run workflow; `area` or `area:pop crime` to run only some parts):

| File | What | Source (Open Government Licence) |
|---|---|---|
| `pop/<district>.json` | Usual residents of each postcode | ONS Census 2021, Nomis P001 |
| `crime_rates.json` | Crimes per 1,000 residents (excluding fraud) by police force area, by district (community safety partnership) and England and Wales | ONS police recorded crime tables |
| `voa/<council code>.json` | Homes by council tax band and property type in each neighbourhood (LSOA) | VOA Council Tax stock of properties, CTSOP3.1 |
| `broadband/<district>.json` | Share of homes per postcode for each broadband speed | Ofcom Connected Nations (Ofcom's site refuses automated downloads, so this part is empty: broadband needs the free Ofcom key) |

The crime rate near a house counts residents in the postcodes within 500 m (fewer metres when 100 postcodes are reached first) and the street-level crimes over the same distance, not counting anti-social behaviour.
The likely council tax band is the commonest band for homes of the same type in the house's neighbourhood, shown as an estimate until the band is known.

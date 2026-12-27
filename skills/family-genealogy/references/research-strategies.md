# Archival Research & Enrichment Methodology Handbook

A reusable, museum-grade field guide to deep archival discovery, open historical APIs, local paleography, and multi-model wave orchestration. Grounded in empirical evidence from a 48-wave (440-technique) multi-country genealogy research marathon across Dutch, Frisian, German, Swiss, French, and Scottish lineages.

> **Scope & Privacy.** All examples are anonymized or drawn from pre-1925 public historical record classes. Never query external archives for living individuals, never expose living-person PII (addresses, phone numbers, private remarks, unredacted household cards naming living children) in prompts, logs, or outputs, and never bypass access controls, CAPTCHAs, or proof-of-work gates.

---

## 0. Ground Rules & Epistemic Standards

Apply these seven rules across every strategy and wave:

1. **An index is a finding aid; the scan is the evidence.** Tag every claim as *scan inspected*, *index only*, *OCR only*, or *secondary*. Indexes regularly misread maiden names, swap birth and baptism dates, and mislabel guardians as orphans.
2. **A zero result means nothing until a control query succeeds.** Before recording "not found", run the same endpoint and filter shape against a record known to exist. Broken filters (for example combining a surname, year range, and source type, or filtering `dt.type="Staatsblad"` when records use `type=AMvB`) silently return zero.
3. **Record four search outcomes, not two:** `complete`, `partial` (hit page/budget cap), `deferred` (rate-limited `429` or transient `503`), and `blocked` (`403`, WAF, CAPTCHA, Anubis/Turnstile). Never treat `deferred` or `blocked` as negative evidence.
4. **Same name and same place do not prove kinship.** Require at least **two independent identifiers** (spouse, both parents, exact age/birthdate, street address, occupation, or signature) before wiring a person or parent link into the tree. Keep plausible but unproven matches in an open leads list with empty parent fields.
5. **Respect access controls and robots policies.** On `429`, persist a shared `notBefore` honoring the full `Retry-After` window and pivot immediately. On `403`, WAF, or proof-of-work challenges, stop automation and switch to a published edition, a permitted manual visit, or an archival request.
6. **Cite the original holding institution, never an aggregator.** Record custodian, fonds (*toegang*), inventory number, folio/deed number, date, and institutional permalink. Keep aggregator keys (e.g., OpenArchieven code + identifier) strictly as private discovery metadata.
7. **Prevent upward epistemic drift.** "Probable, index only" in a wave report easily mutates into "proven" in a summary or biography. Carry evidence tags through every merge and verify final narratives against primary reports.

---

## 1. Open Archival & Press API Taxonomy ("Zero-429" Operating Ecosystem)

"Zero-429" is an operating goal achieved by polite pacing, single-queue serialization per host, local raw-byte caching, and immediate pivoting when a national portal throttles.

### Common Request & Caching Discipline
- **Pacing & queueing:** Default to 1 outstanding request per service across the entire project, spaced `1–2 s` apart (`2–5 s` for large scans or national-library endpoints). Share one rate-limiter across host aliases.
- **Encoding:** Pass every parameter separately to a URL encoder once; escape search-language literals (CQL/Solr) before URL-encoding. Preserve leading zeros, diacritics, case-sensitive IDs, and repeated parameters (`fl[]`).
- **Provenance logging:** Persist query, UTC timestamp, HTTP status, effective URL, cursor, reported total, inspected count, record ID, custodian, reference, leaf/page, rights, and file SHA-256. Redact any API keys or signed query strings before saving.
- **Validation on HTTP 200:** Always verify content type, XML/JSON diagnostics, and expected record fields — many archives return `200 OK` with an empty JavaScript shell, search form, or placeholder graphic.

### 1.1 OpenArchieven 1.1 API → Holding Institution Resolution
Use **one surname (or spelling variant) + one archive code** per query; filter spouse, town, occupation, and date windows locally. Putting two surnames or a city name inside `name=` drops recall. Note the parameter name shift between `search.json` (`archive_code=`) and `show.json` (`archive=`).

```text
GET https://api.openarch.nl/1.1/stats/archives.json?lang=nl
GET https://api.openarch.nl/1.1/records/search.json?name={surname}&archive_code={code}&lang=nl&number_show=100&start=0
GET https://api.openarch.nl/1.1/records/show.json?archive={code}&identifier={record_id}&lang=nl
```

- **Pagination & deduplication:** `number_show` max is `100` (default `10`). Always compare `response.number_found` against fetched rows and advance `start` by the **raw returned row count before deduplicating** by `(archive_code, identifier)` so multi-person hits on the same act are fetched once.
- **Archive codes:** Verify against `stats/archives.json` (e.g., `hga` Den Haag, `saa` Amsterdam, `srt` Rotterdam, `nha` Noord-Holland, `gld` Gelderland, `hua` Utrecht, `frl` AlleFriezen/Tresoar, `rad` Dordrecht, `hco` Collectie Overijssel, `haw` Westland, `bhi` BHIC Brabant). Codes are not always obvious (e.g., Nationaal Archief uses `ghn`, not `na`).
- **A2A JSON parsing:** Normalize singletons to arrays (`Person`, `Event`, `RelationEP`, `Source`). Join `Person.@pid` and `Event.@eid` through `RelationEP.PersonKeyRef` / `EventKeyRef` and read `RelationType`. Never assign parents by array position.
- **Resolving to the holding institution:** Prefer `Source.SourceDigitalOriginal` for the persistent record link and keep `SourceAvailableScans.Scan[].UriViewer` / `Uri` separate. When `SourceDigitalOriginal` is absent, test only verified institutional templates (where `{compact}` is the GUID stripped of hyphens/braces) and confirm the destination actually displays the cited act:

| Archive Code | Institutional Permalink Pattern |
|---|---|
| `hga` / `nha` / `srt` | `https://hdl.handle.net/21.12124/{compact}` · `21.12102/{compact}` · `21.12133/{compact}` |
| `gld` | `https://permalink.geldersarchief.nl/{compact}` |
| `hua` | `https://hetutrechtsarchief.nl/collectie/{compact}` |
| `saa` | `https://archief.amsterdam/indexen/deeds/{id}` |
| `haw` | `https://historischarchiefwestland-bronnen.nl/voorouders/deeds/{id}` |

- **Label hygiene:** Strip `(via OpenArchieven)` and domain variants from `repository` labels; if that leaves an empty or generic string, resolve the true custodian from `SourceReference` before accepting the record.

### 1.2 KB Delpher JSRU & `resolver.kb.nl` (Articles + Full Books)
```text
GET https://jsru.kb.nl/sru/sru?operation=explain&version=1.2
GET https://jsru.kb.nl/sru/sru?operation=searchRetrieve&version=1.2&x-collection=DDD_artikel&startRecord=1&maximumRecords=8&query={CQL}
GET https://resolver.kb.nl/resolve?urn={URN}
```

- **SRU parsing:** Disable external XML entities, bind `srw` to `http://www.loc.gov/zing/srw/`, inspect diagnostics first, and advance via `nextRecordPosition` (or `startRecord + actual_count`).
- **Articles vs pages:** Article URNs end in `:mpeg21:a{digits}` (append `:ocr` once for verbatim OCR); page URNs end in `:p{digits}` and are required to verify column layout and adjacent notices.
- **Full-book DIDL OCR:** Resolve `https://resolver.kb.nl/resolve?urn={book_urn}:mpeg21` (do **not** append `:didl`, which returns 404). Walk `Item/Component/Resource` in manifest order to collect `{book_urn}:{NNNNN}:ocr` alongside `:alto` and `:image` siblings. Never synthesize continuous page ranges; log expected, retrieved, blank, and unreadable pages.
- **The 429 trap & immediate pivot:** Parallel bursts (even 8 simultaneous calls) trigger HTTP `429` with `Retry-After` delays of `2,500–3,300 s` (42–55 minutes) — longer than an entire worker run. Persist the cursor, honor `notBefore`, and pivot immediately to regional newspaper banks, DDB, parliamentary SRU, or local scan paleography.

### 1.3 Regional Dutch Newspaper Banks & Crop URLs
Regional newspaper banks frequently hold small-town notices, local council minutes, shipping lists, and jubilees missing from national portals:

| Host | Example Issue Route | High-Yield Scope |
|---|---|---|
| `nha.courant.nu` | `/issue/WBH/1878-08-23/edition/null/page/1` | Haarlem, Kennemerland, coastal trades |
| `leiden.courant.nu` | `/issue/NLC/1931-11-20/edition/0/page/7` | Leiden, academic & Zuid-Holland press |
| `schiedam.courant.nu` | `/issue/RD/1966-09-03/edition/0/page/2` | Schiedam, Maas/Rotterdam shipping & civic life |
| `kranten.archiefalkmaar.nl` | `/issue/ACO/1845-10-20/edition/null/page/2` | Alkmaar, Noordhollandsch Kanaal shipping |
| `archiefeemland.courant.nu` | `/issue/DEB/1907-09-21/edition/0/page/3` | Amersfoort & Eemland notices |
| `dekrantvantoen.nl` | Manual public viewer (`robots.txt` disallows automated search) | *Leeuwarder Courant*, Friesland/Groningen/Drenthe |

- **Access check first:** Regional viewer hosts may return `403` on automated/robots checks (`dekrantvantoen.nl` explicitly disallows automated search in `robots.txt`). Respect those boundaries; use permitted manual viewing or authorized exports when automation is blocked.
- **Preserving crops:** Keep literal `null` or `0` edition segments verbatim. When using a permitted viewer crop or IIIF region (`{service}/{x},{y},{w},{h}/{w},/0/default.jpg`) or local Pillow crop, **always retain the uncut full page and column masthead** alongside the clipping. A crop is a derivative, not an independent source.

### 1.4 DDB *Deutsches Zeitungsportal* & METS XML Inner-Page Extraction (`zeitpunkt.nrw`)
**The Front-Page Masthead Trap:** The DDB newspaper API returns a `thumbnail` field that consistently points to **page 1 (the front-page masthead)** — NOT the inner page where the search match occurred. Never download the DDB thumbnail as proof of an inner-page notice!

1. **Search the DDB Solr index:**
   ```text
   GET https://api.deutsche-digitale-bibliothek.de/search/index/newspaper-issues/select?wt=json&q=plainpagefulltext:"{term1}"+AND+plainpagefulltext:"{term2}"&rows=10&start=0
   ```
   Replay an exact hit with `q=id:"{complete_DDB_FULLTEXT_id}"`. Retain `paper_title`, `publication_date`, `zdb_id`, `provider`, `pagenumber`, `pagename`, `plainpagefulltext`, and `preview_reference` (which points to ALTO XML). Note: direct DDB item-source routes can return `403`; resolve via the holding library instead.
2. **Fetch the issue METS XML from the holding library (`zeitpunkt.nrw`):**
   ```text
   GET https://zeitpunkt.nrw/oai?verb=GetRecord&metadataPrefix=mets&identifier={issue_id}
   ```
   (Or discover the METS link via `seeAlso` in `https://zeitpunkt.nrw/i3f/v20/{issue_id}/manifest`.)
3. **Join ALTO + Image on the exact physical division:**
   - Bind `mets` (`http://www.loc.gov/METS/`) and `xlink` (`http://www.w3.org/1999/xlink`).
   - Index `mets:fileSec/mets:fileGrp/mets:file` by `@ID`, capturing `@USE` and `mets:FLocat/@xlink:href`.
   - Walk `mets:structMap[@TYPE="PHYSICAL"]` page divisions (`div`), joining each division's `fptr/@FILEID` to the file map.
   - Match the ALTO ID or verify the target phrase inside the candidate page's ALTO `String/@CONTENT` (checking Fraktur OCR variants and hyphenation).
4. **Extract the exact inner page:** Use the `IMG_DEFAULT` / `IMG_MAX` file from that **same physical division** (or its IIIF service `https://zeitpunkt.nrw/i3f/v20/{page_id}/full/2000,/0/default.jpg`) and cite the exact viewer permalink `https://zeitpunkt.nrw/{library}/periodical/pageview/{page_id}` (preserving the true library code such as `ulbd`, `ulbbn`, `ulbms`). Never guess page IDs by adding an offset to the issue ID.

### 1.5 Memorix, RCE & IIIF
- **Mediabank API:** `https://webservices.memorix.nl/mediabank/media?q={term}&format=json&rows=10` (requires an authorized tenant `apiKey` where enforced; never scrape keys from viewer code or log credentialed URLs). Always distinguish record UUID from asset UUID, and verify province/street for identically named towns.
- **Direct RCE assets:** `https://images.memorix.nl/rce/thumb/1600x1600/{asset_uuid}.jpg` and `/download/fullsize/{asset_uuid}.jpg` (cite the RCE catalogue permalink and check reuse rights separately).
- **IIIF manifests:** Presentation 2 follows `sequences[].canvases[].images[].resource`; Presentation 3 follows `items[] → items[] → items[].body`. Inspect `{service}/info.json` before requesting `{service}/{region}/{size}/{rotation}/{quality}.{format}` (Image 2 uses `full`, Image 3 uses `max`). Rescale ALTO bounding boxes to native image dimensions before cropping.

### 1.6 Parliamentary & Government SRU (`repository.overheid.nl/sru`)
```text
GET https://repository.overheid.nl/sru?operation=searchRetrieve&version=1.2&startRecord=1&maximumRecords=10&query={CQL}
```
- **Staten-Generaal Digitaal (1815–1995):** `c.product-area==sgd AND cql.textAndIndexes="{term}"` (narrow with `AND dt.type="Handelingen"` or `dt.type="Kamerstuk"` after verifying vocabulary).
- **Official publications & *Staatsblad*:** `c.product-area==officielepublicaties AND dt.identifier=stb-*` (avoid `dt.type="Staatsblad"`, which returns zero because records often carry `type=AMvB`).
- **Evidence extraction:** Capture `identifier`, `title`, `vergaderjaar`, `dossiernummer`, `ondernummer`, `startpagina`, `eindpagina`, and `preferredUrl`. Follow advertised PDF/manifest URLs in `enrichedData`/`itemUrl` rather than coordinate-only XML files. Note that a parliamentary proposal or tender bill does not by itself prove a contract was awarded.

### 1.7 Linked Data, Museum Catalogues & International Open APIs
- **RKD Knowledge Graph (SPARQL):** `https://data.rkd.nl/sparql` can return `404`; query the Triply endpoint with `Accept: application/sparql-results+json`:
  ```text
  https://api.rkd.triply.cc/datasets/rkd/RKD-Knowledge-Graph/services/SPARQL/sparql
  ```
  Start from a known `/artists/`, `/archives/`, `/collections/`, or `/images/` URI to discover predicates, paginate with `ORDER BY` + `LIMIT`/`OFFSET`, and verify the exact role (lender, dealer, restorer, owner).
- **Rijksmuseum:** `https://data.rijksmuseum.nl/search/collection?objectNumber={inv}` (paginate via `next.id` verbatim including `pageToken`; resolve persistent IDs for provenance and acquisition notes; excludes library/archival records).
- **Rijksmuseum van Oudheden (RMO):** Use the official `https://www.rmo.nl/collectie/collectiezoeker/` (legacy `collectie.rmo.nl` may fail DNS); cite printed catalogue volume, page, entry, and inventory number.
- **Heidelberg Digital Library (`digi.ub.uni-heidelberg.de`):** Auction and art journals (*Der Cicerone*, *Kunst und Künstler*) expose IIIF manifests at `https://digi.ub.uni-heidelberg.de/diglit/iiif/{volume}/manifest.json` plus `seeAlso`/OCR links; cite DOI, sale date, lot, and plate.
- **Internet Archive:** Metadata search via `https://archive.org/advancedsearch.php?q={query}&fl[]=identifier&fl[]=title&sort[]=identifier+asc&rows=25&page=1&output=json` (split large queries by year). For full-text inside a book, read `https://archive.org/metadata/{id}` → locate public `_djvu.txt` / `_djvu.xml` via `https://archive.org/download/{id}/{file}` and verify on `https://archive.org/details/{id}/page/n{leaf}`.
- **UK National Archives Discovery:** Documented route is `https://discovery.nationalarchives.gov.uk/API/search/v1/records?sps.searchQuery={term}&sps.page=1&sps.resultsPageSize=15` (revalidate before batching; returns `503` during outages; partition before the 10,000-result window). A catalogue hit gives a file reference, not the document's contents.
- **The Gazette (UK):** `https://www.thegazette.co.uk/all-notices/notice/data.json?text={phrase}&results-page=1&results-page-size=10`; follow `@rel=next` and search both company and personal names for consular posts, insolvencies, and dissolved partnerships.
- **Wikimedia Commons:** `https://commons.wikimedia.org/w/api.php?action=query&format=json&generator=search&gsrnamespace=6&gsrsearch={place}&gsrlimit=6&prop=imageinfo&iiprop=url|size|mime|extmetadata&iiurlwidth=1200`. Replay all `continue` tokens, verify date/creator/licence on the file page, and label post-lifetime views explicitly as historical context.

### 1.8 Ethical Access-Barrier & False-Success Playbook

| Barrier / Signal | Required Action (Never Bypass) |
|---|---|
| *Epidat* / Steinheim Anubis PoW, Cloudflare Turnstile, CAPTCHA, WAF | Stop automation immediately. Log community/query as `blocked`. Pivot to published scholarly monographs (e.g., LWL *Historische Kommission* PDFs), printed cemetery inventories, or a manual browser visit. |
| HLS / DHS / DSS `403` | Leave unread; pivot to cantonal catalogues, digitized reference books, or manual reading. |
| `proxy.archieven.nl` / `opendata.archieven.nl` `403` | Retain index metadata and archival reference; locate an independent institutional viewer or request the scan normally. |
| Municipal viewer returns `200 OK` with JS shell or generic landing page (e.g., RAD) | Label `index only` until the actual act number, date, and names are verified in a permitted viewer. |
| *"Digitalisering volgt nog"*, login card, or stock graphic | Reject the downloaded file regardless of valid JPEG/PNG headers or file size; mark scan unavailable. |

---

## 2. Deep Archival Discovery & Enrichment Methods

### 2.1 Private Dossier Archaeology & Full-Corpus Native OCR / Audio Transcription
Most family archives have been *stored* but never *read in full* — 80–90% of family PDFs are pure image scans where `pdftotext` returns zero bytes.
- **Inventory & deduplicate:** Hash every file with SHA-256 so duplicate scans are processed once; classify PDFs (`has_text_layer`, `partial_ocr`, `pure_scan`) and convert legacy `.doc`/`.xls` files (`soffice --headless --convert-to pdf`, `python-docx`, `openpyxl`).
- **Native Apple Silicon Vision OCR with 2-up spread splitting:** Render image-only pages with `PDFKit` at `170–180 DPI` (capped at `2400 px`; raise for fine print) and run `VNRecognizeTextRequest` (`.accurate`, language correction enabled, all corpus languages active). Split landscape book spreads (`width > 1.18 × height`) before line sorting: assign boxes ending left of `52.5%` to left page and starting right of `47.5%` to right page when each side has `>= 3` boxes and few cross the gutter (`<= 2` or `<= 1/12`), emitting left page before right.
- **Sidecar Markdown:** Write `<stem>.md` beside every original file (1 char shorter than `.pdf`, preserving SharePoint's 360-char path ceiling) and mirror into `research/transcripts/` with a master index so every agent can `rg` the full corpus in milliseconds.
- **Audio/video transcription & phonetic decoding:** Transcribe locally via `whisper.cpp` (`large-v3-turbo`) by default, or use diarized speech-to-text with family surname/village keyterms only when explicitly authorized (cloud transcription is disclosure for living speakers). Re-identify speakers per recording (labels reset between files). Treat garbled street/place names phonetically in the speaker's dialect and triangulate against historical *Adresboeken* and *Gezinskaarten*.
- **Sharded deep reading:** Partition the transcribed corpus into disjoint shards and read every single file with page/timestamp citations. In the marathon, reading 427 files (345 PDFs / 4,626 pages + books & audio) proposed `237` new relatives and `256` enrichments — the highest single yield of the entire project.
- **Pitfall:** Private genealogies copy one another; two matching typescripts may derive from one unverified source.

### 2.2 Household Cards, Population Registers & FAN-Club Archaeology
- **Household cards (*Gezinskaarten* / *Bevolkingsregisters*, 1850–1939):** Unlike single-day vital acts, household registers track decades: arrivals, departures, exact street addresses, occupations, religion, lodgers, remarriages, and infants who died between census points. Always read **both sides**, search under head, spouse, widow, and spelling variants, and follow "from/to" municipalities into the next town's register.
- **FAN-Club (Friends, Associates, Neighbors) & Witness Tables:** Build a structured witness table (`date, event, principals, witness, age, occupation, address, stated relation, signature`) across marriages, baptisms, and death informants. Literal relationship terms (*oom*, *broeder*, *zwager*, *behuwd-*) and reciprocal godparenthood routinely break maternal brick walls and expose misattributed parents.
- **Marriage supporting papers (*Huwelijksbijlagen*):** Always check whether the marriage act cites birth extracts, parents' death extracts, militia certificates, notarial consents, or *akten van bekendheid* (sworn substitutes for missing birth records).
- **Pitfalls:** Clerks occasionally entered grandchildren as daughters (*abusief*); tradesmen frequently used colleagues as witnesses (not kin); street renumbering makes one dwelling look like two; household cards may list living children (crop or withhold from web publication).

### 2.3 Reverse Street-Address, Business Directory & Anniversary-Press Archaeology
When surnames suffer OCR corruption, initials-only listings, or Dutch post-1939 civil-record privacy cutoffs (`100 yrs` births, `75 yrs` marriages, `50 yrs` deaths):
- **Reverse address & firm searches:** Search `"street + number"` without the surname, firm variants (`& Zoon`, `Gebr.`, `Wed.`, `v/h`), and stable telephone numbers across *Adresboeken*, *Telefoonboeken*, *Handelsregister* notices, and regional newspapers. Remember directory data was typically compiled the year before publication.
- **Anniversary & *Burgerlijke Stand* columns:** Compute `marriage_year + 12.5 / 25 / 40 / 50 / 60` and search `±10 days` in regional press for golden-wedding profiles, business jubilees, and municipal *Burgerlijke Stand* notices.
- **Legal post-1939 bridges:** Compute which civil acts have already passed the 100/75/50-year statutory thresholds first. For deceased post-1939 individuals, document instructions to request an official **CBG *Persoonskaart* / *Persoonslijst*** (legally accessible after death). Never publish private details of living people named in twentieth-century clippings; treat anyone without death proof born `< ~110 years` ago as potentially living.

### 2.4 Pre-1811 Dutch & European Record Hierarchy
Climb systematically from most explicit to most circumstantial: (1) 1811–1850 civil deaths of 1700s-born ancestors → (2) *Huwelijksbijlagen* → (3) 1811–1812 *Naamsaannemingen* → (4) Church DTB → (5) *Lidmaten* & *Attestaties* → (6) *Weeskamers* & *Notarieel* → (7) Tax, voting, and land registers.

- **1811–1812 Napoleonic *Naamsaannemingen*:** Declarations by heads of household adopting or confirming surnames, often listing all living children and grandchildren with ages and residences (one marathon run proposed `20` people from a single sweep). Search patronymic + later surname in the town of *residence*, and check the next page for signatures.
- **Holland *Impost op het Trouwen en Begraven* (1695–1805):** Provincial tax collected by *gaarders* in five brackets (*pro Deo*, ƒ 3, ƒ 6, ƒ 15, ƒ 30; verify local ordinances where secondary notes cite ƒ 12). Tracks relative wealth across generations and reveals cross-city marriages (`"she here ƒ 30, he at Haarlem"`). Note: ƒ 30 reflects tax assessment/office, not automatic patrician rank; *pro Deo* books are often filed separately; burial-tax date ≠ death date.
- **Amsterdam *Ondertrouw* (1565–1811), *Kwijtscheldingen* & *Notarieel Archief*:**
  - Collect *every* banns entry (a widower's remarriage names the prior wife; signatures separate namesakes across 6+ spelling variants).
  - *Kwijtscheldingen* (property transfers) bracket life spans via purchase and heirs' sale.
  - High-yield notarial deeds (partially indexed; often principal parties only): ***Non-prejuditie*** (heirs arranging burial without accepting estate — often gives exact death day like *"op gisteren"*), ***Kwitanties*** (heirs/shares/sailors' wages), ***Procuraties*** (distant kin/hometowns), ***Attestaties*** (age/ship/neighbors), ***Testamenten***, ***Boedelscheidingen***, and ***Desolate Boedelskamer*** (insolvency files listing assets, creditors, and sureties).
- ***Memories van Successie* (1818–1927):** Estate tax declarations indexed via *Tafel V-bis* (from 1856; date = declaration filed, `"O"` = no taxable estate). Lists every legal heir, married daughter's married surname, and residence (best marathon run proposed `21` people). Caveat: pre-1878 direct-line estates were generally exempt, and scan links often open at frame 1 of the volume.
- ***Weeskamers* & *Voogdijakten*:** Search around each parent's death and before a widow's remarriage; guardians were frequently paternal and maternal uncles (though never assume kinship without proof).
- **Frisian Pre-1811 Ecosystem (Tresoar / AlleFriezen):**
  - *Nedergerechten* & *Autorisatieboeken* (guardian/*curator* appointments — often the strongest parent-child proof before surviving baptisms; always inspect scans because indexes have swapped guardians and wards).
  - *Stemkohieren* (1640, 1698, 1728 — track a specific vote number across editions; owner ≠ occupier) and *Quotisatiekohieren* (1749 near-census household size, occupation, and tax; poor-relief households often omitted).
  - *Quaclappen* and *Floreenkohieren*: promising regional court/land series, not yet empirically benchmarked in the marathon — verify scope in the Tresoar inventory first.
- **Denominational *Lidmatenboeken* & *Attestaties*:**
  - *Reformed:* Follow *attestaties* (church transfer certificates) between towns.
  - *Mennonite (Doopsgezind):* Adult baptism — search **birth** and membership registers, not infant baptisms.
  - *Lutheran / Walloon / Catholic / Scottish-English Church:* Crucial for Baltic/German, Francophone, multi-village Catholic, and British migrant corridors.
- **1832 *Kadastrale OAT* + *Minuutplan* & *Waterschappen*:** Always pair OAT (owner, trade, article number, parcels, taxable value) with the *minuutplan* map; collect all parcels under one article number. Water-board (*waterschap*) leases and dike contracts separate same-name rural contractors by landholding and trade. Downloading a map without assigning an OAT parcel proves only that the village existed.

### 2.5 Systematic G6–G9 Direct-Ancestor Sibling & Witness Expansion Loops
Couples of 1780–1880 commonly had 6–12 children; any direct-ancestor couple with only 1–2 recorded children is almost certainly incomplete. Recovering missing siblings unlocks grandmother maiden names, parental residences, and death certificates.
1. **Target** direct-ancestor couples (G6–G9) with 1–2 known children, prioritized by rare surname and well-indexed province.
2. **Sweep** one surname + one `archive_code=` via OpenArchieven 1.1 (`number_show=100`, paginating all results past 100); filter by both parents locally. Repeat with the mother's maiden name and spelling variants.
3. **Verify & inspect scans:** Accept a sibling only when both parents match and chronology fits; inspect scans for informants (often brothers/brothers-in-law) and signatures.
4. **Detect hidden infants:** Birth gaps `> 3 years` and reused first names signal unindexed infant deaths.
5. **Feed back & stop:** Feed newly discovered maiden names, witnesses, and towns into the next wave; stop after two consecutive sweeps across home and neighboring provinces yield zero new hits.
- **Empirical yield:** Across 10 marathon waves (Waves 36–48), sibling loops proposed `116` people (median `12` per wave, range `0–23`; 8 of 10 runs yielded `8–20`).

### 2.6 International Museum & Auction Provenance
For artists, art dealers, architects, collectors, physicians, or chemists, career histories survive inside **object provenance** long after family papers vanish:
- Query **Rijksmuseum**, **RMO**, **RKD** (Triply SPARQL to enumerate full personal archives + cross-search colleague archives for correspondence), **Het Nieuwe Instituut**, **Wellcome Collection**, and digitized periodicals (*Der Cicerone*, *Kunst und Künstler*, *The Art News*, Internet Archive catalogues).
- Search `"{surname}" + city + role` (`Kunsthandel`, `Sammlung`, `Slg.`, `lent by`, `Geschenk`, `Phot.`). Read **acknowledgements, plate captions, and photo credits** that subject indexes skip.
- **Pitfalls:** OCR routinely mangles inventory numbers (`F 1915/5.1` → `1915/82`); keep historical attributions separate from modern scholarship; handle 1933–1945 provenance gaps neutrally; public-domain art does not imply a freely licensed modern photograph.

### 2.7 Maritime & Colonial Forensics
- **Reconstruct the vessel first:** A ship is a durable anchor. Extract type, builder, tonnage, home port, owners, masters, former names, and signal letters from **Marhisdata** and **Lloyd's Register** (Internet Archive). One marathon run proved two differently named ships were the same 1828 vessel renamed in the 1830s.
- **Shipping columns & wrecks:** Trace voyages and at-sea losses (which often never entered home-island civil death registers) via port newspaper *Scheepstijdingen*, foreign shipping press, salvage notices, and maritime inquiry records.
- **VOC/WIC & colonial directories:** In VOC *Scheepssoldijboeken*, the **account page** (wages remitted, beneficiaries, death/heir payouts) is the real prize — beware massive namesake noise (`774,200` records). For overseas postings, track consecutive years of the *Regeringsalmanak voor Nederlandsch-Indië* and match outbound/inbound passenger manifests (HAL, SMN, Rotterdamsche Lloyd) by full family party rather than initials alone.

### 2.8 Military, WWI & WWII Forensics
- **Conscription (*Militieregisters* / *Lotingsregisters*, 1815–1940) & *Schutterij*:** Search around age 19–20 for physical descriptions (*signalementen*: height, eyes, hair, scars), both parents, draw number, and brother-service exemptions. Watch out for remarks describing a paid *substitute* rather than the conscript.
- **German WWI *Verlustlisten* (CompGen DES):** Search spelling variants with wildcards and **always inspect the page scan**, scrolling back to earlier pages for the unit heading. Cross-check birth dates against civil birth notices.
- **WWII Triangulation:** Cross-verify at least three independent record classes — discovery portals (**Netwerk Oorlogsbronnen**), memorial/camp archives (**Joods Monument**, **Erelijst van Gevallenen**, **Oranjehotel**, **Westerbork**, **Neuengamme**, **Arolsen Archives**), and **postwar municipal civil death registers** of the last Dutch residence (recording both administrative event date and later registration date). Handle camp/medical/sensitive records with strict restraint.

### 2.9 Hebrew Epigraphy & Jewish Community Archives
- **Epitaph patronymic chains:** Hebrew gravestones (*Het Stenen Archief*) typically state the father's (and sometimes mother's) Hebrew name, bridging missing civil links. Transcribe line by line, check for acrostics spelling the deceased's name, use children's stones to recover parents' Hebrew names, and convert Hebrew dates yourself (remembering the Jewish day starts at sunset; printed translations frequently err by a day).
- **German-Jewish & Prussian records:** Pair the 1846 Prussian *Namenslisten* (modern LWL scholarly editions) with *Handelsregister* notices (partners, widows, *Prokura*), local Westphalian/Rhineland press via DDB METS (`zeitpunkt.nrw`), *Compact Memory*, and exile notices in *Aufbau*. When *Epidat* presents an Anubis challenge, stop automation and pivot to LWL monographs or manual lookup.

### 2.10 Local High-Resolution Scan Paleography Waves
Never treat downloaded 17th–19th-century scans as decorative wallpaper. Schedule dedicated **offline paleography waves** (zero network calls, zero 429 risk) after every 2–3 discovery waves:
- **Band cropping & enhancement:** Select `2,000–8,000 px` scans (never overwrite originals). Slice into overlapping horizontal bands (heading, body, witness block, signatures, margins) with Pillow (`ImageOps.exif_transpose`, grayscale, `autocontrast`, `2–3×` Lanczos zoom) and transcribe literally (`[...]` unread, `[?]` uncertain) before interpreting.
- **High-value payoffs:** Catches index/monograph errors (wrong years, misindexed guardians, scribe self-corrections in margins), reveals premarital acknowledgments and notarial parental consents, tracks **multi-generational literacy** (marks/crosses → fluent signatures), and enables **comparative signature plates** across decades (warning against splitting one widow who signed under three spelling variants).
- **Blind second-reader rule:** AI paleography can sound fluent while misreading an unfamiliar surname; have a second reader verify critical names from the crop without seeing the first reading.

---

## 3. Multi-Model Orchestration, Deterministic Harvesting & Broker Engineering

### 3.1 Deterministic Python Harvesters BEFORE LLM Agents
Never spend expensive LLM turns paginating JSON APIs or scraping HTML tables:
1. **Python establishes the evidence set first:** Acquire shared per-host lock, check local cache, respect cooldowns, fetch bounded pages, validate schema, commit raw bytes + manifest, and filter locally by parents/dates/locality.
2. **Build compact evidence packets:** Hand LLM specialists only unresolved paleography, cross-source reasoning, provenance synthesis, or bilingual narrative drafting — backed by already-cached local scans and concise excerpts.
3. **Count discoveries only after QA:** A worker JSON file is a *proposal*; count a person, source, or artifact only after post-wave QA gates pass.

### 3.2 Diverse Multi-Model Pairing: Codex (`gpt-6.3-astra`) + Claude (`claude-opus-5-6`)
Pairing two distinct frontier model families catches more breakthroughs and errors than relying on a single vendor:

| Model (Effort) | Core Comparative Strength | Independent Cross-Check Role |
|---|---|---|
| **Codex `gpt-6.3-astra` (`high`)** | Live API verification, pagination/parameter debugging, schema/ID reconciliation, graph integrity & rights audits, deterministic importer diffs | Challenges prose claims against exact page numbers, grammatical roles, IDs, and dates |
| **Claude `claude-opus-5-6` (`high`)** | Multilingual paleography (Dutch/German/French/Latin), marginalia & signature comparison, historical context synthesis, idiomatic NL/EN prose | Challenges technically valid API joins against actual document meaning (e.g., catching a column misread or lender-vs-owner conflation) |

For contentious joins or high-stakes audits, give both models the same original scan/excerpt independently (withholding the other's conclusion) and reconcile at claim level.

### 3.3 Resume-Safe Wave Runner & Payload Hygiene
Empirical lessons from 48 consecutive waves (`110/110` completion once stabilized):
- **Tight mission scope:** `3–5` targets per specialist, one method, target completion in `~6 min` (`420–600 s` hard timeout), max `12` tool calls.
- **Subprocess safety:** Always pass `stdin=subprocess.DEVNULL` (prevents interactive CLI hangs), log to a per-agent file, and use process-group termination on timeout.
- **Atomic checkpoints & true resume:** Write `{id}.partial.json` by `120 s` via temp-file + `fsync` + atomic rename, and publish final `{id}.json` only after schema validation (avoid naive `size > 200 bytes` skipping, which can misclassify a partial checkpoint as complete). Retry a transient worker failure at most once after a fresh quota check.
- **Anti-payload-blowup rule (`responses_input_too_large`):** Never dump raw HTML, XML, base64 images, or full archive JSON to stdout. Parse inside Python and emit **≤ 12 compact lines** (with a hard byte cap) summarizing IDs, counts, flags, and output paths.

### 3.4 Dynamic Concurrency & Quota Hygiene
Before **every** wave launch or retry, check remaining provider rate limits and usage windows across both models. Serialize worker admission so bursts do not trigger rate limits or silent throttling:

| Active 5-Hour / Short-Window Usage | Maximum Concurrent Workers | Operating Rule |
|---|---|---|
| **`< 70%`** | **`≤ 6` total** (e.g., 2 pools × 3 workers) | Check remaining quota and active in-flight workers before each launch |
| **`70% – 85%`** | **`2–3` total** | Throttle concurrency to avoid burst rate limits or session saturation |
| **`85% – 88%`** | **Buffer / drain** | Let active workers finish; hold new launches |
| **`≥ 88–90%`** (or **weekly cap `≥ 98%`**) | **`0` (STOP)** | Stop launches immediately until the quota window resets |

**Hard overrides at any level:** Immediately halt launches if a provider reports session saturation, repeated `429` throttling, or missing/stale quota telemetry. Remember LLM worker concurrency and public-archive HTTP pacing are independent: 6 LLM workers never justify 6 simultaneous hits to one archive host.

### 3.5 Four Non-Negotiable Post-Wave QA Gates
Enforce all four gates before merging any wave into the canonical dataset:
1. **Gate 1 — Zero Unproven Namesakes:** Exclude any militia, VOC, burgher, or press hit lacking ≥ 2 independent kinship identifiers; never guess a first name for *"Mrs {surname}"*.
2. **Gate 2 — File Integrity, Byte Dedup & Visual Contact Sheets:** Verify HTTP status, MIME, magic bytes, and full decode via `with Image.open(path) as im: im.load()`. Deduplicate by file-byte MD5/SHA-256 across all prior waves, render labelled contact sheets (`≤ 6–8` tiles per sheet) and visually inspect **every** new image to reject *"Digitalisering volgt nog"* placeholders, front-page masthead traps, and recompressed duplicates — logging rejected filenames in wave-scoped `skip_media_basenames`.
3. **Gate 3 — Zero Aggregator Leakage:** Assert `0` `openarchieven.nl` / `openarch.nl` URLs across all `sources`, `artifacts`, `footnotes`, and narratives **and** `0` OpenArchieven mentions inside `sources[].repository`, verifying every cleaned custodian label and destination permalink.
4. **Gate 4 — Periodic Forensic & Bilingual Audit (Every 4–5 Waves):** Run a dedicated audit verifying `0` duplicate IDs, `0` ancestry cycles, `0` broken references, `0` P0/P1 biological-chronological anomalies, `0` living-person `notes`/PII leaks, `0` unsubstantiated `isLiving=false` flags for post-1925 births, and `100%` paired NL/EN coverage (including occupations and events, not just biographies) on the **rebuilt** artifact.

---

## 4. Empirical ROI Summary Table

Yields reflect empirical observations across 48 iterative waves (373+ agent reports before merge deduplication). Counts measure quantity, not genealogical leverage — a single guardianship or notarial deed can unlock more than twenty infant death records.

| Strategy | Best For | Primary APIs / Records | Typical Yield | Common Pitfalls |
|---|---|---|---|---|
| **Private Dossier OCR & Audio Transcription** | Project launch; nicknames, stories, photo captions, leads | Apple Vision OCR (2-up spread split), diarized Whisper/Scribe, sidecar `.md` | **Highest overall:** 237 people & 256 enrichments from 427 files | Merged 2-up gutters, speaker-label resets across files, copied typescripts, living-speaker consent |
| **Household Cards & Population Registers** | Dated addresses, migration trails, missing infants (1850–1939) | Municipal *Gezinskaarten* / *Bevolkingsregisters*, OpenArchieven 1.1 | 0–1 new people; 3–4 rich enrichments per run | Clerk role errors (*abusief*), street renumbering, living children on cards |
| **Marriage Supporting Papers (*Huwelijksbijlagen*)** | Parents' death dates, foreign origins, sworn birth substitutes | Municipal *Huwelijksbijlagen*, *akten van bekendheid* | Sporadic but decisive (0–9 people/run) | Cited in marriage act but filed in separate inventory |
| **FAN-Club, Witnesses & Church DTB / *Lidmaten*** | Breaking maternal brick walls, proving siblings & migrations | DTB baptisms/banns/burials, *Lidmatenboeken*, *attestaties* | Median 2 people (up to 12); high hit rate | Colleague/clerk witnesses mistaken for kin; wrong denomination |
| **Reverse Address, Shop & Anniversary Press** | Bridging post-1939 gaps & OCR-garbled surnames | *Adresboeken*, *Telefoonboeken*, regional `courant.nu`, *Handelsregister*, CBG | High biographical detail; rare new people | Same-street namesakes, 1-yr directory lag, living-person privacy & rights |
| **1811–1812 *Naamsaannemingen*** | Patronymic regions (Friesland/North/East); full households | AlleFriezen / Tresoar, municipal archives | Up to 20 people in a single focused run | Uneven regional survival, estimated ages, signature on next page |
| **Pre-1811 *Impost op het Trouwen & Begraven*** | Socio-economic wealth brackets & cross-city marriage links | Holland *Gaarderregisters* (`rad`, `hga`, `saa`, `nha`, `srt`) | 0–3 people; strong social-mobility context | ƒ 30 ≠ automatic patrician status; *pro Deo* filed separately; burial ≠ death |
| **Amsterdam *Ondertrouw*, *Kwijtscheldingen* & *Notarieel*** | Exact pre-1811 deaths, insolvencies, foreign origins, estates | Stadsarchief Amsterdam (5001, 5062, 5075, *Desolate Boedelskamer*) | Few people, extraordinary depth per deed | 6+ surname spellings, partial indexing (principals only), namesakes |
| ***Memories van Successie* (1818–1927)** | Married daughters' surnames, emigrants, full heir trees | Provincial archives, Nationaal Archief, *Tafel V-bis* | Up to 21 people in best indexed run | Pre-1878 direct-line exemption, wrong tax office, scan opens at frame 1 |
| ***Weeskamers* & Frisian *Autorisatieboeken*** | Pre-baptism parentage, maternal uncles, second spouses | Municipal *Weeskamers*, Tresoar *Nedergerechten* / *Autorisatieboeken* | Multi-generation breakthroughs from single entries | Index swapping guardians & wards; assuming guardian = uncle |
| **Frisian *Stemkohieren* & 1749 *Quotisatiekohieren*** | 17th–18th c. property votes, household size, tax wealth | Tresoar / AlleFriezen | Mostly context & candidate parents | Owner ≠ occupier; poor-relief households omitted; patronymics |
| **1832 Cadastre (*OAT* + *Minuutplan*) & *Waterschappen*** | Exact houses, mills, farms, dike/dredging contractors | HisGIS, provincial OAT, *waterschap* archives, `repository.overheid.nl/sru` | Precise parcel/trade proof when OAT read | Downloading map without OAT link; poor handwritten-table OCR |
| **G6–G9 Sibling & Witness Expansion Loops** | Completing 1780–1880 direct-ancestor families | OpenArchieven 1.1 (1 surname + `archive_code=`, full pagination) | **Median 12 people/wave** (range 0–23) | Stopping at first 100 hits; 1-parent matches; cousin collisions |
| **International Museum & Auction Provenance** | Artists, dealers, architects, collectors, scientists | RKD Triply SPARQL, Rijksmuseum, RMO, HNI, Heidelberg, Internet Archive | 0 new people; ~5 sources & 3–4 verified images/run | Garbled OCR inv. numbers; attribution vs fact; modern photo copyright |
| **Maritime & Colonial Forensics** | Sea captains, shipwrecks, overseas postings & voyages | *Marhisdata*, *Lloyd's Register*, VOC ledgers, *Regeringsalmanak*, HAL/SMN | Rich biographies; almost 0 new people (20/21 runs) | Massive VOC namesake noise; renamed ships; initials-only manifests |
| **Military, WWI & WWII Forensics** | Physical descriptions, exact birth/death dates, wartime fate | *Militieregisters*, CompGen DES *Verlustlisten*, Oorlogsbronnen, Joods Monument, Arolsen | 0 new people; median 3 rich enrichments/run | Substitute remarks in militia; unit heading on prior page; postwar date drift |
| **Hebrew Epigraphy & German-Jewish Press** | Patronymic chains, maternal Hebrew names, commercial life | *Stenen Archief*, DDB METS → `zeitpunkt.nrw`, 1846 *Namenslisten*, LWL PDFs, *Aufbau* | Median 2–3 people & 9–10 sources (up to 15 people) | DDB front-page masthead trap; sunset date conversion; *Epidat* Anubis block |
| **Local High-Res Scan Paleography Waves** | Fixing index errors, signatures, literacy, witness relations | Already-downloaded `2000–8000 px` scans + Python/Pillow crops | **Median 6 enrichments/run**; zero 429 risk | Low-res scans (`640 px`); overconfident AI reading without second check |
| **Periodic Forensic & Bilingual Audit Waves** | Protecting graph integrity, privacy & NL/EN parity | Automated dataset validators + visual QA | Prevents P0/P1 defects rather than adding nodes | Checking file existence instead of content; forgetting to audit rebuilt output |

### Recommended Research Wave Sequence for a New Family Archive
1. **Wave 0:** Full-corpus private dossier OCR + local oral-history transcription + sharded deep reading.
2. **Wave 1:** Civil vital-record lock (G1–G5) + household cards (*Gezinskaarten*) + *Huwelijksbijlagen*.
3. **Wave 2:** Systematic G6–G9 sibling expansion loops + FAN-club witness tables.
4. **Wave 3:** Pre-1811 regional climbs (*Naamsaannemingen*, DTB, *Impost*, *Notarieel*, *Weeskamers*, *Autorisatieboeken*).
5. **Wave 4:** Specialist enrichment (museums/RKD, maritime, military/WWI–WWII, regional & German press via METS, Hebrew epigraphy, 1832 cadastre).
6. **Every 2–3 waves:** Offline **Local Scan Paleography Wave** on newly downloaded high-res scans.
7. **Every 4–5 waves & pre-release:** Full **Forensic, Privacy, Zero-Aggregator & Bilingual Completeness Audit** (Gates 1–4).

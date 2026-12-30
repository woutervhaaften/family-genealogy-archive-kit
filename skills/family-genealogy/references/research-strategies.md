# Archival Research & Enrichment Methodology Handbook

A reusable, museum-grade field guide to deep archival discovery, open historical APIs, local paleography, and multi-model wave orchestration. Grounded in empirical evidence from a 66-wave (450+ technique) multi-country genealogy research marathon across Dutch, Frisian, German, Swiss, French, and Scottish lineages.

> **Scope & Privacy.** All examples are anonymized or drawn from pre-1925 public historical record classes. Never query external sources for living individuals outside the owner-commissioned §6.4–§6.5 tracks, never expose living-person PII (addresses, phone numbers, private remarks, unredacted household cards naming living children) in prompts, logs, or outputs, and never bypass access controls, CAPTCHAs, or proof-of-work gates.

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

- **Systematic Dutch Vowel-Shift Phonetic Expansion:** When an exact-surname civil or pre-1811 sweep hits a brick wall, systematically expand single-surname queries across historical Dutch vowel and consonant shifts — especially **`a↔e`**, **`ij↔y↔ei`**, **`oe↔u`**, and **`c↔k`** (plus doubled vowels/consonants and `s↔z` / `d↔t`). Nineteenth- and eighteenth-century clerks frequently transcribed regional pronunciation literally; a single `a↔e` vowel shift in a provincial archive routinely unlocks corroborating marriage and death acts that exact-spelling searches miss completely.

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

- **Single-Quoted-Phrase CQL Rule (`≥ 1.9 s` pacing) & Periodicals (`DTS_document`):** Positive-control testing proved `jsru.kb.nl` reliably returns verbatim `:ocr` hits for **single quoted phrases** (e.g., `"kapitein <surname>"`, `"stoomgemaal <name>"`), whereas unquoted multi-word terms **and** `AND` between multiple quoted phrases silently return `0` hits! Always validate CQL syntax with a known positive control before batching. For **Delpher Periodicals**, query **`x-collection=DTS_document`** (NOT `DPO` or `DPO_artikel`!). Combining single quoted phrases with a **`≥ 1.9 s` shared rate limiter** achieved **zero HTTP `429`s across 2,800+ consecutive calls**.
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
4. **Extract the exact inner page:** Use the `IMG_DEFAULT` / `IMG_MAX` file from that **same physical division** (or its IIIF service `https://zeitpunkt.nrw/i3f/v20/{page_id}/full/2000,/0/default.jpg`) and cite the exact viewer permalink `https://zeitpunkt.nrw/{library}/periodical/pageview/{page_id}` (preserving the true library code such as `ulbd`, `ulbbn`, `ulbms`). Never guess page IDs by adding an offset to the issue ID. Keep per-request OAI-METS timeouts bounded (`zeitpunkt.nrw` intermittently times out on individual issues); log timed-out issues as `deferred` and retry cleanly in the next wave for zero front-page masthead errors.

### 1.5 Memorix, Stadsarchief Amsterdam, RCE Beeldbank & IIIF
- **Stadsarchief Amsterdam Memorix API (`archief.amsterdam` / Memorix JSON):** Very high-ROI zero-429 endpoint for high-resolution institutional photography, postwar architecture, street-address views, and civic/university event archives. **Group-photo provenance guardrail:** never auto-crop an unlabelled group photograph (e.g., a university dinner, council session, or street scene) into a solo ancestor portrait — retain it uncropped as a group archival artifact unless an explicit key identifies each sitter.
- **RCE Beeldbank (`beeldbank.cultureelerfgoed.nl` / Memorix):** High-ROI monument and heritage photography API (CC BY-SA 4.0 and Public Domain exterior/interior architectural views, pumping stations, farmsteads, churches). Filter out cadastral sheets to surface crisp monument photography cleanly; direct RCE assets resolve at `https://images.memorix.nl/rce/thumb/1600x1600/{asset_uuid}.jpg` and `/download/fullsize/{asset_uuid}.jpg` (cite the RCE catalogue permalink and check reuse rights separately).
- **General Mediabank API:** `https://webservices.memorix.nl/mediabank/media?q={term}&format=json&rows=10` (requires an authorized tenant `apiKey` where enforced; never scrape keys from viewer code or log credentialed URLs). Always distinguish record UUID from asset UUID, and verify province/street for identically named towns.
- **IIIF manifests:** Presentation 2 follows `sequences[].canvases[].images[].resource`; Presentation 3 follows `items[] → items[] → items[].body`. Inspect `{service}/info.json` before requesting `{service}/{region}/{size}/{rotation}/{quality}.{format}` (Image 2 uses `full`, Image 3 uses `max`). Rescale ALTO bounding boxes to native image dimensions before cropping.

### 1.6 Parliamentary & Government SRU (`repository.overheid.nl/sru`)
```text
GET https://repository.overheid.nl/sru?operation=searchRetrieve&version=1.2&startRecord=1&maximumRecords=10&query={CQL}
```
- **Staten-Generaal Digitaal (1815–1995):** `c.product-area==sgd AND cql.textAndIndexes="{term}"` (narrow with `AND dt.type="Handelingen"` or `AND dt.type="Kamerstuk"` after verifying vocabulary).
- **Official publications (*Tweede Kamer* proceedings, *Staatscourant*, *Staatsblad*, royal/government PDFs):** `c.product-area==officielepublicaties AND dt.identifier=kst-*` (or `stb-*` for *Staatsblad*; avoid `dt.type="Staatsblad"`, which returns zero because records often carry `type=AMvB`). Note that digitized *Staatscourant* in `officielepublicaties` starts around **~1995**; historical 19th-century state tenders (*aanbestedingen*), concessions, and royal decrees live in **Delpher `DDD_artikel`**! Proven reliable zero-429 source for modern institutional PDFs.
- **Evidence extraction:** Capture `identifier`, `title`, `vergaderjaar`, `dossiernummer`, `ondernummer`, `startpagina`, `eindpagina`, and `preferredUrl`. Follow advertised PDF/manifest URLs in `enrichedData`/`itemUrl` rather than coordinate-only XML files. Note that a parliamentary proposal or tender bill does not by itself prove a contract was awarded.

### 1.7 Linked Data, Museum Catalogues, Academic Repositories & International Open APIs
- **RKD Knowledge Graph (SPARQL):** `https://data.rkd.nl/sparql` can return `404`; query the Triply endpoint with `Accept: application/sparql-results+json`:
  ```text
  https://api.rkd.triply.cc/datasets/rkd/RKD-Knowledge-Graph/services/SPARQL/sparql
  ```
  **URI-first lookup rule:** Never run unindexed `FILTER(CONTAINS(...))` full-graph text scans on Triply SPARQL — they reliably time out. Resolve or start from a known `/artists/`, `/archives/`, `/collections/`, or `/images/` URI first, then traverse triples with `ORDER BY` + `LIMIT`/`OFFSET`, and verify the exact role (lender, dealer, restorer, owner).
- **Rijksmuseum Open Collection API:** `https://data.rijksmuseum.nl/search/collection?objectNumber={inv}` (paginate via `next.id` verbatim including `pageToken`; resolve persistent IDs for provenance and acquisition notes; excludes library/archival records). Very high-ROI zero-429 source with clean Public Domain Mark 1.0 metadata for heritage prints, bridges, dredgers, townscapes, and portraits.
- **Rijksmuseum van Oudheden (RMO):** Use the official `https://www.rmo.nl/collectie/collectiezoeker/` (legacy `collectie.rmo.nl` may fail DNS); cite printed catalogue volume, page, entry, and inventory number.
- **Wageningen University eDepot (`edepot.wur.nl`):** High-ROI, zero-429 open-access repository for full-text Dutch agricultural, forestry, wildlife, and natural-science monographs and institutional PDFs. Ideal for 20th-century researchers, biologists, and technical specialists whose original full-text books and chapters are downloadable with complete bibliographic provenance.
- **Nationaal Archief Inventory PDFs & Anefo Handles:** Download official collection inventory PDFs (by *toegangsnummer*) to map colonial, maritime, diplomatic, or overseas family papers (letter books, cashbooks, correspondence) down to exact inventory numbers before requesting physical reading-room boxes or digitization. For CC0 postwar press photography (Anefo), resolve directly from Nationaal Archief as a reliable primary-custodian alternative when Wikimedia Commons throttles original-file downloads — note that raw `hdl.handle.net` fetches return HTML viewer pages rather than raw JPEGs, so extract the image via NA's IIIF/Memorix resolver endpoint.
- **Crossref (`api.crossref.org/works`) & OpenAlex (`api.openalex.org/works`) DOI APIs:** Open, structured JSON endpoints for reconstructing exact bibliographic citations, DOIs, co-authors, journals, and publication timelines for 19th- and 20th-century academic or scientific relatives. Retain verified DOI metadata cleanly even when a downstream publisher PDF is paywalled or returns `503`.
- **Leiden University KITLV Digital Collections (Islandora Solr + IIIF Presentation 3):** High-ROI Public Domain Mark 1.0 repository for colonial, maritime, and overseas heritage photography and maps with clean institutional permalinks. Enforce **`10 s` crawl delay** per `robots.txt` when querying Islandora Solr / IIIF manifests.
- **Maritime, Cultural & Scholarly Open APIs:** Expand specialist tracks cleanly across **Maritiem Digitaal / *Het Scheepvaartmuseum*** catalog, **UvA *Album Academicum*** (professorial/doctoral biographies), **RKDartists**, **Joods Monument**, **Zeeuws Archief**, **BHIC**, **Regionaal Archief Dordrecht Beeldbank** (CC BY-SA 4.0 photographs — always check per-collection private-copyright carve-outs), and **UK National Archives / 1841–1861 Census** for cross-border verification.
- **MAS Antwerpen / Europeana (CC0):** Verified open-access historical vessel, steamship, and maritime collection imagery.
- **Het Nieuwe Instituut / BONAS:** Authoritative Dutch architectural oeuvre catalogues and building inventories for 19th/20th-century architects and urban planners.
- **Heidelberg Digital Library (`digi.ub.uni-heidelberg.de`):** Auction and art journals (*Der Cicerone*, *Kunst und Künstler*) expose IIIF manifests at `https://digi.ub.uni-heidelberg.de/diglit/iiif/{volume}/manifest.json` plus `seeAlso`/OCR links; cite DOI, sale date, lot, and plate.
- **Internet Archive:** Metadata search via `https://archive.org/advancedsearch.php?q={query}&fl[]=identifier&fl[]=title&sort[]=identifier+asc&rows=25&page=1&output=json` (split large queries by year). For full-text inside a book, read `https://archive.org/metadata/{id}` → locate public `_djvu.txt` / `_djvu.xml` via `https://archive.org/download/{id}/{file}` and verify on `https://archive.org/details/{id}/page/n{leaf}`.
- **UK National Archives Discovery:** Documented route is `https://discovery.nationalarchives.gov.uk/API/search/v1/records?sps.searchQuery={term}&sps.page=1&sps.resultsPageSize=15` (revalidate before batching; returns `503` during outages; partition before the 10,000-result window). A catalogue hit gives a file reference, not the document's contents.
- **The Gazette (UK):** `https://www.thegazette.co.uk/all-notices/notice/data.json?text={phrase}&results-page=1&results-page-size=10`; follow `@rel=next` and search both company and personal names for consular posts, insolvencies, and dissolved partnerships.
- **Wikimedia Commons:** `https://commons.wikimedia.org/w/api.php?action=query&format=json&generator=search&gsrnamespace=6&gsrsearch={place}&gsrlimit=6&prop=imageinfo&iiprop=url|size|mime|extmetadata&iiurlwidth=1200`. **Mandatory `≥ 1.5–2.0 s` pacing** (rapid bursts hit `429` after ~9 calls). Replay all `continue` tokens, verify date/creator/licence on the file page, and label post-lifetime views explicitly as historical context.

### 1.8 Rate-Limit, Query-Pitfall & Ethical Access-Barrier Playbook

| Barrier / Signal | Required Action (Never Bypass) |
|---|---|
| Wikimedia Commons `429` (triggers after ~9 rapid calls; original-file downloads can still `429` at `2.4 s`) | Enforce mandatory `≥ 1.5–2.0 s` inter-request pacing; never fire bursts of 15+ queries. When original-file downloads still hit `429`, pivot directly to the primary custodian (e.g., Nationaal Archief Anefo IIIF/Memorix resolver or Rijksmuseum API) and log remaining leads as `deferred`. |
| `robots.txt` disallows detail pages (e.g., cemetery directories disallowing `details.php`) or seasonal holiday-maintenance `403` (e.g., HisGIS) | Always check `robots.txt` before scraping directories — respect disallow rules cleanly (retain index-only leads). For scheduled maintenance windows, log `deferred` with the published reopening window rather than retrying in a loop. |
| RKD Triply SPARQL timeout on `FILTER(CONTAINS(...))` | Never run unindexed full-graph text scans; resolve the entity URI first, then traverse triples with `ORDER BY` + `LIMIT`/`OFFSET`. |
| JS-shell HTML search portals (municipal/provincial/national `200 OK` empty shell) | Skip HTML search pages entirely; query underlying Memorix JSON, SRU, OAI-PMH, or IIIF endpoints instead. Label `index only` until the actual act number, date, and names are verified in a permitted viewer. |
| Transient `503` or slow/unreliable portals (e.g., UK NA Discovery, SpringerLink, Biografisch Portaal) | Keep per-request timeout short (`~10 s` on flaky portals), log `deferred` in the shared queue, and pivot immediately so one outage never stalls a wave. |
| *Epidat* / Steinheim Anubis PoW, Cloudflare Turnstile, CAPTCHA, WAF, HathiTrust/publisher `403`/`429` | Stop automation immediately. Log community/query as `blocked` or `deferred`. Retain verified DOI/index metadata and pivot to published scholarly monographs (e.g., LWL *Historische Kommission* PDFs), printed inventories, or a manual browser visit. |
| HLS / DHS / DSS `403` | Leave unread; pivot to cantonal catalogues, digitized reference books, or manual reading. |
| `proxy.archieven.nl` / `opendata.archieven.nl` `403` | Retain index metadata and archival reference; locate an independent institutional viewer or request the scan normally. |
| *"Digitalisering volgt nog"*, login card, or stock graphic | Reject the downloaded file regardless of valid JPEG/PNG headers or file size; mark scan unavailable. |

---

## 2. Deep Archival Discovery & Enrichment Methods

### 2.1 Private Dossier Archaeology & Full-Corpus Native OCR / Audio Transcription
Most family archives have been *stored* but never *read in full* — 80–90% of family PDFs are pure image scans where `pdftotext` returns zero bytes.
- **Inventory & deduplicate:** Hash every file with SHA-256 so duplicate scans are processed once; classify PDFs (`has_text_layer`, `partial_ocr`, `pure_scan`) and convert legacy `.doc`/`.xls` files (`soffice --headless --convert-to pdf`, `python-docx`, `openpyxl`).
- **Native Apple Silicon Vision OCR with 2-up spread splitting:** Render image-only pages with `PDFKit` at `170–180 DPI` (capped at `2400 px`; raise for fine print) and run `VNRecognizeTextRequest` (`.accurate`, language correction enabled, all corpus languages active). Split landscape book spreads (`width > 1.18 × height`) before line sorting: assign boxes ending left of `52.5%` to left page and starting right of `47.5%` to right page when each side has `>= 3` boxes and few cross the gutter (`<= 2` or `<= 1/12`), emitting left page before right.
- **Sidecar Markdown:** Write `<stem>.md` beside every original file (1 char shorter than `.pdf`, preserving SharePoint's 360-char path ceiling) and mirror into `research/transcripts/` with a master index so every agent can `rg` the full corpus in milliseconds.
- **Audio/video transcription & phonetic decoding:** Transcribe locally via `whisper.cpp` (`large-v3-turbo`) by default, or use diarized speech-to-text with family surname/village keyterms only when explicitly authorized (cloud transcription is disclosure for living speakers). Re-identify speakers per recording (labels reset between files). Treat garbled street/place names phonetically in the speaker's dialect and triangulate against historical *Adresboeken* and *Gezinskaarten*.
- **Local Corpus Visual-PDF Layout Audit:** Never trust flattened `pdftotext` or single-column OCR blindly on multi-column tables, yearbooks, or genealogical charts — flattened extraction frequently shifts columns across rows (e.g., attaching a `1938` date from the adjacent column to a `1936` entry). Inspect the rendered visual PDF page layout directly whenever dates, lineages, or tabular entries look slightly off.
- **Sharded deep reading:** Partition the transcribed corpus into disjoint shards and read every single file with page/timestamp citations. In the marathon, reading 427 files (345 PDFs / 4,626 pages + books & audio) proposed `237` new relatives and `256` enrichments — the highest single yield of the entire project.
- **Pitfall:** Private genealogies copy one another; two matching typescripts may derive from one unverified source.

### 2.2 Household Cards, Population Registers & FAN-Club Archaeology
- **Household cards (*Gezinskaarten* / *Bevolkingsregisters*, 1850–1939):** Unlike single-day vital acts, household registers track decades: arrivals, departures, exact street addresses, occupations, religion, lodgers, remarriages, and infants who died between census points. Always read **both sides**, search under head, spouse, widow, and spelling variants, and follow "from/to" municipalities into the next town's register.
- **FAN-Club (Friends, Associates, Neighbors) & Witness Tables:** Build a structured witness table (`date, event, principals, witness, age, occupation, address, stated relation, signature`) across marriages, baptisms, and death informants. Literal relationship terms (*oom*, *broeder*, *zwager*, *behuwd-*) and reciprocal godparenthood routinely break maternal brick walls and expose misattributed parents.
- **Marriage supporting papers (*Huwelijksbijlagen*):** Always check whether the marriage act cites birth extracts, parents' death extracts, militia certificates, notarial consents, or *akten van bekendheid* (sworn substitutes for missing birth records).
- **Same-Name Patronymic Homonym Disambiguation Rule:** Before linking a spouse or child to a common patronymic or given name in the same town, verify **both** parent-age plausibility (`>= 16`) **and** both parents' full names directly on the primary marriage act. Skipping this check routinely conflates same-town uncles, nephews, and cousins who shared an identical patronymic.
- **Pre-1900 Premarital Child Legal-Acknowledgment (*Erkenning bij Huwelijk*) Rule:** Whenever a civil record or validator flags `father_age_at_birth < 16`, **never assume a birth-year typo** — pull and inspect the original civil birth act margin note! In 19th-century Dutch civil registers, husbands frequently legally acknowledged a bride's premarital child at marriage (*erkenning / wettiging bij huwelijk*), creating a **legal/acknowledged** paternal lineage rather than a biological one. Record the legal acknowledgment transparently (and flag `legalFatherLegitimation` in the data validator) rather than silently altering dates.
- **Pitfalls:** Clerks occasionally entered grandchildren as daughters (*abusief*); tradesmen frequently used colleagues as witnesses (not kin); street renumbering makes one dwelling look like two; household cards may list living children (crop or withhold from web publication).

### 2.3 Reverse Street-Address, Business Directory, Anniversary Press & Dutch Statutory Access Windows
- **Dutch Statutory Civil-Record Access Windows & Zero-Living-PII Boundary:**
  - **100y birth / 75y marriage / 50y death** are Dutch civil-register access windows, not guarantees of indexing, digitization or permission to republish. Check the [Nationaal Archief release calendar](https://nationaalarchief.nl/onderzoeken/zoekhulpen/inzage-in-beperkt-openbaar-archief) and local inventory: an annual volume normally opens on 1 January after the full term.
  - **Online index gap detection:** Monthly, sample several common surnames unrelated to the case in already open registers. Compare aggregate counts month by month for the same municipality and act type with adjacent years and the register inventory. If multiple controls drop out together, log an index gap, inspect public scans or request a reading-room lookup; do not infer a missing act. Store counts only.
  - **Own birth act (art. 1:23b BW):** The subject can personally request a certified *afschrift* from the municipality that drew up the act, with identification. For parentage ask for this copy, not the limited *uittreksel*, which omits descent. A third party must check authority or legitimate interest with the registrar. [Municipal request guidance](https://www.rijksoverheid.nl/themas/familie-zorg-en-gezondheid/trouwen-samenlevingscontract-en-geregistreerd-partnerschap/vraag-en-antwoord/gemeenten/uittreksel-burgerlijke-stand-aanvragen). Never send IDs or private acts to search tools.
  - **Deceased residents only:** Route by date of death, not birth: [CBG NRO](https://cbg.nl/nro-eng/) *persoonskaart* from 1939 through September 1994; digital *persoonslijst* from **1 October 1994**. Check current release delays and redactions. Earlier children can be missing after conversion. Keep extracts private and redact living relatives.
  - Enforce **zero external archive or web queries on living persons outside the owner-commissioned §6.4 portrait and §6.5 family-notice tracks** (treat anyone lacking primary death proof born `< ~110 years` ago as potentially living).
  - Bridge living-era gaps through deceased relatives first: check **deceased-parent marriage windows (`75y`)**, **historical newspapers** (anniversaries, business notices, deceased relatives' obituaries), **historical address directories (*Adresboeken*)**, and generate documented **official municipal / CBG *Persoonskaart* / *Persoonslijst* request checklists** (legally accessible after death) for relatives to submit directly.
- **Reverse address & firm searches:** Search `"street + number"` without the surname, firm variants (`& Zoon`, `Gebr.`, `Wed.`, `v/h`), and stable telephone numbers across *Adresboeken*, *Telefoonboeken*, *Handelsregister* notices, and regional newspapers. Remember directory data was typically compiled the year before publication.
- **Anniversary & *Burgerlijke Stand* columns:** Compute `marriage_year + 12.5 / 25 / 40 / 50 / 60` and search `±10 days` in regional press for golden-wedding profiles, business jubilees, and municipal *Burgerlijke Stand* notices. Never publish private details of living people named in twentieth-century clippings.

### 2.4 Pre-1811 Dutch & European Record Hierarchy
Climb systematically from most explicit to most circumstantial: (1) 1811–1850 civil deaths of 1700s-born ancestors → (2) *Huwelijksbijlagen* → (3) 1811–1812 *Naamsaannemingen* → (4) Church DTB → (5) *Lidmaten* & *Attestaties* → (6) *Weeskamers* & *Notarieel* → (7) Tax, voting, and land registers.

- **1811–1812 Napoleonic *Naamsaannemingen*:** Declarations by heads of household adopting or confirming surnames, often listing all living children and grandchildren with ages and residences (one marathon run proposed `20` people from a single sweep). Search patronymic + later surname in the town of *residence*, and check the next page for signatures.
- **Holland *Impost op het Trouwen en Begraven* (1695–1805):** Provincial tax collected by *gaarders* in five brackets (*pro Deo*, ƒ 3, ƒ 6, ƒ 15, ƒ 30; verify local ordinances where secondary notes cite ƒ 12). Tracks relative wealth across generations and reveals cross-city marriages (`"she here ƒ 30, he at Haarlem"`). Note: ƒ 30 reflects tax assessment/office, not automatic patrician rank; *pro Deo* books are often filed separately; burial-tax date ≠ death date.
- **Pre-1811 Notarial Archives (`SAA 5075`, `HGA`, `RAD`, `HUA`) & *Ondertrouw* Scans:**
  - Collect *every* banns entry (a widower's remarriage names the prior wife; Hebrew and vernacular signatures separate namesakes across 6+ spelling variants; in Ashkenazi families, children were not normally named after a living parent).
  - *Kwijtscheldingen* (property transfers) bracket life spans via purchase and heirs' sale.
  - High-yield notarial deeds (partially indexed; often principal parties only): ***Non-prejuditie*** (heirs arranging burial without accepting estate — often gives exact death day like *"op gisteren"*), ***Kwitanties*** (estate receipts, heirs/shares/sailors' wages), ***Procuraties*** (distant kin/hometowns), ***Attestaties*** (age/ship/neighbors), ***Testamenten*** (wills bracketing exact death windows between will date and widow remarriage/receipt date), ***Huwelijkse voorwaarden*** (marriage contracts), ***Boedelscheidingen***, and ***Desolate Boedelskamer*** (insolvency files listing assets, creditors, and sureties). Pushing past parish-register walls via `SAA 5075` scans yielded 19 new people and 15 scan-inspected acts in a single focused wave.
- ***Memories van Successie* (1818–1927):** Estate tax declarations indexed via *Tafel V-bis* (from 1856; date = declaration filed, `"O"` = no taxable estate). Lists every legal heir, married daughter's married surname, and residence (best marathon run proposed `21` people). Caveat: pre-1878 direct-line estates were generally exempt, and scan links often open at frame 1 of the volume.
- ***Weeskamers* & *Voogdijakten*:** Search around each parent's death and before a widow's remarriage; guardians were frequently paternal and maternal uncles (though never assume kinship without proof).
- **Frisian Pre-1811 Ecosystem (Tresoar / AlleFriezen):**
  - *Nedergerechten* & *Autorisatieboeken* (guardian/*curator* appointments — often the strongest parent-child proof before surviving baptisms; always inspect scans because indexes have swapped guardians and wards).
  - *Stemkohieren* (1640, 1698, 1728 — track a specific vote number across editions; owner ≠ occupier) and *Quotisatiekohieren* (1749 near-census household size, occupation, and tax; poor-relief households often omitted).
  - *Quaclappen* and *Floreenkohieren*: promising regional court/land series, not yet empirically benchmarked in the marathon — verify scope in the Tresoar inventory first.
- **Denominational *Lidmatenboeken*, *Attestaties* & Pre-1811 Denomination Boundary Check:**
  - **Mandatory Denomination Boundary Check:** Before merging same-name pre-1811 generations, verify that Catholic vs. Protestant (Reformed/Lutheran/Mennonite) registers actually match. Never link a Protestant baptism to a Catholic family line solely on matching surname and town — leave mismatched-denomination candidates explicitly unlinked in open leads unless a conversion or mixed-marriage record proves the bridge.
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
- **Dutch *Nationale Militie* (1815–1915) Physical-Description Mining & *Schutterij*:** Search provincial *Militieregisters* / *Lotingsregisters* and AlleFriezen / Nationaal Archief *Stamboeken* around age 19–20 to extract physical descriptions (*signalementen*: height/*lengte*, eyes, hair, face shape, notable marks), trades, draw numbers, brother-service exemptions, and primary proof of both parents. Respect `images.memorix.nl` `robots.txt` rules when harvesting scans, and watch out for remarks describing a paid *substitute* rather than the conscript.
- **German WWI *Verlustlisten* (CompGen DES):** Search spelling variants with wildcards and **always inspect the page scan**, scrolling back to earlier pages for the unit heading. Cross-check birth dates against civil birth notices.
- **WWII, Colonial War Archives & Physical Reading-Room Checklist Protocol:** Cross-verify at least three independent record classes — discovery portals (**Netwerk Oorlogsbronnen**), memorial/camp archives (**Arolsen Archives** open scans, **War Graves Foundation / *Oorlogsgravenstichting*** dossiers, **Joods Monument**, **Erelijst van Gevallenen**, **Oranjehotel**, **Westerbork**, **Neuengamme**), **colonial war & internment records** (Japanese POW / civilian internment cards, resistance holdings, and women's/resistance archives such as **Atria**), and **postwar municipal civil death registers** of the last Dutch residence (*overlijdensakten op last van de rechtbank*, 1947–1951).
  - **Restricted National War Archives & Printable Reading-Room Checklists:** Respect the legal and practical boundary of restricted war archives (for example, the Dutch **CABR `2.09.09`** / `oorlogvoorderechter.nl` public name index vs. physical reading-room inspection terminals at Nationaal Archief / NIOD). Never attempt automated scraping of restricted portals; instead, cross-check the public index and generate a printable **`cabr_niod_reading_room_checklist.md`** containing exact archive codes, inventory numbers, names, and statutory opening dates for an authorized in-person reading-room visit.
  - **Holocaust & Postwar Civil-Death Conflict Protocol:** When memorial portals (Joods Monument / Oorlogsbronnen) and postwar court-ordered municipal civil death acts disagree by days or sub-camp (e.g., Monowitz vs. Auschwitz), **never silently overwrite**. Download and visually read the primary postwar civil death scan, record the primary legal date and court-order registration date, and transparently document any camp-record or memorial-portal variant alongside its source citation.
  - **Wartime Identity & Repatriation Card Micro-Paleography:** Inspect original **Allied Military IDs, forged wartime cover papers, foreign police registration cards, and *Cartes de Rapatrié*** at high zoom: they preserve physical descriptions (height, eye/hair color, distinguishing marks), exact transit/repatriation waystations, ration/consulate stamps, and dated autographs that humanize biographies. Handle camp/medical/sensitive records with strict restraint.

### 2.9 Hebrew Epigraphy & Jewish Community Archives
- **Epitaph patronymic chains:** Hebrew gravestones (*Het Stenen Archief*) typically state the father's (and sometimes mother's) Hebrew name, bridging missing civil links. Transcribe line by line, check for acrostics spelling the deceased's name, use children's stones to recover parents' Hebrew names, and convert Hebrew dates yourself (remembering the Jewish day starts at sunset; printed translations frequently err by a day).
- **German-Jewish & Prussian records:** Pair the 1846 Prussian *Namenslisten* (modern LWL scholarly editions) with *Handelsregister* notices (partners, widows, *Prokura*), local Westphalian/Rhineland press via DDB METS (`zeitpunkt.nrw`), *Compact Memory*, and exile notices in *Aufbau*. When *Epidat* presents an Anubis challenge, stop automation and pivot to LWL monographs or manual lookup.

### 2.10 Local High-Resolution Scan Paleography & Offline Visual Forensics Waves
Never treat downloaded 17th–19th-century scans, photo albums, or family monographs as decorative wallpaper. Schedule dedicated **offline paleography & visual-forensics waves** (zero network calls, zero 429 risk) after every 2–3 discovery waves:
- **Band cropping & enhancement:** Select `2,000–8,000 px` scans (never overwrite originals). Slice into overlapping horizontal bands (heading, body, witness block, signatures, margins) with Pillow (`ImageOps.exif_transpose`, grayscale, `autocontrast`, `2–3×` Lanczos zoom) and transcribe literally (`[...]` unread, `[?]` uncertain) before interpreting.
- **High-value payoffs:** Catches index/monograph errors (wrong years, misindexed guardians, scribe self-corrections in margins), reveals premarital acknowledgments and notarial parental consents, tracks **multi-generational literacy** (marks/crosses → fluent signatures), and enables **comparative signature plates** across decades (warning against splitting one widow who signed under three spelling variants).
- **Offline Visual Forensics (3 zero-cost portrait & dating tactics):**
  1. **Disk-Orphan Portrait Reconciliation Audit:** Cross-check `public/portraits/` and album crop folders against `familyArchive.json` records with `portrait == null` (and unlinked multi-age crops for `person.gallery`) to recover verified portraits sitting unlinked on disk.
  2. **19th-Century Photographer Atelier Backmark Dating:** Read studio imprints, branch addresses, and decorative reverses on *cartes de visite* and cabinet cards to narrow undated portraits to exact decades and bridge inter-city migration links.
  3. **Monograph & Album Plate Cropping:** Zoom-extract wedding, ceremonial, and architectural plates embedded inside family monographs and PDFs with exact source page provenance and verbatim handwritten verso transcriptions.
  4. **Brightness-Histogram Plate Pre-Scanner (Negative-Sweep Automation):** Before running expensive OCR or manual plate hunting on multi-hundred-page historical PDFs, run a fast automated brightness-histogram / halftone variance pre-scan across pages. Confirming `0` photographic halftone plates skips text-only editions in seconds and logs a negative-sweep confirmation so future waves never re-scan the same book.
  5. **Whole-Word Boundary Matching (`\b<place>\b`) for Place-Artifact Synthesis:** When associating historical place names with archival records, artifacts, or OCR transcripts, always match with whole-word regex boundaries (`\b<place>\b`) — never raw substring `in` checks — to prevent false positives where short town names match inside unrelated words or surnames.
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
Empirical lessons from 49 consecutive waves (`110/110` completion once stabilized):
- **Tight mission scope (1 API family per agent):** `3–5` targets per specialist, one method and **one API family** per worker (mixing 4+ distinct source classes into one 6-minute agent causes the first productive API to consume the whole budget), target completion in `~6 min` (`420–600 s` hard timeout), max `12` tool calls.
- **Subprocess safety:** Always pass `stdin=subprocess.DEVNULL` (prevents interactive CLI hangs), log to a per-agent file, and use process-group termination on timeout.
- **Atomic checkpoints & true resume:** Write `{id}.partial.json` by `120 s` via temp-file + `fsync` + atomic rename, and publish final `{id}.json` only after schema validation (avoid naive `size > 200 bytes` skipping, which can misclassify a partial checkpoint as complete). Retry a transient worker failure at most once after a fresh quota check.
- **Anti-payload-blowup rule (`responses_input_too_large`):** Never dump raw HTML, XML, base64 images, or full archive JSON to stdout. Parse inside Python and emit **≤ 12 compact lines** (with a hard byte cap) summarizing IDs, counts, flags, and output paths.

### 3.4 Dynamic Broker Concurrency & Zero-Colleague-Bleed Law
Before **every** wave launch or retry, inspect live local and cloud quotas across both providers (`waigents profiles --provider <codex|claude> --json` and `waigents cloud accounts --provider <codex|claude> --json`). Always spend soonest-expiring personal/target windows first, and **never** let concurrent cloud bursts spill onto colleague accounts.

Check `routing.rank`, `routing.lastResort`, `routing.saturated`, and `routing.activeRequests` under a serialized admission lock:

| Target 5-Hour Usage | Maximum Concurrent Local Cloud Launchers | Operating Rule |
|---|---|---|
| **`< 70%`** | **`≤ 6` total** (e.g., 2 pools × 3 workers) | Confirm `routing.rank == 1` and `activeRequests` after each admission |
| **`70% – 85%`** | **`2–3` total** (`activeRequests ≤ 1–2`) | Prevents broker `saturated: "session"` from flipping target to `lastResort` and overflowing to colleagues |
| **`85% – 88%`** | **Buffer / drain** | Let active workers finish; hold new cloud launches |
| **`≥ 88–90%`** (or **`week ≥ 98%`**) | **`0` (STOP)** | Stop cloud launches immediately; switch to an isolated eligible local profile or wait for reset |

**Hard overrides at any level:** Immediately halt cloud admission if `saturated: "session"` appears, `lastResort: true` occurs even at `activeRequests == 0`, or telemetry is missing/stale. Remember broker concurrency and archive HTTP pacing are independent: 6 LLM workers never justify 6 simultaneous hits to one archive host.

### 3.4.1 Multi-Agent Broker Fleet Reliability & Congestion Laws
Empirical lessons from sustained multi-track vision and essay swarms:
- **Polite `MAX 2` Concurrent Broker Workers per Swarm Track:** Cap each swarm track at **`MAX 2` concurrent broker workers** (passing `4–5` pre-resized scans per call, issuing parallel `Read` calls followed by parallel `Write` calls). Higher fan-out triggers `300 s` `slotWaitMs` `504` storms and broker quota-pacing penalties that reduce net throughput.
- **3-Doc Lean Mini-Batches for Codex Vision (`22×` Quota Win):** For Codex Pi visual paleography, never pack 9–27 images into one session (which causes 40-minute prune loops); run 3-document mini-batches (`<= 6` images on Turn 1, structured JSON on Turn 2). See [paleography-consensus.md](paleography-consensus.md) (§2).
- **Single-Turn `--tools ""` + Split Pass 1 (NL) → Pass 2 (EN) for Long-Form Essays:** When authoring long-form essays (`> 1,000` words), pre-bundle all verified evidence directly into a single-turn `--tools ""` prompt and split generation into **Pass 1 (`NL`) → Pass 2 (`EN`)** to prevent `32K` output/context `400` errors.
- **Programmatic Zero-Unverified-Year & Zero-Living-PII Gates With Automatic Single-Item Repair:** Run deterministic Python checks over every generated essay/biography batch verifying zero unverified years and zero living-person PII leaks; automatically route any single failing item to a targeted single-item repair pass instead of regenerating the whole batch.

### 3.5 Four Non-Negotiable Post-Wave QA Gates
Enforce all four gates before merging any wave into the canonical dataset:
1. **Gate 1 — Zero Unproven Namesakes:** Exclude any militia, VOC, burgher, or press hit lacking ≥ 2 independent kinship identifiers; never guess a first name for *"Mrs {surname}"*.
2. **Gate 2 — File Integrity, Byte Dedup & Visual Contact Sheets:** Verify HTTP status, MIME, magic bytes, and full decode via `with Image.open(path) as im: im.load()`. Deduplicate by file-byte MD5/SHA-256 across all prior waves, render labelled contact sheets (`≤ 6–8` tiles per sheet) and visually inspect **every** new image to reject *"Digitalisering volgt nog"* placeholders, front-page masthead traps, and recompressed duplicates — logging rejected filenames in wave-scoped `skip_media_basenames`.
3. **Gate 3 — Zero Aggregator Leakage:** Assert `0` `openarchieven.nl` / `openarch.nl` URLs across all `sources`, `artifacts`, `footnotes`, and narratives **and** `0` OpenArchieven mentions inside `sources[].repository`, verifying every cleaned custodian label and destination permalink.
4. **Gate 4 — Periodic Forensic & Bilingual Audit (Every 4–5 Waves):** Run a dedicated audit verifying `0` duplicate IDs, `0` ancestry cycles, `0` broken references, `0` P0/P1 biological-chronological anomalies, `0` living-person `notes`/PII leaks, `0` unsubstantiated `isLiving=false` flags for post-1925 births, and `100%` paired NL/EN coverage (including occupations and events, not just biographies) on the **rebuilt** artifact.

---

## 4. Empirical ROI Summary Table

Yields reflect empirical observations across 66 iterative waves (420+ agent reports before merge deduplication; recursive waves 49–66 achieved `0` HTTP `429`s across 2,800+ paced Delpher calls, `100%` Globe place coverage, `100%` direct-ancestor museum biography coverage, `0` OA leaks, and `0` MD5 duplicates). Counts measure quantity, not genealogical leverage — a single guardianship, notarial will, inventory PDF, or vowel-shift civil act can unlock more than twenty infant death records.

| Strategy | Best For | Primary APIs / Records | Typical Yield | Common Pitfalls |
|---|---|---|---|---|
| **Private Dossier OCR & Audio Transcription** | Project launch; nicknames, stories, photo captions, leads | Apple Vision OCR (2-up spread split), diarized Whisper/Scribe, sidecar `.md` | **Highest overall:** 237 people & 256 enrichments from 427 files | Merged 2-up gutters, speaker-label resets across files, copied typescripts, living-speaker consent |
| **Single-Quoted-Phrase Delpher JSRU (`≥ 1.9 s`)** | Rich biographies, obituaries, council/business/maritime press & periodicals | `jsru.kb.nl` (`"exact phrase"`, `DDD_artikel` / `DTS_document`) + `resolver.kb.nl` `:ocr` | **Highest biographical ROI:** 0 HTTP `429`s across 2,800+ consecutive calls | Unquoted terms or `AND` between quoted phrases silently return `0` hits; using `DPO` instead of `DTS_document` |
| **Household Cards & Population Registers** | Dated addresses, migration trails, missing infants (1850–1939) | Municipal *Gezinskaarten* / *Bevolkingsregisters*, OpenArchieven 1.1 | 0–1 new people; 3–4 rich enrichments per run | Clerk role errors (*abusief*), street renumbering, *erkenning bij huwelijk* mistaken for birth typo, living children on cards |
| **Marriage Supporting Papers (*Huwelijksbijlagen*)** | Parents' death dates, foreign origins, sworn birth substitutes | Municipal *Huwelijksbijlagen*, *akten van bekendheid* | Sporadic but decisive (0–9 people/run) | Cited in marriage act but filed in separate inventory |
| **FAN-Club, Witnesses & Church DTB / *Lidmaten*** | Breaking maternal brick walls, proving siblings & migrations | DTB baptisms/banns/burials, *Lidmatenboeken*, *attestaties* | Median 2 people (up to 12); high hit rate | Colleague/clerk witnesses mistaken for kin; **Catholic vs. Protestant denomination mismatch** |
| **Reverse Address, Shop & Anniversary Press** | Bridging post-1939 gaps & OCR-garbled surnames | *Adresboeken*, *Telefoonboeken*, regional `courant.nu`, *Handelsregister*, CBG | High biographical detail; rare new people | Same-street namesakes, 1-yr directory lag, living-person privacy & rights |
| **1811–1812 *Naamsaannemingen*** | Patronymic regions (Friesland/North/East); full households | AlleFriezen / Tresoar, municipal archives | Up to 20 people in a single focused run | Uneven regional survival, estimated ages, signature on next page |
| **Pre-1811 *Impost op het Trouwen & Begraven*** | Socio-economic wealth brackets & cross-city marriage links | Holland *Gaarderregisters* (`rad`, `hga`, `saa`, `nha`, `srt`) | 0–3 people; strong social-mobility context | ƒ 30 ≠ automatic patrician status; *pro Deo* filed separately; burial ≠ death |
| **Amsterdam *Ondertrouw*, *Kwijtscheldingen* & *Notarieel*** | Exact pre-1811 deaths, insolvencies, foreign origins, estates | Stadsarchief Amsterdam (5001, 5062, 5075, *Desolate Boedelskamer*) | Few people, extraordinary depth per deed | 6+ surname spellings, partial indexing (principals only), namesakes |
| ***Memories van Successie* (1818–1927)** | Married daughters' surnames, emigrants, full heir trees | Provincial archives, Nationaal Archief, *Tafel V-bis* | Up to 21 people in best indexed run | Pre-1878 direct-line exemption, wrong tax office, scan opens at frame 1 |
| ***Weeskamers* & Frisian *Autorisatieboeken*** | Pre-baptism parentage, maternal uncles, second spouses | Municipal *Weeskamers*, Tresoar *Nedergerechten* / *Autorisatieboeken* | Multi-generation breakthroughs from single entries | Index swapping guardians & wards; assuming guardian = uncle |
| **Frisian *Stemkohieren* & 1749 *Quotisatiekohieren*** | 17th–18th c. property votes, household size, tax wealth | Tresoar / AlleFriezen | Mostly context & candidate parents | Owner ≠ occupier; poor-relief households omitted; patronymics |
| **1832 Cadastre (*OAT* + *Minuutplan*) & *Waterschappen*** | Exact houses, mills, farms, dike/dredging contractors | HisGIS, provincial OAT, *waterschap* archives, `repository.overheid.nl/sru` | Precise parcel/trade proof when OAT read | Seasonal HisGIS maintenance `403`s; downloading map without OAT link; handwritten OCR |
| **G6–G9 Sibling & Vowel-Shift Phonetic Loops** | Completing 1780–1880 families & cracking brick walls | OpenArchieven 1.1 (1 surname + `a↔e`/`ij↔y↔ei`/`oe↔u`/`c↔k` + `archive_code=`) | **Median 12 people/wave** (67 new people across Waves 49–59) | Stopping at first 100 hits; 1-parent matches; patronymic homonym conflation; missing vowel-shift variants |
| **Institutional Photo Banks, Colonial & Architectural Visuals** | Architecture, monuments, colonial ports, vessels, townscapes | Rijksmuseum API, SAA Memorix, RCE Beeldbank, Leiden KITLV (PD 1.0), MAS Antwerpen/Europeana (CC0), HNI/BONAS, NA Anefo IIIF | **Very High visual ROI:** 160 visually-verified originals & 100% Globe place coverage across Waves 49–59 (`0` dups) | Auto-cropping unlabelled group photos; Wikimedia `429` on file download; raw NA handle HTML; substring place matching |
| **Academic Monographs & DOI Bibliographies** | 19th/20th-c. scientists, biologists, actuaries, economists | WUR eDepot (`edepot.wur.nl`), Crossref (`api.crossref.org`), OpenAlex (`api.openalex.org`) | **High ROI:** full institutional PDFs (zero-429) + 28+ verified DOI records/wave | Publisher paywalls/`503` on downstream PDF fetches (retain DOI metadata cleanly) |
| **Parliamentary & Official Publications SRU** | Public servants, tributes, royal decrees, state tenders | `repository.overheid.nl/sru` (`sgd` + `officielepublicaties`, `kst-*` / `stb-*`) | **High ROI:** reliable zero-429 official Kamerstuk & *Staatsblad* PDFs | Filtering `dt.type="Staatsblad"` instead of `dt.identifier=stb-*`; tender ≠ contract |
| **Nationaal Archief Inventory PDFs** | Mapping colonial, maritime, or overseas family paper collections | Nationaal Archief collection inventory PDFs (`toegangsnummer`) | **High Lead ROI:** exact inventory numbers for letter books & cashbooks | Confusing inventory entry with digitized scan; follow up in reading room |
| **International Museum & Auction Provenance** | Artists, dealers, architects, collectors, scientists | RKD Triply SPARQL (URI-first), Rijksmuseum, RMO, HNI, Heidelberg, Internet Archive | 0 new people; ~5 sources & 3–4 verified images/run | RKD `FILTER(CONTAINS(...))` timeouts; garbled OCR inv. numbers; attribution vs fact |
| **Maritime & Colonial Forensics** | Sea captains, shipwrecks, overseas postings & voyages | *Marhisdata*, *Lloyd's Register*, VOC ledgers, *Regeringsalmanak*, HAL/SMN | Rich biographies; almost 0 new people (20/21 runs) | Massive VOC namesake noise; renamed ships; initials-only manifests |
| **Military, WWI & WWII Forensics** | Physical descriptions, exact birth/death dates, wartime fate | *Militieregisters*, CompGen DES *Verlustlisten*, Oorlogsbronnen, Joods Monument, postwar civil death acts | 0 new people; median 3 rich enrichments/run + settled WWII date conflicts | Substitute remarks in militia; silently overwriting memorial vs. postwar civil death dates |
| **Hebrew Epigraphy & German-Jewish Press** | Patronymic chains, maternal Hebrew names, commercial life | *Stenen Archief*, DDB METS → `zeitpunkt.nrw` inner pages, 1846 *Namenslisten*, LWL PDFs, *Aufbau* | Median 2–3 people & 9–10 sources (Wave 51: 4/4 inner pages, 0 mastheads) | DDB front-page masthead trap; `zeitpunkt.nrw` intermittent timeouts; *Epidat* Anubis block |
| **Local Scan Paleography & Offline Visual Forensics** | Fixing index errors, misfiled names, orphan portraits, CdV atelier dates, wartime IDs, monograph crops | Downloaded `2000–8000 px` scans, `public/portraits/` audit, CdV backmarks, wartime IDs, brightness-histogram PDF pre-scan | **Very High zero-429 ROI:** 8 new kin + 4 signature plates + 9 Tier-1 crops in Waves 50C/50D | Low-res scans (`640 px`); overconfident AI reading without second check; omitting verso provenance |
| **Periodic Forensic & Bilingual Audit Waves** | Protecting graph integrity, privacy & NL/EN parity | Automated dataset validators + visual QA | Prevents P0/P1 defects rather than adding nodes | Checking file existence instead of content; forgetting to audit rebuilt output |

### Recommended Research Wave Sequence for a New Family Archive
1. **Wave 0:** Full-corpus private dossier OCR + local oral-history transcription + sharded deep reading.
2. **Wave 1:** Civil vital-record lock (G1–G5) + household cards (*Gezinskaarten*) + *Huwelijksbijlagen*.
3. **Wave 2:** Systematic G6–G9 sibling expansion loops + FAN-club witness tables.
4. **Wave 3:** Pre-1811 regional climbs (*Naamsaannemingen*, DTB, *Impost*, *Notarieel*, *Weeskamers*, *Autorisatieboeken*).
5. **Wave 4:** Specialist enrichment (museums/RKD, maritime, military/WWI–WWII, regional & German press via METS, Hebrew epigraphy, 1832 cadastre).
6. **Every 2–3 waves:** Offline **Local Scan Paleography Wave** on newly downloaded high-res scans.
7. **Every 4–5 waves & pre-release:** Full **Forensic, Privacy, Zero-Aggregator & Bilingual Completeness Audit** (Gates 1–4).

---

## 5. Recursive Self-Improvement (RSI) Engine & Diminishing-Returns Stop Rule

Treat both archival discovery and web-app engineering as a **compounding closed-loop system**, not a linear checklist. Run the 6-Step RSI Loop at the end of every wave or engineering cycle, and run a formal **Institutionalization Pass** after every major plateau (every 3–5 waves or performance/QA cycle).

### 5.1 The 6-Step RSI Loop (Research Waves & Software/UX Cycles)

| Step | Research Wave Execution | Software, Performance & UX Cycle Execution |
|---|---|---|
| **1. Measure** | Record a wave scorecard tracking per-channel `new_people`, `person_updates`, `verified_sources`, `visual_originals`, `http_429`, `duplicate_rate`, and `corrections_caught`. | Measure real browser & Worker telemetry: `payload_gzip_kb`, `304` latency, Worker `heap_mb`, `cls` across `NL ↔ EN` & tabs, tap-target pass rate (`>= 40×40px`), and `0` console/page errors. |
| **2. Detect Saturation & Silent Failure Modes** | Flag channels hitting high duplicate rates or low novel yield, AND diagnose silent failures (unquoted multi-word CQL returning `0`, wrong collection IDs like `DPO` vs. `DTS_document`, rapid bursts triggering `429`, flattened-OCR column shifts). | Catch silent regressions and viewport blind spots (e.g., `390px` iPhone QA missing `360px` Android orb overlap, SPA fallback serving `200 OK index.html` on missing `/icons/*`, numeric `gallery[].year` crashing `.split()`). |
| **3. Pivot / Invent Novel Channel or Architecture** | Instead of repeating saturated queries, climb to an untested institutional API or record class: `DDD_artikel → DTS_document → SGD → Pre-1811 Notarial → Nationale Militie → KITLV IIIF / Museum APIs / Scholarly DOIs`, or trigger the **IIIF Self-Healing Loop** (`lowres_reacquisition_queue.json` → `full/2400,/0/default.jpg`). | Jump to a higher-leverage architectural tier rather than micro-tuning a saturated layer: `mode=full → core-v3 (-56% gzip) → boot-v1 + IndexedDB SWR (~94% smaller cold payload, 19 ms cold / 15 ms warm IDB paint)`, or `ASSETS → R2-first + getScopedArchiveDatasetFromDb() (-45% heap)`. |
| **4. Turn Every Caught Bug Into a Permanent Gate** | **Never catch the same error twice.** Every forensic catch (post-death marriage, child-marriage leak, living-person name leak in deceased bio, duplicate story cover, synthetic placeholder URL) becomes a deterministic build/validator assertion before closing the wave. | Convert every visual/runtime bug (`non_str_gallery_years == 0`, `360px` orb clearance, `PUBLIC_PWA_ASSET_MIMES` exact allowlist, `CLS <= 0.004`, `asym == 0`, `dangling_media == 0`) into an automated CI or QA gate before deploy. |
| **5. Cross-Vendor Review & Forensic Re-Reading** | Pair biography/essay drafting with primary-source **forensic conflict logging (`conflictsAvoided`)** so writers flag misattached events, copied second-wife dates, or denomination mismatches instead of smoothing them into prose. | Pair implementation with an independent **cross-vendor read-only audit** (Codex/Astra builds ↔ Claude/Opus reviews, or vice versa) over the full diff and live telemetry. |
| **6. Institutionalize Into the Skill** | Distill proven query syntax, rate limits, failure walls, ROI benchmarks, and permanent invariants back into this skill handbook and the anonymized starter kit so the **next** family archive starts at Wave 66 quality on Day 1. | Sync generic performance, security, PWA, and UX hardenings back into the anonymized starter kit (passing a zero-leak privacy audit before push). |

### 5.2 Diminishing-Returns Stop Rule (Knowing When to Stop Broad Waves)
Broad automated research waves compound rapidly early on, then naturally flatten once open digital indexes are exhausted. **Stop broad automated sweeps** on a branch or channel when any of these criteria trigger:
1. **Consecutive low-yield plateau:** Two consecutive properly paced, control-tested waves on the same API family yield `> 50%` duplicate/already-archived hits or `0` new direct-ancestor breakthroughs.
2. **Archival horizon reached:** Surviving open civil/church/notarial indexes terminate at the pre-register horizon (typically 17th–18th c.) or cross into non-digitized foreign/private archives.
3. **Statutory privacy wall:** Remaining branches are restricted or potentially living (§2.3). This stops archival discovery, not offline validation or the bounded §6.4–§6.5 tracks.

**Where to pivot once broad waves stop:**
- **Targeted foreign or reading-room archives:** Prepare concise archival-request dossiers (exact *toegangsnummer*, inventory number, folio) for physical reading rooms or foreign municipal registries.
- **Family-contributed oral history & photo albums:** Use the authenticated contribution inbox and WhatsApp personal invite links to collect living-family stories, verso inscriptions, and high-res album scans.
- **Source-to-Markdown transcription & narrative enrichment:** Deepen offline local scan paleography, sidecar `.md` transcriptions, Master Family Essays, and place histories.
- **Product UX, speed & documentary films:** Shift engineering cycles to perceived speed (`mode=boot` + IndexedDB SWR), mobile ergonomics (`360px`–`390px`), and curated multi-voice motion-design documentary films.

### 5.3 Adversarial Forensic RSI (Iterative Sampling & Disproof Loop)
**Why Expansion-Only RSI Is Not Enough:** Sustained expansion waves grow node and source counts rapidly, but once digital indexes saturate, expansion-only RSI silently amplifies **confirmation bias** (trusting legacy `confirmed` tags), **homonym pollution** (attaching an ancestor's primary act to a younger same-name relative), and **secondary-book stacking** (counting a 1929 book, a 2014 genealogy, and a reading summary as three independent proofs). Every mature family archive must therefore pair expansion with an **Adversarial Forensic RSI Loop**:

1. **Step 1 — Stratified High-Risk Sampling:** Draw fresh, unexamined record slices across **six high-risk strata** rather than sampling uniformly:
   - *Pre-1750 ancestral bridges* (where patronymics, parish gaps, and secondary books dominate).
   - *Same-name homonym pairs sharing sources* (e.g., grandfather and grandson with identical given + surname).
   - *`oral_testimony` chains* (links supported primarily by family interviews or memory rather than civil acts).
   - *Event-vs-lifespan boundaries* (compare both global `events[]` and nested `person.events[]` near birth and death).
   - *`company_entity` & posthumous legacy events* (commercial registers, firm transfers, or memorials referencing a deceased founder).
   - *Flagship story & headline claims* (multi-generation claims, wartime dates, and prominent career narratives).
2. **Step 2 — Independent Cross-Vendor Read-Only Disproof:** Dispatch strictly CLI-enforced `--read-only` high-reasoning auditors (`gpt-6.3-astra high` ↔ `claude-opus-5-6 high`) supplied with **neutral extracted evidence packs** plus read access to raw primary transcripts/scans. Explicitly instruct the auditor to **disprove** overstated links, date claims, and certainty ratings rather than confirm them.
3. **Step 3 — Dual Fix (Data Remediation + Permanent Validator Gate):** Never patch a record manually and walk away. For every verified defect, apply **both**:
   - **Data fix:** Correct or downgrade the record/edge honestly (separating `identityConfidence` from `fatherLinkConfidence`/`motherLinkConfidence`, moving `oral_testimony` out of `primary_archive`, tagging `company_entity`/`posthumous_legacy`, softening overstated prose).
   - **Permanent validator gate:** Codify a deterministic rule in `probabilistic_validator.py` / CI ([data-architecture-and-storage.md](data-architecture-and-storage.md) §3) so that entire error class can never recur in future waves.
4. **Step 4 — True Convergence Stop-Rule & Mandatory ARSI Convergence Ledger:** Maintain a cycle-by-cycle **ARSI Convergence Ledger** ([data-architecture-and-storage.md](data-architecture-and-storage.md) §3.5) tracking sample size, models used, new P0s, new P1s, source reclassifications, primary breakthroughs, new permanent validator gates, and convergence status. **Never stop after a fixed cycle count** if a fresh sample still uncovers substantive new P0 or P1 defects — remediate, add permanent validator gates, and repeat on a fresh untouched stratum (`Opus 5.6 high` + `Astra 6.3 high`) until a fresh stratified sample returns **`0` P0 and `0` substantive P1s**.

#### Mandatory ARSI Convergence Ledger

Append one row per cycle to the private `research/arsi-convergence-ledger.md`. Track sampled IDs privately to prevent reuse. Record the total P1 count and substantive subset (changes to identity, parentage, chronology, evidence strength or privacy). Unresolved disputes, exhausted samples or missing CLI-enforced `--read-only` reviews are **blocked**, not converged.

| Cycle | Sample | Models | New P0s | New P1s | Source Reclassifications | Primary Breakthroughs | New Permanent Validator Gates | Convergence Status |
|---|---|---|---:|---|---:|---:|---|---|
| N | Size + untouched strata | Opus 5.6 high + Astra 6.3 high | Count | Total / substantive | Count | Count | Rule + regression test | Iterating / blocked / converged |

#### Validator v5 Permanent Gates (12/12 Non-Circular Checks)

- **Gates 1–3 (Non-circular evidence hygiene):** Recompute scores from evidence with zero `confirmed` floor. Weight `oral_testimony` at `1.35` linked / `1.00` otherwise; testimony and secondary material alone cap at `84`. Count the strongest item per derivative `evidenceCluster` once. Never infer `fatherLinkConfidence` or `motherLinkConfidence` from `identityConfidence`; explain gaps in `certaintyNotesNl` / `certaintyNotesEn`. Strip context illustrations (museum prints, topographical plates, portraits) and `unproven_namesake` records from proof scoring, while preserving genuine primary archives (e.g., 1832 cadastral OAT/Minuutplans, archival letters/ledgers in institutional collections).
- **Gates 4–6 (Secondary-portal & newspaper classification + URL-twin consistency):** Classify secondary portals before scoring: Wikipedia, Wikidata, Geneanet, CompGen/DES, Oorlogsbronnen, Joods Monument, Stenen Archief, secondary museum/artist portal summaries, published pedigrees, and derivative research notes cannot remain `primary_archive`. Classify Delpher, DDB `zeitpunkt.nrw`, and regional `courant.nu` press clippings as `newspaper` (except official government gazettes such as *Staatscourant* royal decrees or physical archival letters/civil death registers that merely mention a newspaper). Enforce **URL-twin type consistency**: identical normalized institutional URLs across sources must not drift between `primary_archive` and `newspaper`/`secondary`.
- **Gates 7–9 (Global + nested chronology, exact dates & subject ownership):** Check global `events[]` and nested `person.events[]` independently. Interpret `aft.` / `bef.` as bounds, `ca.` as approximate, and `bap.` as baptism (never exact birth, and never store an estimated year as `YYYY-01-01`). For non-personal acts only, record `entityScope: posthumous_legacy|company_entity|memorial|estate`. Reject contradictory `YYYY-MM-DD` / `YYYY-MM` birth and death dates at shared precision, foreign-person `Death` leaks, parent-attached child `Birth` events, and `Burial` dates stored as `Death` dates.
- **Gates 10–12 (Foreign marriage registration, prose/story consistency & living-status):** Separate foreign marriages from later Dutch municipal transcription/registration dates (`Marriage` vs. registration `Document`). Catch **story-to-person birth-year mismatches** (while exempting ship/firm/will titles and multi-person namesake years), **bio/event stale date contradictions** (e.g., cleared marriage dates lingering in prose or mixed-language event strings), and **living-person missing-death / stale-living anomalies** (rolling `110y` cutoff + confirmed deceased records). Maintain a synthetic unit-test suite covering all 12 gates so no gate regresses silently.

---

## 6. Per-Person Consistency, Hop-First Depth, Disproved Namesakes, Full-Text Indexing, Living Branches & Parentele (v8.7)

### 6.0 Mandatory BFS Hop-1 → Hop-5 Priority Law (Depth Before Distant Breadth)
Unbounded breadth waves routinely add hundreds of Hop 8–16 distant collaterals with empty biographies (`< 20 chars`) and unarchived URLs while close relatives at Hop 3–5 around the root person still lack portraits, complete biographies, or primary obituary scans. Before launching any Hop 6+ expansion wave:
1. Compute the exact undirected **BFS hop distance** from the root person (`fatherId`, `motherId`, `childrenIds`, `spouseIds`).
2. Emit a per-hop scorecard (`Hop 0 → Hop 5`) tracking `total`, `portraits_present`, `empty_bios (< 20 chars)`, `thin_bios (20–79 chars)`, and `sources_missing_local_copy`.
3. Enforce **depth before distant breadth**: close `Hop 0 → Hop 3` gaps first, then `Hop 4 → Hop 5`, and enforce `hop_0_5_empty_bios == 0` in `probabilistic_validator.py --strict` (Validator v6).

### 6.1 Per-Person Source Exhaustiveness Scorecard (`person_coverage_audit.py`)
Channel-by-channel research waves naturally concentrate evidence on prominent relatives while leaving hundreds of direct ancestors or collaterals with only a single record. Complement channel sweeps with a deterministic **Per-Person Source Exhaustiveness Scorecard** across six era-adjusted gates for every deceased person:
1. **Primary institutional record** (civil act post-1811, DTB/notarial pre-1811, or population register).
2. **Birth or baptism documentation** (date + holding-institution record).
3. **Marriage documentation** (whenever `spouseIds` is non-empty).
4. **Death or burial documentation** (whenever deceased or born before the rolling 110-year cutoff).
5. **Local preserved copy** (at least one linked source with `archivedCopyUrl`, `pdfUrl`, or `scanImageUrl`, or a linked artifact).
6. **Biographical & visual depth** (for post-1850 adults: newspaper/career/monograph sources; for 1860–2025 deceased adults: portrait availability audit).

Group scores by **Direct Ancestors (`kwartierstaat`) vs. Collateral Relatives × Era × Branch**, and drive targeted catch-up waves from the highest-ROI under-documented list rather than repeating broad channel sweeps.

### 6.2 Disproved-Namesake / Unrelated-Families Dossier (`unrelatedLines`)
Whenever primary archives disprove a suspected link to a same-surname individual or branch, **preserve the negative proof** instead of discarding it or mixing it into the family graph:
- Store disproved namesake branches in a dedicated top-level `unrelatedLines[]` register (branch-scoped, strictly excluded from bloodline trees, kinship paths, and person counts).
- Record every traced generation, institutional permalink, comparison against the family bloodline, and honest methodological limit (e.g. a possible pre-1700 shared geographical origin).
- Surface `unrelatedLines` in a calm section of *Kroniek* AND inside the AI archivist's search tools so relatives and future research sessions immediately see why the namesake was excluded and never repeat the investigation.

### 6.3 Zero-Sampling 100% Full-Text D1 FTS Indexing & In-Document Tool Search
Never truncate or sample long PDFs, books, or archival dossiers in the AI archivist's search database (a 16-chunk or 80-chunk cap silently skips prefaces, *Toelichting* pages, and multi-hundred-kilobyte wartime volumes):
- Index **100% of every deduplicated transcript** (`raw-archive/transcripts/`, `max_chunks_per_doc = None`, deduplicating identical file copies by SHA-256) AND **100% of locally archived HTML source documents** (`public/sources/*.html`, strictly mapped to their authorized `tree_scope` via `asset-scopes.json`), always redacting personal emails and phone numbers before chunking — and **always rebuild semantic vector embeddings (`scripts/build_chat_search_index.py` → `chat-vectors.bin` / `chat-vectors-meta.json`)** alongside D1 FTS5 on every release wave.
- Always archive open institutional career/monograph PDFs locally in `public/documents/` with non-blank page-1 JPEG thumbnails in `public/documents/thumbs/` (`<= 800 px`, EXIF-stripped, inheriting exact parent-PDF branch ACLs in `asset-scopes.json`), full extracted/OCR'd Markdown transcripts (`pdftotext` or `tesseract -l nld+eng`), and local links alongside external repository URLs.
- Give the AI archivist's `read_document_content` tool BOTH contiguous `offset` paging AND an optional in-document `query` parameter so it can jump directly to matching passages inside 200–600 KB volumes without exhausting tool-call budgets.

### 6.4 Lawful Living Branches & Full-Cohort Open-Web Portrait Discovery
**Never scrape Facebook, Instagram, or LinkedIn, and never publish unconsented profiles, employers, or addresses.** The GDPR/AVG household exemption does not cover a shared multi-household web app. Map living branches in three tiers:
1. **Tier A — Historical bridge:** Deceased parents' and grandparents' records (CBG family notices, *Persoonskaarten*/*Persoonslijsten*, family genealogies) plus modern notices (§6.5).
2. **Tier B — Opt-in branch stewards (*Tak-beheerders*):** Invite 1–2 trusted contacts per collateral branch to verify it, add living descendants with consent, and share albums.
3. **Tier C — Minimal web nodes:** Store only name + optional birth year/branch relation. Keep private contact notes in the local vault.

**Two-Layer Living Portrait Discovery (only when the archive owner commissions it).** Never stop after sampling 10% of living descendants, and always prioritize **`Hop 0 → Hop 3`, then `Hop 4 → Hop 5`, before `Hop 6+`**:
1. **Build the cohort deterministically (with Private-Owner vs. Public-Kit Scope Split):**
   - *Public / default starter-kit posture:* select 100% of living **adults** (`>= 18y`) without a portrait; exclude minors and unproven adulthood; honor opt-outs.
   - *Owner-curated private invite-only family archive:* when the owner explicitly authorizes full family coverage including younger relatives (`--include-minors` / `owner_authorized_private_archive: true`), include all ages in the private queue while keeping every file strictly behind fail-closed auth (`["admin-only"]` or owner-approved branch scope) — NEVER in public repos, starter kits, or unauthenticated assets.
2. **Shard by BFS hop then branch:** Assign each eligible key once per track. Keep the identity map and private disambiguation context locally restricted, never in search queries, shared logs or Git. Use only a confidential-data route (`business`) for private data; use strictly sanitized public-web sandboxes for open-search runs.
3. **Layer 1 — Automated Open-Web & Search-Engine Discovery:** Query open search engines (Google/Bing/DDG, `site:instagram.com`, `site:tiktok.com`, `site:facebook.com`, `site:linkedin.com`, Google Images) and open public pages (company, team, university, school, sports club, municipal, and news pages). Publicly indexed social-platform URLs/snippets are discovery leads pointing to open public pages or owner verification — **NEVER automate logins, scrape behind auth walls, or bypass CAPTCHAs/WAFs.**
4. **Layer 2 — Owner-Assisted Markdown Checklist + Local Drop-Folder Importer:** Because Facebook, Instagram, TikTok, and Google Photos reveal the richest family photos only inside the owner's own signed-in browser, generate a **Hop-sorted Markdown checklist** (`Hop 3 → Hop 4 → Hop 5 → Hop 6+`) with 1-click search links per missing relative for Google Images, Instagram, Facebook, TikTok, LinkedIn, and Google Photos. Pair it with a deterministic local drop-folder importer (`scripts/import_owner_portraits.py` reading `~/Downloads/stamboom-portretten/<personId>.<ext>`) that crops head-and-shoulders, strips EXIF, renders `<= 8`-tile QA contact sheets, dual-saves (`public/portraits/` + `Portretten/`), and wires `owner-browser-drop` provenance.
5. **Match:** Require `>= 2` independent signals tying any Layer-1 page to the person. A name alone or facial resemblance never counts, and two pages copying one bio count once. Ambiguous namesakes are rejected.
6. **Reconcile the ledger:** Follow [living coverage](living-coverage.md) separately for portraits and sourced biographies. Check the unique IDs against the current roster after every expansion. Record blocked and deferred cases as outstanding. Treat approval, import and visibility as separate checks; matching totals alone never close a wave.
7. **Gate:** Follow the Tier B2 storage, QA, and `["admin-only"]` rules in [photo-provenance-and-motion-films.md](photo-provenance-and-motion-films.md) Part 1. Employer and city stay in the private QA record, never in the web node.

### 6.5 Modern Obituary & Family-Notice Relationship Mining (`1985–2026`)
Printed genealogies stop at publication. Public family notices bridge the gap that follows (e.g., `2014–2026`) and often name three generations at once.
- **Sources:** National newspaper obituary aggregators, regional press, funeral-notice portals, and cemetery registries. Respect portal terms, pacing, and access gates.
- **Query from known anchors:** Search surname + partner's surname, birth year, and town, starting with people whose vital status is unresolved or whose branch ends at the book's publication date.
- **Resolve vital status:** Set `isLiving: false` with exact death date/place only when the notice matches `>= 2` known identifiers (birth date, partner, children, residence). No notice found is never proof of life.
- **Map relationships:** Extract missing partners, children, and grandchildren. Notice order and brackets suggest couples and parentage but do not prove them: log partner-vs-child ambiguity, stepchildren, and nicknames as `hypothesis` until corroborated.
- **Store minimally:** Cite the notice as `newspaper` or `secondary`, never `primary_archive`. Living people named in it get only the Tier C node. Omit correspondence addresses, condolences, and cause of death, and keep the unredacted notice in the private vault.

### 6.6 Full Parentele ("All-Sons-Downward") Collateral Branch Expansion
A *kwartierstaat* (ancestors upward) or a single direct line leaves most of the family unmapped. Work downward from every ancestral couple:
1. **Audit dead ends:** List each couple's recorded children and flag every son or daughter without a documented marriage, descendants, or childless/infant death. Recover missing siblings first (§2.5). "All sons" follows the surname; trace daughters' lines too.
2. **Shard by branch and era:** `1645–1850` DTB, notarial, and early civil registers; `1850–1950` civil registers, population registers, and Delpher; `1950–2026` notices (§6.5) and the open web (§6.4). Hand unresolved people to the next era's shard.
3. **Check duplicates against the live JSON:** Before proposing an ID, compare normalized name variants, birth year, parents, and spouse, then repeat the check at merge because parallel shards can find the same person. Cousin marriages link existing IDs.
4. **Cite every link:** Each parent-child link needs an explicit primary-source citation where records are open. Otherwise label the weaker source and its confidence honestly; disproved namesakes go to `unrelatedLines` (§6.2).

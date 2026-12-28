# Research marathon playbook

A wave answers one question and leaves enough evidence for another reader to repeat the work. Start with a small question such as *Which record would establish the link between two generations in Haarlem?* Finish with a cited answer, a narrower question or a documented reason to stop.

Use the [seven-phase skill](../skills/family-genealogy/SKILL.md) to coordinate the project. This manual covers intake through release review. The [research handbook](../skills/family-genealogy/references/research-strategies.md) has the full service recipes and the [source pipeline](../skills/family-genealogy/references/source-archival-pipeline.md) has the institutional resolution rules. All examples here are fictional. Never query external services for living people.

## Phase 0 · Read the entire private corpus

### Make an inventory before interpreting a record

1. Give each original a stable ID. Record its vault-relative path, format, byte count, SHA-256, page count or duration, access restrictions and processing state. Keep every original location as an alias when bytes match. Process one copy per hash. Two different scans of one deed still represent one source.
2. Keep raw material in a private OneDrive or SharePoint vault. Before writing, count the **decoded path including tenant and library**. Stay at or below 360 characters, shortening long titles with a hash of the full ID. Work on local derivatives outside sync and compare hashes after copying.
3. Classify each PDF as text, partial OCR or scan. Check pages individually. A selectable cover can hide a book of image-only pages. Preserve page order, printed numbers and digital leaf numbers separately.
4. Convert legacy `.doc` and `.xls` on local copies with headless LibreOffice. Use PDF for layout review and DOCX or XLSX for structured extraction with `python-docx` or `openpyxl`. Check tables, hidden sheets, footnotes and cropped columns against a render. Record conversion failures.

### Recover pages and voices

| Input | Processing pass | Check before accepting |
|---|---|---|
| Scanned pages on Apple Silicon | Render with PDFKit at 170–180 DPI, initially capped at 2,400 px. Run Vision OCR with `VNRecognizeTextRequest`, accurate mode, language correction and the corpus languages. | Re-render fine print at higher resolution. Compare dates, marginal notes and names with pixels. |
| Two-page spreads | For width greater than 1.18 times height, test a gutter. Left boxes end before 52.5%, right boxes start after 47.5%. Require at least three boxes per side and at most two crossing boxes or at most one twelfth of all boxes crossing. | Assign each line once, sort each side independently, then emit left before right. Inspect ambiguous headings and tables spanning the gutter. |
| Digitized books | Read the DIDL manifest and fetch each advertised OCR resource in order. | Reconcile expected, received, blank, unreadable and missing leaves. Inspect captions against the plate. |
| Interviews and video | Transcribe locally with `whisper.cpp` and `large-v3-turbo`. Preserve timestamps and reset speaker labels per recording. | Replay uncertain passages. Keep phonetic spellings alongside candidate places. Check old directories or household cards before normalizing. |

Write a searchable Markdown sidecar beside each original. Use the same stem, resolving collisions deterministically. Keep a private transcript index keyed by source ID and hash. A private `research/transcripts/` mirror can speed up local search. Exclude it from Git, web assets, chat indexing and external prompts.

```markdown
---
id: demo-intake-01
original_sha256: "<computed locally>"
language: nl
method: whisper.cpp/large-v3-turbo
access: vault-only
review: pending
---
## 00:01:14–00:01:23
[Haarlem?] … Delft […]
```

Divide the inventory into disjoint reading assignments. Reconcile assigned and reviewed IDs against the inventory, including blank pages and failed files. Every extracted clue needs a page or timestamp. Keep the following decisions separate.

| Clue class | Example decision | Destination |
|---|---|---|
| Proven fact | An inspected act explicitly states a relationship and the identities agree. | Cited graph change after review |
| Oral-history hypothesis | The recording may describe a move from Haarlem to Delft. | Lead with timestamp, alternate readings and a test in the destination register |
| Private note | A living person's contact details or a sensitive aside occurs in the same passage. | Vault only, excluded even from summaries |

**Exit check** — Every item has a review state and locator. Resolve unread material before declaring intake complete. Do not send private audio, transcripts or living-person details to cloud workers.

## Phase 1 · Establish a household

Begin with one known relationship in generations G1–G5. Keep original spellings, calendar dates and record roles alongside normalized values. Distinguish birth from baptism, death from burial and occurrence from registration.

1. Find a civil marriage act. Record the couple, their parents, witnesses, professions, place, act number and references to supporting papers.
2. Read **both sides** of the *Gezinskaart* or *Bevolkingsregister*. Search under head of household, spouse and widow. Track arrivals, departures, remarriages, lodgers, occupations and corrections. Follow the destination into the next municipality. Withhold scans naming living children unless a safe derivative has been reviewed.
3. Open the *Huwelijksbijlagen*. Check birth and death extracts, militia certificates, notarial consent and sworn substitutes (*akten van bekendheid*). Match enclosures to the correct marriage number.
4. Require at least **two independent identifiers** for a join, such as a matching spouse and exact birth date. A shared surname and town are insufficient. Compare contradictions explicitly. Leave parent fields empty when the link is unresolved.

Record the evidence as `scan inspected`, `index only`, `OCR only` or `secondary`. Preserve that grade through every merge, translation and film script. Two transcripts copied from one family history provide one line of support.

## Zero-429 public archive API taxonomy

“Zero-429” is a pacing goal. A service may still throttle a single request. Check permitted access, terms, rights and a known positive control before bulk work. The recipes below give service-relative routes and parameters. Use the handbook for service locations and confirm the current response shape with a small read.

### One shared queue per service

- Check the cache, then acquire a per-record lock and recheck. Serialize network access across aliases and workers. Start with one outstanding request spaced 1–2 seconds apart, or 2–5 seconds for large scans and national libraries. Follow stricter provider limits.
- Escape query-language literals first, then URL-encode parameters once. Preserve case, leading zeros, accents and repeated keys. Disable external XML entities. Inspect diagnostics, MIME type and required fields even on HTTP 200.
- Save raw bytes and a manifest with UTC time, redacted query and effective URL, cursor, reported total, raw count, inspected count, ID, custodian, reference, leaf, rights and SHA-256. Remove signed parameters and credentials. Advance a durable cursor only after saving the page.
- A zero result is meaningful only after a known record succeeds with the same filter shape. If the control fails, remove one filter at a time and record the coverage gap.

| Outcome | Use when | Next move |
|---|---|---|
| `complete` | Controls pass and all expected pages were examined. | Record the exact search bounds, even for zero hits. |
| `partial` | A budget, cap, repeated cursor, missing page or schema error stopped coverage. | Save the first unfinished cursor and split or repair the query. |
| `deferred` | HTTP 429 or transient 503 interrupts the service. | Persist a shared `notBefore` honoring the full `Retry-After`. Back off on missing guidance and pivot to local work. |
| `blocked` | HTTP 403, robots restrictions, WAF, CAPTCHA, Turnstile or Anubis, including HTTP 200 challenges. | Stop automation. Use a permitted manual visit, published edition or archival request. Never bypass a gate. |

### OpenArchieven 1.1 · Discover acts and people

Check the archive code against the statistics endpoint. Search one surname variant and one archive at a time. Apply town, spouse, occupation and year filters locally. These are request shapes for a harvester, with fictional search text.

```text
GET /1.1/stats/archives.json?lang=nl
GET /1.1/records/search.json?name=van%20der%20Meer&archive_code=nha&lang=nl&number_show=100&start=0
GET /1.1/records/show.json?archive={code}&identifier={record_id}&lang=nl
```

Search uses `archive_code=`. Detail uses `archive=`. Request up to 100 rows per page. **Paginate before deduplication.** If the first 100 person hits describe 62 deeds, the next offset is 100. Keep all person hits, fetching each distinct deed once.

```text
start = 0
repeat
    read and validate one page at start
    save raw page, total = response.number_found and returned rows
    if no rows and start < total, checkpoint as partial and stop
    advance start by count(raw rows)
    collect distinct (archive_code, identifier) for detail lookup
    checkpoint start and the accumulated keys
until start >= total
```

Normalize A2A singletons to arrays. Join `Person.@pid` and `Event.@eid` through `RelationEP.PersonKeyRef` and `EventKeyRef`. Read `RelationType` for the actual role. Array order cannot establish parentage.

### Delpher JSRU, DIDL and regional newspapers

1. Inspect SRU `operation=explain`, then use `operation=searchRetrieve`, `version=1.2`, `x-collection=DDD_artikel`, `startRecord=1`, `maximumRecords=8` and an escaped CQL query. Read diagnostics before results. Follow `nextRecordPosition` or add the actual count to the one-based start.
2. For an article ending in `:mpeg21:a{digits}`, append `:ocr` once. Resolve the matching `:p{digits}` page to verify title, column and neighboring notices. Keep the issue, page and article identifiers distinct.
3. For a book, resolve `{book_urn}:mpeg21`. Adding `:didl` can fail. Traverse DIDL `Item/Component/Resource` in order, pairing each advertised `:ocr` with its `:alto` and `:image` siblings. Never invent consecutive leaf numbers.
4. For regional `courant.nu` collections, preserve `/issue/{title}/{date}/edition/{edition}/page/{page}` exactly, including literal `null` or `0`. Try anniversary windows, trade terms and historic firm spellings. Keep the full page, masthead and column with every crop. Record the crop as a derivative.

### German DDB and zeitpunkt.nrw · Recover the actual inner page

The DDB issue thumbnail can show a perfectly legible **page-one masthead** while the notice appears on page seven. A successful image download proves nothing about the matched page.

1. Query the newspaper-issues Solr index with `plainpagefulltext`, `rows=10` and `start=0`. Advance by actual rows. Replay the complete FULLTEXT ID with an exact `id` query. Preserve title, date, provider, page number and name, text and ALTO `preview_reference`.
2. Retrieve the holding library's `/oai?verb=GetRecord&metadataPrefix=mets&identifier={issue_id}` or follow the issue manifest's `seeAlso`.
3. Map each METS `fileSec/fileGrp/file` ID to its use and `FLocat/@xlink:href`. Walk the `PHYSICAL` structure map, joining each division's `fptr/@FILEID` values. Locate the ALTO reference or check `String/@CONTENT` against the phrase, allowing for hyphenation and Fraktur OCR.
4. Select `IMG_DEFAULT` or `IMG_MAX` from **that same physical division**. Verify the line visually. Preserve the library code and exact `/{library}/periodical/pageview/{page_id}`. Never calculate a page ID by adding an offset to the issue ID.

### Choose the service that can answer the question

| Service | First request and continuation | Evidence to bring back |
|---|---|---|
| Memorix / IIIF | Search `/mediabank/media` with `q`, `format=json`, `rows=10` and authorized access where required. Follow the advertised manifest. IIIF 2 uses `sequences → canvases → images → resource`, IIIF 3 uses `items → items → body`. | Distinguish record and asset UUIDs. Check `info.json` before a region request. Image 2 uses `full`, Image 3 uses `max`. Rescale ALTO boxes to native pixels. Record rights separately. |
| `repository.overheid.nl/sru` | Start at 1 with `maximumRecords=10`. Try `c.product-area==sgd` with `cql.textAndIndexes`. For official publications try `c.product-area==officielepublicaties AND dt.identifier=stb-*`. Follow SRU cursors. | Check identifier, session, dossier, subnumber, pages and advertised PDF. A type filter for Staatsblad can miss AMvB records. Separate proposals from awards. |
| RKD Triply SPARQL | Start from a known artist, collection, archive or image URI. Inspect predicates, request SPARQL JSON, then use stable `ORDER BY` with `LIMIT` and `OFFSET`. | Verify the actual role, including lender, dealer, owner or restorer. |
| Rijksmuseum | Search `/search/collection?objectNumber={inv}`. Follow `next.id` verbatim with its page token. | Resolve the persistent object ID and read acquisition and provenance notes. Check archival collections separately. |
| RMO | Use the official `/collectie/collectiezoeker/` and check each candidate against the printed catalogue. | Record volume, page, entry and inventory number. Recheck OCR digits. |
| Heidelberg | Open `/diglit/iiif/{volume}/manifest.json`, walk canvases and follow `seeAlso` or OCR links. | Cite DOI, sale date, lot and plate. Read captions and credit lines. |
| Internet Archive | Query `/advancedsearch.php` with repeated `fl[]`, stable identifier sort, `rows=25`, `page=1` and JSON output. Split large searches by year. | Inspect `/metadata/{id}`, locate public `_djvu.txt` or `_djvu.xml`, then verify the matching `/details/{id}/page/n{leaf}` image. |
| UK TNA Discovery | Probe `/API/search/v1/records` with `sps.searchQuery`, `sps.page=1`, `sps.resultsPageSize=15`. Partition before the 10,000-result window. Defer outages. | Save the catalogue reference. Inspect the file before asserting its contents. |
| UK Gazette | Search `/all-notices/notice/data.json` with `text`, `results-page=1` and `results-page-size=10`. Follow `@rel=next`. | Compare partnership and firm spellings. Verify issue, date, page and the legal role in the notice. |

## Phase 2 · Plan waves around missing links

### Expand sideways before climbing

For G6–G9, prioritize couples with only one or two recorded children. Repeat a fully paginated sweep under each parent's surname and spelling variants. Require both parents and compatible chronology for a sibling. Inspect informants and signatures. A gap over three years or a reused given name is a reason to check infant deaths, never a reason to create a child.

Keep a FAN table for **friends, associates and neighbors**. One row per appearance makes repeated witnesses visible.

```text
event ID | date | locality | principals | witness ID | age | trade
stated relationship | signature mark | source ID | leaf | evidence grade
```

Transcribe kinship words literally, including *oom*, *broeder* and *zwager*. Check reciprocal godparents, clerks and colleagues. Feed new towns, variants and witnesses into the next wave. Retire a sweep after two consecutive complete passes over home and neighboring regions produce no new hits. A blocked pass does not count.

### Bridge civil registration and pre-1811 sources

Start with civil deaths of people born before 1811 and their children's marriage enclosures. Work backward from a stated relationship. Later records can identify heirs or property from an earlier period.

| Record series | What to extract | Common false inference |
|---|---|---|
| 1811–1812 *Naamsaannemingen* | Patronymic, adopted name, residence, descendants, ages and signatures on the next leaf | Assuming the declaration was filed in the birthplace |
| Church DTB, *Lidmaten* and *Attestaties* | Baptism, marriage, burial, denomination, transfers and sponsors | Treating adult baptism as birth |
| *Impost* and *Ondertrouw* | Tax class, banns, prior spouses, cross-town payments and signatures | Equating burial tax with death or banns with marriage |
| *Notarieel* | Consents, powers of attorney, wills, estate divisions, named heirs and witnesses | Assuming the principal-party index names everybody |
| *Weeskamers* and *Autorisatieboeken* | Ward, guardian, surviving parent and remarriage date | Reversing ward and guardian or assuming an uncle |
| *Memories van Successie* | Tax office, filing date, married heirs and residences. Check *Tafel V-bis* and advance to the correct frame. | Treating a filing date as death or an exempt estate as evidence of no heirs |
| *Stemkohieren* | Follow the vote number across editions and compare household tax rolls. | Confusing owner and occupier |
| 1832 OAT and *Minuutplan* | Match section, parcel, article, occupation and owner across register and map. Collect all parcels under the article. | Assigning a dwelling from a village map alone |

Switch to a specialist wave when a source suggests a concrete test. Trace a ship by build, tonnage and renamings before matching crew. Check the preceding page for a military unit heading. Compare museum inventories with auction plates. Separate contextual illustrations from evidence about a specific person.

### Every 2–3 waves · 3-Model Paleography Consensus & RSI IIIF Re-Acquisition

This pass starts offline with **zero network requests** on already archived `2,000–8,000 px` originals. On derivatives, apply EXIF orientation, crop overlapping bands for heading, body, margins, witnesses and signatures, then apply grayscale, autocontrast and `2–3×` Lanczos enlargement.

Follow the full protocol in [`skills/family-genealogy/references/paleography-consensus.md`](../skills/family-genealogy/references/paleography-consensus.md) (benchmarked across 90 primary historical scans / 270 blind reads + 55 `3×` micro-crops, and 151 crisp IIIF rescues):

1. **Blind independent reads:** Transcribe literally before interpreting using independent vision readers (never showing one model another's guess). Use `[...]` for unreadable spans and `[?]` for uncertain readings, recording crop coordinates and the original SHA-256.
2. **`3×` micro-crop tie-break:** Whenever readers disagree on a surname, date, marginal gloss, or signature, crop the contested 1–2 line region at `3×` Lanczos zoom and adjudicate solely from the magnified pixels plus adjacent entries in the same clerk's hand.
3. **RSI self-healing IIIF re-acquisition:** If a scan fails legibility because an earlier wave saved a low-resolution preview or thumbnail, queue it for automatic re-acquisition from the holding institution's native IIIF `full/max` (or `IMG_MAX` METS) image before retrying paleography.
4. **WWII & CABR reading-room boundary:** When WWII or post-war dossiers (such as *CABR* / *Centraal Archief Bijzondere Rechtspleging* or restricted municipal registers) exist only as digital index stubs while the file remains reading-room-only, log the exact inventory number, access rule, and open question without extrapolating unseen dossier contents.

## Phase 3 · Preserve proof at the holding institution

### Resolve all three citation surfaces

Check the exact source-ID cache, the indexed archive-code/record-ID pair, then the deterministic `oa-<code>-<id>.json` cache before a permitted live lookup. A GUID mentioned inside another record is insufficient. Prefer A2A `SourceDigitalOriginal`, then an institutional viewer, then the full URI. Penalize previews, thumbnails and raw downloads. Use an archive-specific resolver only after verifying the destination's act, date and roles. Preserve canonical persistent handles through redirects.

| Surface | Required result |
|---|---|
| `source.url` and `footnotes[].url` | Institutional permalink, approved local document or `null`. Keep discovery URLs in the private manifest only. |
| `artifact.sourceUrl` | Inherit the cleaned source URL for every promoted scan and derivative. |
| `source.repository` and `source.reference` | Display the custodian alone. Record fonds, inventory, folio or deed, date and the structured trace `OA-index: <code>:<id>` in the reference. |

If no act-level link survives, set `source.url = null`, log `unresolved-no-institution-link` and queue it for review. Never substitute a homepage. Check prose and footnotes again after merge. A zero-aggregator report can still contain unresolved citations. Count them separately.

### Archive two copies with separate purposes

| Destination | Contents |
|---|---|
| Private `raw-archive/` and vault | Original bytes, A2A JSON, uncropped scans, rights notes, private manifest and raw SHA-256 |
| Protected `public/sources/<slug>.html` | Self-contained, script-free evidence sheet with custodian, locator, roles, date, approved excerpt, original hash, capture time and direct link |
| Protected `public/sources/scans/` and `public/artifacts/` | Reviewed, authorized derivatives with stable filenames and explicit branch scopes |

Normalize slugs to letters, digits, dot, underscore and hyphen. Cap at 140 characters and reject collisions. Track `originalSha256` separately from `sheetSha256`. Save manifests atomically every 200 records and at shutdown. Reject challenge pages even when HTTP succeeds. Withhold restricted copies and document the gap.

Expose **Open holding institution** through `source.url` and **Local archived copy** through `source.archivedCopyUrl` when available. Register sheets and scans in the asset map. Reconcile D1 `source_documents` paths, hashes and retired IDs against the vault. A file under `public/` is safe only behind the correctly configured Worker.

### Four media QA gates

1. **Bytes and decode.** Check status, MIME and magic bytes for JPEG, PNG, WebP or PDF. Reject candidates under 15 KB except explicitly verified tiny items of at least 5 KB. Route raw files over 4 MiB to resizing before web intake. Fully decode rasters with Pillow and render PDFs for inspection.
2. **Deduplication.** Compare MD5 and SHA-256 across earlier scans and artifacts. Block known placeholder hashes. Inspect near-duplicates and recompressed copies visually. Keep the best authorized derivative linked to its original.
3. **Page match.** Verify issue, printed page, column and visible target phrase. Compare the crop with the full page. Reject a masthead, wrong edition or neighboring notice even if its filename looks correct.
4. **Visual review.** Render labelled sheets no wider than **1,200 px**, with six to eight tiles at most. Show filename, target ID and year. Inspect every tile for blanks, truncation, orientation, legibility, duplicates and unsupported identities. Log hash, basename, reason, reviewer and date for each exclusion.

```python
from PIL import Image

def verify_raster(path):
    with Image.open(path) as image:
        image.load()  # Force the full decode while the file is open.
        return image.format, image.size
```

Promote only scans with linked people found through person or event source IDs. Preserve `tier: "curated"` for editorial selections and `tier: "scan"` for promoted pages. Use stable `scan-<source_id>-<idx>` IDs for multiple pages. Check categories against an allowlist. Withhold orphan files and remove living-person details from descriptions. Apply the [portrait evidence rules](../skills/family-genealogy/references/photo-provenance-and-motion-films.md) before assigning any face.

## Cross-model orchestration and audit cadence

**Python harvests first.** Have a deterministic harvester handle cache locks, control queries, pagination, raw bytes and local filters. Give reviewers only the permitted excerpts, crop locators and unresolved question. Keep private material local. A worker's proposal enters the graph only after review.

| Assignment | Primary work | Independent challenge |
|---|---|---|
| Codex | API controls, cursor coverage, schema and ID audits, rights checks, deterministic importer diffs | Trace prose claims back to precise page, date and role. |
| Claude | Multilingual paleography, marginalia, signatures, historical synthesis and idiomatic NL/EN prose | Read the original columns and captions independently of the proposed join. |
| Operator | Reconcile both readings at claim level and approve changes. | Keep unresolved conflicts in the lead list. |

For any managed multi-agent run, check remaining rate limits and usage windows for each provider before launch and retry. Serialize worker admission and monitor active in-flight requests. Below 70% short-window usage allow at most six concurrent workers total. At 70–85% throttle to two or three, then drain. Stop at 88% or weekly usage of 98%, or sooner on session saturation, repeated `429` responses, or stale quota telemetry. Archive HTTP rate limits remain independent.

### Fleet reliability laws & safe resumption

- **Cap concurrency at MAX 2 per provider** on vision, paleography, or long-synthesis runs, and keep each shard to **3-document lean mini-batches** (never dump 15+ dense scans into one context).
- **Split bilingual authoring from translation:** Author grounded Dutch essays/transcriptions with archival tools first, then run a dedicated `--tools ""` (zero-tool) pure-text pass for English translation so the model cannot waste turns re-reading files or hallucinating new facts.
- Assign one method and three to five targets per worker. Use `stdin=subprocess.DEVNULL`, a 420–600 second timeout, process-group cleanup and at most 12 tool calls. Keep stdout to 12 compact lines with a byte cap.
- By 120 seconds write `<id>.partial.json` through a temporary file, flush, `fsync` and atomically rename. Include method, inputs, cursor, inspected IDs, outcomes, exclusions and pending work.
- Validate schema and completion state before publishing `<id>.json`. Resume from the last durable cursor. File size alone cannot prove completion. Retry a transient worker failure once after checking quota and cooldowns.

### Close every wave

Check identity joins, media gates and all three citation surfaces. Record proposed, accepted, rejected and unresolved counts separately. Write the next question with its source locator and stop condition.

**Every 4–5 waves and before release**, rebuild the actual Worker payload and audit it using the [storage and validation handbook](../skills/family-genealogy/references/data-architecture-and-storage.md).

- [ ] No duplicate IDs, broken references, ancestry cycles or unreviewed P0/P1 anomalies. Review P2 flags and known corrections.
- [ ] No unsupported deceased flags for post-1925 births. No living notes, private quotations, contact details or vault-only media in JSON, search chunks, films, metadata or physical web files.
- [ ] No aggregator leakage. Every unresolved link is reported, every advertised copy opens and every promoted file has a scope and recorded rights decision.
- [ ] NL and EN agree on events, occupations, evidence grades, biographies, callouts, stories and captions. Check both versions against the source.
- [ ] Reconcile hashes after vault sync. Test a restricted viewer at a shared place, then probe direct assets, search results and citations using the [deployment checklist](../README.md).

Finish with a reproducible handoff. Record the last completed cursor, excluded IDs, unresolved readings, next eligible request time and the first question for the next wave.

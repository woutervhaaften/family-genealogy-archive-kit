# Original-Institution Source Resolution, Archival Storage & Visual QA Pipeline

This reference defines the end-to-end evidence preservation pipeline for a private family genealogy archive: resolving every discovery record to its **original holding institution**, archiving self-contained local copies for every citation, enforcing byte-level and visual quality gates on downloaded scans and portraits, and mirroring verified evidence to a private OneDrive/SharePoint vault.

---

## 1. The Zero-Aggregator Invariant (All Three Surfaces)

Genealogical aggregators (`openarchieven.nl`, `api.openarch.nl`, `geneanet.org`, `opendata.archieven.nl`) are **discovery indexes, never final citations**. Every compiled archive must enforce the Zero-Aggregator Invariant across **all three citation surfaces**:

| Surface | Required State | Cross-Index Handling |
|---|---|---|
| `source.url` (and `footnotes[].url`) | Must point to the **original holding institution** permalink (or a local `/documents/...` path for family-owned records, or `null` if genuinely unresolved). Zero aggregator hostnames permitted. | Store the original aggregator URL only in the archival manifest (`openArchUrl`) for auditability. |
| `artifact.sourceUrl` | Promoted archival scans and wave-ingested media must inherit the cleaned institutional `source.url` — never an aggregator URL. | Never copy an aggregator URL onto an artifact record. |
| `source.repository` & `source.reference` | `source.repository` displays **only** the original holding institution (e.g., `Haags Gemeentearchief`, `Stadsarchief Amsterdam`, `AlleFriezen / Tresoar`, `Regionaal Archief Dordrecht`). Strip all aggregator suffixes such as `(via OpenArchieven)`, `via Open Archieven`, `(OpenArchieven)`, or `Geneanet`. | Preserve deterministic cross-index provenance strictly as a structured tag inside `source.reference` (e.g., `HGA akte 142 · OA-index: hga:<record_id>`), never as the repository name or URL. |

### Hardening Rule: Never Fake Resolution
- If a record cannot be resolved to a real holding-institution permalink, **never** silently substitute a generic institution homepage or a default National Archives URL just to pass a string check.
- Set `source.url = null`, record `resolutionMethod = "unresolved-no-institution-link"`, and surface it in the build's unresolved-sources report until resolved.
- Enforce the final Zero-Aggregator gate with explicit Python exceptions (`ValueError` / `RuntimeError`) — never bare `assert`, which `python -O` disables.

---

## 2. Resolving OpenArchieven Records to Holding Institutions

Each OpenArchieven record (`archive=<code>&identifier=<id>`) exposes structured A2A JSON via `api.openarch.nl/1.0/records/show.json`.

### 2.1 Cache-First Lookup & Polite Pacing (`load_a2a`)
Check local caches in strict order before hitting the live API:
1. `<cache_dir>/<source_id>.json`
2. Prebuilt `(archive_code, record_id)` lookup index
3. `<cache_dir>/oa-<code>-<record_id>.json`
4. Live API fetch (never fuzzy-scan arbitrary JSON files by GUID substring, which can return a different record that merely mentions the GUID).

Use per-record locks plus a global adaptive pacing lock (default 6 workers):
- **Initial interval:** `0.55 s` (floor `0.45 s`, tightened by `× 0.96` on success).
- **HTTP 429 backoff:** increase interval by `+0.35 s` (ceiling `2.0 s`), sleep `min(18, 2.5 × attempt)` seconds, up to 4 attempts (`25 s` timeout).
- **Network errors:** sleep `min(6, 1.5 × attempt)` seconds; raise non-retryable HTTP errors immediately.

### 2.2 Institutional URL Priority Chain
1. **Priority 1 — Direct institutional URI inside A2A JSON (`direct_institution_urls`):**
   Walk every URL under `a2a_Source`, drop aggregator hosts (`openarch.nl`, `openarchieven.nl`, `opendata.archieven.nl`), and select the lowest-ranked candidate:
   - Rank `0`: `a2a_SourceDigitalOriginal`
   - Rank `1`: `a2a_UriViewer`
   - Rank `2`: `a2a_Uri` (note: check `a2a_UriPreview` explicitly before `a2a_Uri` so preview URLs do not score as full viewer URLs)
   - Rank `8`: any other institutional URI key
   - Penalties: `+6` for thumbnail/preview/`info.json` URLs; `+3` for raw `/download/`, `/imageserver/`, `/httphandler/` endpoints.
2. **Priority 2 — Verified archive-code institutional resolvers (`build_institution_url`):**
   When A2A omits a direct link (or the API is temporarily unavailable), resolve via live-verified institutional permalink templates (36 Dutch archive codes):
   - **Persistent handles (strip hyphens from GUID):**
     - `hga` (Haags Gemeentearchief): `https://hdl.handle.net/21.12124/<GUID_NO_HYPHENS>`
     - `nha` (Noord-Hollands Archief): `https://hdl.handle.net/21.12102/<GUID_NO_HYPHENS>`
     - `srt` (Stadsarchief Rotterdam): `https://hdl.handle.net/21.12133/<GUID_NO_HYPHENS>`
   - **Institutional permalinks / collection pages (strip hyphens where required):**
     - `gld` (Gelders Archief): `https://permalink.geldersarchief.nl/<GUID_NO_HYPHENS>`
     - `hua` (Het Utrechts Archief): `https://hetutrechtsarchief.nl/collectie/<GUID_NO_HYPHENS>`
     - `hco` (Collectie Overijssel): `https://proxy.archieven.nl/141/<GUID_NO_HYPHENS>` (or direct `collectieoverijssel.nl` URI)
     - `rad` (Regionaal Archief Dordrecht): `regionaalarchiefdordrecht.nl` URI from A2A (`mivast=46`)
   - **Institutional deed pages (keep hyphens):**
     - `saa` (Stadsarchief Amsterdam): `https://archief.amsterdam/indexen/deeds/<GUID>`
     - `frl` (AlleFriezen / Tresoar): `https://allefriezen.nl/zoeken/deeds/<GUID>`
     - `haw` (Historisch Archief Westland): `https://historischarchiefwestland-bronnen.nl/voorouders/deeds/<GUID>`
     - `wba` (West-Brabants Archief): `https://westbrabantsarchief.nl/collectie/voorouders/deeds/<GUID>`
     - `ade` (Stadsarchief Delft), `bhi` (BHIC), `dar` (Drents Archief), `elo` (Erfgoed Leiden), `rat` (Regionaal Archief Tilburg), `smh` (Streekarchief Midden-Holland): respective `/deeds/<GUID>` or institutional viewer URLs.
3. **Redirect preservation:** For standard web pages, record the final resolved redirect URL — **except** for persistent resolvers (`hdl.handle.net`, `permalink.geldersarchief.nl`, `resolver.kb.nl`), which must stay in their canonical persistent form.
4. **Provenance tag:** Record `resolutionMethod` (`a2a:<key>`, `builder:<code>`, `builder-after-api-error:<code>`, `direct-persistent-handle+a2a`, `direct`, `local`, `unresolved-no-institution-link`) in the manifest.

### 2.3 Direct Original-Scan Harvesting (Memorix Genealogy API & A2A Media Endpoints)
To preserve original handwritten archival scans (not only HTML index transcripts) inside the private archive and OneDrive vault — with **zero CAPTCHA/WAF bypasses** — run a resumable, SHA-256-deduplicated Python scan harvester over open institutional media endpoints:
1. **A2A direct media endpoints (no JavaScript required):** Parse `a2a_SourceDigitalOriginal`, `a2a_UriViewer`, and `proxy.archieven.nl/download/<archive>/<media>` directly from cached A2A JSON records. Works cleanly without JS for Het Utrechts Archief, Regionaal Archief Dordrecht, Streekarchief Voorne-Putten, and Noord-Hollands Archief (`hdl.handle.net/21.12102/...`).
2. **Memorix Genealogy API (`webservices.memorix.nl/genealogy/deed/{uuid}`):** Public institutional frontend deed viewers expose direct JSON metadata and high-resolution image/IIIF scan links per tenant key (e.g., AlleFriezen `frl`, Stadsarchief Amsterdam `ams` [note: Memorix tenant is `ams`, not `saa`!], Regionaal Archief Tilburg `tlb`, BHIC `bhic`, West-Brabants Archief `wba`, RCE `memorix`, and Haags Gemeentearchief `hga` open endpoints).
3. **Dual storage + museum-grade HTML sheets:** Store the full-resolution master image under `raw-archive/original-scans/`, a web-optimized `<= 2400 px` copy under `public/sources/scans/orig-<repo>-<sha>.jpg`, and generate an idempotent bilingual HTML archival sheet (`public/sources/orig-<source-id>.html`) embedding all verified scan pages plus any paleographic transcription excerpt, wired onto `source.archivedCopyUrl` and D1 `source_documents`.
4. **Honest manual checklist for CAPTCHA/WAF-gated portals:** Some municipal portals (e.g., MAIS-Flexis viewers behind JS Turnstile/CAPTCHA such as Stadsarchief Rotterdam or Erfgoed Leiden) serve interactive bot challenges. **Never bypass or solve CAPTCHAs programmatically** — disable those hosts cleanly in the automated harvester and emit a structured, grouped `research/blocked-manual-scans-checklist.md` (with exact inventory numbers, record URLs, and person names) so the archive owner can download them manually in a browser if desired.
5. **Cover-page & wrong-scan quarantine:** Offline paleography passes on harvested scans must inspect thumbnails/full pages and quarantine cover-only or unrelated-register scans in an explicit exclusion set (`SKIP_BAD_SCANS`) so they are never linked as documentary proof.

### 2.4 Multi-Folio Aktenummer & IIIF Page Resolver (Zero Cover-Page Stops)
Multi-page archival registers and IIIF books routinely place a leather binding, title page, or microfiche range card at `idx=0`. Never stop at frame `0`:
1. **MAIS / Memorix multi-page registers:** Do **not** blindly save `idx=0`. Estimate the target frame via **proportional-jump** from the cited *aktenummer* (or date) over total register frames, then verify the landed *aktenummer* with Vision OCR / VLM before stepping locally (`±1..5` frames) to the exact deed folio.
2. **Microfiche range-index sheet filter:** Skip **`< 90 KB`** microfiche range-index / divider sheets (which look like valid JPEGs by magic bytes but contain only a printed range label such as *"Akten 1–200"*).
3. **DDB & Internet Archive IIIF manifests:** Always parse the cited page number (`p. > 1`) from the reference/METS/metadata and resolve the matching canvas index in the IIIF manifest rather than defaulting to canvas `0` (cover/masthead).

---

## 3. Local Archival Preservation (Dual-Link Evidence Model)

Every external citation in the web app should offer **two links**:
1. **"Open holding institution"** (`source.url`) — live authoritative record at the archive.
2. **"Local archived copy"** (`source.archivedCopyUrl`) — self-contained, zero-tracker snapshot inside the authenticated app, guaranteeing survival against link rot.

### 3.1 Storage Layout by Source Type

| Source Type | Local Archival Artifacts | Handling Rules |
|---|---|---|
| **A2A civil & church records** | `raw-archive/downloaded-sources-json/<slug>.json`<br>`public/sources/<slug>.html`<br>`public/sources/scans/<slug>-<sha10>.<ext>` | Render a self-contained, script-free HTML evidence sheet (`noindex, nofollow`) showing holding institution, direct URL, event/date/place/act number, structured table of persons/roles/ages/occupations/witnesses, embedded scan preview (if downloaded), raw A2A JSON excerpt, original-bytes SHA-256, and archival timestamp. |
| **Delpher / KB newspapers** | `public/sources/<slug>.html`<br>`public/sources/scans/delpher/<sourceId>.jpg`<br>`public/artifacts/<slug>.<ext>` (for promoted clippings) | Resolve strictly via official KB `resolver.kb.nl` endpoints (DIDL XML + clean `:ocr` XML + `:image` JP2→ALTO-cropped JPEG clipping; see §3.2) and render a self-contained proof sheet embedding `<img src="/sources/scans/delpher/<sourceId>.jpg">` with lightbox zoom + clean OCR text (**0% Delpher webpage UI chrome**). |
| **Municipal, national & museum archives** | `public/sources/<slug>.html`<br>`public/sources/scans/municipal/<sourceId>.jpg` | Resolve open IIIF / Memorix / Picturae / De Ree / museum image APIs to download the actual binary scan JPEG alongside clean metadata/transcription; never stop at text-only HTML when a public scan exists (see §3.2). |
| **Research-wave images & PDFs** | `public/artifacts/<filename>`<br>`public/documents/dossiers/<filename>.pdf` | Copy verified media after passing the deduplication, decode, and visual QA gates (§4). |

- **Slug normalization:** Replace `[^A-Za-z0-9._-]+` with `_`, cap at 140 characters, and keep deterministic 1-to-1 mapping back to `source.id` so scan promotion never silently drops a renamed slug.
- **Bot / Cloudflare protection:** Never bypass CAPTCHA, Turnstile, or proof-of-work challenges. Detect HTTP error responses **and** HTTP 200 interstitial/challenge pages (e.g., `"Just a moment..."`, `"cf-browser-verification"`) and mark them `archived-with-warning` / `blocked-by-bot-gate` rather than saving error pages as valid evidence. Support `--resume` to retry transient warnings.
- **Checksums & atomic manifest:** Store **both** `originalSha256` (hash of the raw upstream JSON/image/text bytes, stable across re-renders) and `sheetSha256` (hash of the generated HTML sheet). Checkpoint the manifest (`research/19-original-sources-manifest.json`) atomically via temp-file + rename every 200 records.
- **D1 & OneDrive wiring:** Emit `archivedCopyUrl` into `public/data/archive.json`, register every `/sources/*` and `/sources/scans/*` path in `public/data/asset-scopes.json`, seed Cloudflare D1 `source_documents` (`migrations/0002_seed_sources.sql`), and mirror every sheet + raw scan into the private OneDrive/SharePoint vault (using identical canonical filenames so D1 `onedrive_rel_path` matches the actual vault path).

### 3.2 Mandatory Binary-Scan + Clean-OCR Archival Gate (No Metadata-Only or UI-Chrome Stubs)
An HTML proof sheet that contains only minimal metadata (when a public scan exists) or scraped website UI chrome — such as `"Download als plaatje (jpg)"`, `"Download als tekstbestand (txt)"`, cookie banners, or navigation shells — is **NOT** a valid archival copy.

- **Mandatory Post-Ingest Capture Hook (v8.7):** Never let a research-wave ingest script add new external sources without immediately running the deterministic original-source & binary-scan harvester (`archive_delpher_scans` / `mensenlinq` / institutional archival sheet capture) before closing the wave. Modern obituary portals that serve open advertisement JPEGs over plain HTTP (e.g., `mensenlinq.nl` → `static.mensenlinq.nl/media/advertisements/...jpg`) MUST be captured with polite pacing (`>= 0.8 s`), privacy-redacted proof sheets (stripping postal codes, phone numbers, and emails), and PIL decode + contact-sheet QA — never left as bare external links.
- **Validator & FTS hard failure:** The build/source validator (`probabilistic_validator.py --strict`, Validator v6) MUST fail if any local proof sheet contains scraped UI-chrome markers, if any specific Mensenlinq obituary lacks a local scan/proof sheet (`mensenlinq_unarchived > 0`), if any KB/Delpher article URN (`:mpeg21:a`) lacks a local scan (`delpher_article_missing_scan > 0`), or if `missing_archived_copy` regresses above the recorded ratchet ceiling. Full-text search (D1 FTS5) MUST rebuild after replacing stubs so zero UI-chrome noise remains searchable by the AI archivist.
- **Delpher / KB Official Resolver Recipe (Zero CAPTCHA, Zero Browser Scraping):**
  Deduplicate all Delpher URNs (`ddd:`, `dpo:`, `dts:`) by issue and page so each DIDL XML and page scan is fetched **once**, using polite bounded concurrency (`4–6` workers with jitter/backoff and temporary cache cleanup):
  1. **Issue DIDL XML:** `https://resolver.kb.nl/resolve?urn=<issue_urn>` (e.g., `ddd:<issue>:mpeg21`) — maps every article URN (`:aNNNN`) to its exact page (`:pXXX`), `:alto`/`:zoning` coordinates, and `:image`.
  2. **Clean Article OCR XML:** `https://resolver.kb.nl/resolve?urn=<article_urn>:ocr` (`HTTP 200`, `text/xml`, **0% UI chrome**).
  3. **Original Newspaper Page Scan (`image/jp2`):** `https://resolver.kb.nl/resolve?urn=<page_urn>:image` (`HTTP 200`, `image/jp2`). Decode natively with Pillow + OpenJPEG (or macOS `sips` fallback), verify `PrintSpace`-to-pixel coordinate scaling on a small pilot contact sheet (`read_file`) before running the full corpus, crop the exact article clipping with generous padding (`<= 1600 px` max width, crisp JPEG quality 85), save permanently to `public/sources/scans/delpher/<sourceId>.jpg`, embed `<img src="/sources/scans/delpher/<sourceId>.jpg">` with click-to-zoom lightbox + full clean KB `:ocr` text inside the local proof sheet, upload to private R2, and back up in OneDrive.
- **Municipal, National & Museum Archive Binary Scan Recipe:**
  1. Never stop at HTML index text when a holding institution exposes a digitized scan. Resolve open **IIIF / Memorix / Picturae / De Ree / museum API** image endpoints (`>= 0.5–1.5 s` polite pacing per host, descriptive `User-Agent`).
  2. Save crisp readable JPEGs (`<= 1800 px` max edge, quality 85) under `public/sources/scans/municipal/<sourceId>.jpg`, embed `<img src="/sources/scans/municipal/<sourceId>.jpg">` with lightbox zoom in the local proof sheet, and visually inspect `<= 8`-tile `<= 1200 px` contact sheets via `read_file` across every harvested archive platform.
  3. **Zero WAF/CAPTCHA/login bypass:** If a host serves Turnstile/CAPTCHA/403 WAF or requires login/email delivery, stop immediately on that host and record it honestly.
- **Mandatory Binary Scan Coverage Scorecard:** Every archival sweep MUST emit a per-repository coverage table separating:
  - `embedded_scan` — verified binary scan JPEG downloaded, embedded in local proof sheet, synced to R2 + OneDrive;
  - `index_only_no_public_scan` — open institutional record archived locally as a clean HTML proof sheet explicitly noting no public digital scan exists;
  - `blocked_by_waf_or_auth` — portal gated by WAF/CAPTCHA/login (logged in the manual download/reading-room checklist, never bypassed);
  - `missing_or_ui_chrome_stub` — **must be `0`** before release.

### 3.3 Visual `scanHighlights` & PDF Page-1 Thumbnail Pipeline (v8.5)
Multi-deed archival spreads (2–4 civil acts per two-page folio) often place the family's act in the bottom third of a tall image where a default top/center crop hides the relevant entry, while multi-page PDF dossiers show blank placeholders unless pre-rendered:
- **Hybrid `scanHighlights` generation:**
  1. Run native Apple Vision ANE OCR (`VNRecognizeTextRequest`) on printed/typed scans (Delpher newspapers, printed registers, books) to locate exact normalized bounding boxes (`x, y, w, h` in `0..1`) for target surnames, dates, and act headers.
  2. Use VLM highlight boxes on multi-deed or handwritten archival folios where OCR cannot parse 18th/19th-century cursive.
  3. **Box-area cap (`<= 0.45`):** Reject or tighten any highlight box covering `> 45%` of the scan area (`w * h <= 0.45`) so highlights genuinely focus attention instead of boxing the entire page.
  4. **Auto-frame around `scanHighlights[0]`:** Render highlighted scans through `<HighlightedScanImage>` (with an explicit user toggle to show/hide highlight frames) so multi-deed folios automatically frame around `scanHighlights[0]` and entries hidden in the bottom third of a spread appear immediately.
- **PDF Page-1 JPEG Thumbnails (`public/documents/thumbs/`):**
  1. Render a **non-blank page-1 JPEG thumbnail** for every PDF in `public/documents/` (skipping blank flyleaves to the first ink-bearing page when page 1 is empty), sized **`<= 800 px`** max edge and **EXIF-stripped**, saved under `public/documents/thumbs/<slug>.jpg`.
  2. **Exact parent-PDF ACL inheritance:** In `emit_worker_data.py` / `asset-scopes.json` (and D1 `archive_asset_scopes`), every thumbnail under `/documents/thumbs/*` MUST inherit the **exact branch ACLs of its parent PDF** — never broadening scope to `core` or `ALL_SCOPES`.

---

## 4. Mandatory Media Integrity, Deduplication & Visual QA Gate

Never integrate downloaded archival scans, newspaper clippings, historical engravings, or portraits blindly into `public/artifacts/`. Every batch must pass **all four gates** before compilation:

### Gate 1 — Byte Size, Magic Bytes, Minimum Resolution & Full Decode (`PIL Image.load()`)
- Reject files `< 15 KB` (or `< 90 KB` microfiche range-index sheets on multi-folio civil registers; `< 5 KB` only for explicitly tiny verified stamps/icons) and reject oversized raw dumps (`> 4 MiB` before archival resizing).
- **Minimum scan resolution gate (`max(w, h) >= 800 px`):** Reject tiny archival scan thumbnails where `max(width, height) < 800 px`; route legitimate low-res hits to `lowres_reacquisition_queue.json` (IIIF self-healing) rather than promoting unreadable stamps as archival proof.
- Verify true binary magic bytes (`\xff\xd8\xff` JPEG, `\x89PNG\r\n\x1a\n` PNG, `RIFF....WEBP` WebP, `%PDF-` PDF) — never trust HTTP `Content-Type` alone.
- Open every raster image with Pillow and call **`img.load()`** (not just `Image.open()`, which is lazy) to catch truncated JPEGs and corrupt scans that pass header checks.

### Gate 2 — Exact, Re-Encoding & Coloured-Duplicate Deduplication
- Compute **MD5 and SHA-256 byte hashes** of every candidate file against all existing files in `public/artifacts/`, `public/portraits/`, and `public/sources/scans/` to block exact byte duplicates across iterative research waves.
- Screen against **re-encoded or hand-tinted duplicates** of the same composition (different byte hashes, identical photograph/postcard framing — e.g., a coloured printing of an earlier monochrome print): keep only the earlier or crisper master print.
- Reject known institutional placeholder images (e.g., *"Digitalisering volgt nog"*, *"Geen afbeelding beschikbaar"*, blank microfilm frames) via a maintained blocklist of placeholder hashes / perceptual hashes, and verify per-collection copyright carve-outs on institutional photo banks (e.g., excluding private collections carved out of a general CC BY-SA 4.0 grant).

### Gate 3 — Newspaper Front-Page Masthead & Wrong-Crop Trap Check
- Digital newspaper resolvers (Delpher, regional `courant.nu` archives) frequently return **page 1 (the front-page masthead)** when queried by issue URN instead of article/page URN.
- Verify that the downloaded scan's page number matches the cited article page and that the target surname/announcement is actually visible on the cropped scan.

### Gate 4 — Labelled Contact-Sheet Review & Stratified Visual Sample Audit (`n >= 64`)
- Before integrating any new wave of scans, clippings, paintings, or place photos, render **labelled contact sheets** (`≤ 6–8` tiles per sheet, `≤ 1200 px` wide, filename + target person/year printed under each tile).
- Visually inspect **every single tile** via `read_file`.
- **Pre-release stratified multimodal visual sample audit (`n >= 64`):** Before every major release, draw a fresh stratified sample (`n >= 64`) across archival repositories and media types (Delpher clippings, municipal civil folios, DDB/IA scans, PDF page-1 thumbs, portraits, and `scanHighlights` overlays) and visually verify readability, right-folio framing, highlight alignment, and zero cover-page/microfiche-index leaks via `read_file`.
- Exclude same-page content duplicates, front-page mastheads, wrong crops, cover pages, `< 90 KB` microfiche dividers, corrupt/blank scans, placeholders, and **unproven namesakes** in an explicit structured exclusion manifest (`skip_media_basenames` or `{sha256, basename, reason, reviewer, date}` with standardized reasons: `duplicate`, `truncated`, `placeholder`, `wrong_page`, `cover_page`, `unproven_namesake`).

---

## 5. Archival Scan Promotion & Portrait Provenance Gate

### 5.1 Promoting Downloaded Scans into *Archiefstukken* (`promote_archival_scans.py`)
After institutional URL rewriting and portrait provenance tagging, promote verified scans from `public/sources/scans/` into the gallery catalog:
1. Index every `source_id` to its linked people and branches (via both `person.sourceIds` and `events[].sourceIds`).
2. Assign `tier: "curated"` only to human/wave-curated artifacts (never re-tag previously promoted `tier: "scan"` records on idempotent reruns).
3. Match scan files cleanly to their parent `source` (support `.jpg`, `.jpeg`, `.png`, `.webp`) and inherit `source.url` (original institution) and `source.repository` (never fall back to missing field names like `institution`).
4. **Privacy & orphan guardrail:** Skip any scan with **zero linked people** (prevents stray/unverified files from leaking into the gallery), and strip living-person IDs from public scan summaries unless explicitly authorized.
5. Assign deterministic unique IDs (`scan-<source_id>` or `scan-<source_id>-<idx>` when a source has multiple scan pages) and validate categories against the explicit allowlist (avoid naive substring classifiers where e.g. `kamp` falsely matches *Kampen* or `boek` falsely matches baptism registers).

### 5.2 Strict Portrait Provenance Gate (`apply_portrait_provenance.py`)
Every `person.portrait` must carry a structured `portraitProvenance` object (`status`: `"verified"` | `"inferred"`, `basisNl`/`basisEn`, `sourceNl`/`sourceEn`, optional `sourceUrl`, `year`):
- **`verified` requires ALL three:** an exact `person_id` match (never substring name matching, which collides on namesakes), a non-empty identity basis (explicit book-plate caption, archive inventory caption, or verified family album label), and a source citation.
- **Uncaptioned or ambiguous photos:** Never assign an unlabeled vintage photo to `person.portrait`. Set `person.portrait = null`, keep the scan honestly in *Archiefstukken* labeled *"identiteit nog te bevestigen / identity awaiting confirmation"*, and ensure the vault exporter does not re-file the withdrawn image under that person's name.
- **No PII in code:** Store any hand-curated family photo provenance mappings in a private gitignored/vault JSON file rather than hard-coding living-person metadata in Python source files.
- **Compile-time check:** Assert that every non-null `person.portrait` has a non-empty `portraitProvenance` object and exists on disk.

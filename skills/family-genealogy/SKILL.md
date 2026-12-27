---
name: family-genealogy
description: >-
  End-to-end methodology, iterative multi-agent archival research, original-source
  archival download pipeline, multi-tier data storage and schema normalization,
  qualitative confidence validation, living-person privacy guardrails, and
  museum-grade bilingual (NL/EN) web app, portrait-provenance, and motion-design
  film architecture for building a private family tree (stamboom) archive. Use when
  researching a family tree, transcribing oral-history interviews, resolving
  aggregator links (e.g. OpenArchieven) to original holding institutions and
  downloading every primary source, enriching ancestors/places/portraits, validating
  lineage certainty, or building and deploying a private interactive genealogy web
  app on Cloudflare Workers + D1/KV + OneDrive.
---

# Family Genealogy Archive Methodology & Design System

Build a museum-grade, private, bilingual (`NL` / `EN`) family archive from private family dossiers, oral-history recordings, and public historical archives — backed by locally archived holding-institution sources, strict schema and privacy gates, honest qualitative confidence ratings (*Zeer hoog*, *Hoog*, *Gemiddeld*, *Laag*), and an interactive web app with deterministic motion-design documentary films.

---

## Reference Handbook Index

Read the relevant handbook **before** starting its phase; this `SKILL.md` is the master orchestration map and deliberately avoids duplicating reference tables.

| Reference Handbook | When to Read | What It Covers |
|---|---|---|
| [references/research-strategies.md](references/research-strategies.md) | Before Phase 0 intake and before launching any Phase 2 research wave | Epistemic standards; open zero-429 API taxonomy (OpenArchieven 1.1 with Dutch vowel-shift phonetic expansion, single-quoted-phrase Delpher JSRU `≥1.9s` + Periodicals `DTS_document` + DIDL, regional `courant.nu`, DDB METS `zeitpunkt.nrw`, SAA Memorix/RCE Beeldbank/IIIF, `repository.overheid.nl/sru` SGD, RKD Triply SPARQL URI-first, Rijksmuseum, RMO, WUR eDepot, KITLV IIIF `10s`, Maritiem Digitaal, UvA Album Academicum, HNI/BONAS, Nationaal Archief inventory PDFs & Anefo IIIF, Crossref/OpenAlex DOIs, UK TNA/1841–1861 Census); *Nationale Militie* physical descriptions, pre-1811 notarial (`SAA 5075`) & denomination boundary checks, visual-PDF layout audit & WWII postwar civil-death protocol; Codex + Claude multi-model parallel agent orchestration & quota-safe concurrency law; 24-strategy ROI table (66 waves). |
| [references/source-archival-pipeline.md](references/source-archival-pipeline.md) | Before Phase 3 source resolution, media ingestion, or scan promotion | Zero-Aggregator Invariant across all 3 surfaces (`source.url`, `artifact.sourceUrl`, `source.repository`/`reference`); cache-first A2A resolution & institutional permalink resolvers (36 Dutch archive codes); dual-link local archiving (`public/sources/` + `raw-archive/`); 4-gate media QA (magic bytes + `PIL Image.load()`, MD5/SHA-256 + re-encoding/coloured-duplicate dedup, front-page masthead check, labelled contact sheets); scan promotion & portrait provenance checks. |
| [references/data-architecture-and-storage.md](references/data-architecture-and-storage.md) | Before Phase 4 compilation, validation, D1/KV/R2 wiring, or OneDrive sync | 2-Repo + 5-tier storage architecture (generic app repo + private family-data repo + OneDrive vault ≤ 360-char SharePoint path; declarative D1 `archive_config`, anti-destructive upsert-then-prune D1 REST seeding, R2 private media `worker/mediaR2.ts` with `Range`/`416` & `private, no-cache`, 128 MB isolate peak-heap protection `getScopedArchiveDatasetFromDb()` `-45%` + `WeakMap` BM25 `13.8×`, exact `PUBLIC_PWA_ASSET_MIMES` non-HTML guard, `core-v3` `-56%` gzip compaction + `mergeArchiveLanguage()`); schema normalization & permanent CI invariants (`non_str_gallery_years=0`, `asym=0`, `dangling=0`, `person_dupes=0`); qualitative *Zekerheid* + Archive-Wide Living-Person Privacy Shield & Forensic Collateral Bio audits. |
| [references/design-and-ux-system.md](references/design-and-ux-system.md) | Before Phase 5 frontend design, map/tree/gallery work, auth, PWA, or AI archivist | Museum editorial tokens (`Newsreader`/`Inter`/`Cormorant`, `#F9F8F4`, `#1C1A17`, AA contrast); 4 tree views (Vertical Portrait-Card Kwartierstaat, Horizontal Pedigree, 16-gen Fan Chart, Descendants); uniform `FilterDropdown`, sticky/sortable registers, 1-to-1 story cover dedup + editorial fallback plates, Master Family Essays & inline `NL \| EN` `StoryReader` toggle, Rijksmuseum plate gallery & swipeable Lightbox; 3D Globe MapLibre GL JS v6 + OpenFreeMap; Hidden Mac Visual QA gate (`100% >= 40×40px` mobile targets, `CLS <= 0.004`, zero AI-orb collision, tab-scoped zoom, `photoYear()` guard), PWA install + `vite:preloadError` + zero-private-data offline `503` SW; neutral Cloudflare Workers auth + WhatsApp personal invites; embedded AI Family Archivist with Gemini TTS read-aloud & moderated write tool + 1-click live D1 admin approval inbox. |
| [references/photo-provenance-and-motion-films.md](references/photo-provenance-and-motion-films.md) | Before assigning any ancestor portrait or building/updating Story Films | Strict 4-tier Portrait Provenance gate (`verified` / `inferred`, with uncaptioned prints quarantined in *Archiefstukken* with `person.portrait = null`, separating `source` vs `basis`, contact-sheet & live `:ocr` QA); tree-to-film play affordances; deterministic 60fps Cinema Motion-Design Engine (per-person 24–40s + per-branch 70–100s films, `TreeClimbStage`, `JourneyMapStage`, `ArchivalStages`); 5-role ElevenLabs `eleven_v4` (`-16 LUFS`) & voice-as-master-clock Web Audio ducking. |

---

## Five Core Pillars (Non-Negotiable Gates)

1. **Full-Corpus OCR & Local Audio Transcription Gate:** Never leave family PDFs, books, legacy `.doc`/`.xls` files, or oral-history recordings unread. 80–90% of family PDFs are pure scans. Run native Apple Silicon `PDFKit` + `Vision OCR` (with 2-up spread splitting), convert legacy Office files, pull KB/Delpher DIDL full-book `:ocr`, transcribe audio locally with `whisper.cpp` (`large-v3-turbo`) or ElevenLabs Scribe, write YAML-header `.md` sidecars beside every original in OneDrive, and read every shard with a parallel reading swarm before deep external research.
2. **Cross-Model Parallel Agent Orchestration:** Run deterministic Python API harvesters **first** — never burn LLM turns paginating raw JSON. Then pair **Codex `gpt-6.3-astra` (`high`)** (API verification, pagination/parameter debugging, schema/ID & rights audits, deterministic importer diffs) with **Claude `claude-opus-5-6` (`high`)** (multilingual paleography, marginalia/signatures, historical synthesis, idiomatic NL/EN prose) via your preferred multi-model coding harness, using blind cross-checks on contentious joins. Enforce a **Dynamic Quota-Safe Concurrency Law** (`≤ 6` parallel workers while your active quota window is `< 70%`, throttle to `2–3` between `70–85%`, stop at `≥ 88–90%` so runs never hit hard rate limits or spill onto unintended accounts) and cap tool stdout at **≤ 12 compact lines** to prevent `responses_input_too_large`.
3. **Zero-Aggregator Invariant + 4-Gate Media & Visual QA:** Aggregators (`openarchieven.nl`, `geneanet.org`) are discovery indexes, never citations. Resolve every record to its **original holding institution** across all three surfaces (`source.url`, `artifact.sourceUrl`, AND `source.repository`/`reference` — preserving aggregator keys only as `OA-index: <code>:<id>` and using `url = null` rather than fake homepages) and archive a self-contained local copy (`public/sources/` + OneDrive). Every downloaded scan/image must pass: (1) byte size, magic bytes & full `PIL Image.load()`, (2) MD5/SHA-256 byte dedup + placeholder blocklist, (3) newspaper front-page masthead/page-match check, and (4) labelled visual QA contact sheets (`≤ 1200 px`, `≤ 6–8` tiles) inspected via `read_file`.
4. **5-Tier Storage, Schema-Normalization Gate & Living-Person Privacy:** Separate Git research dossiers → deterministic Python master compiler (`build_archive_data.py`) → compiled `familyArchive.json` → Cloudflare Worker static `archive.json` (blocked at `/data/*`) + fail-closed `asset-scopes.json` + D1/KV → synced private OneDrive/SharePoint vault (enforcing decoded SharePoint paths `≤ 360` chars). Because frontend JSON casts bypass TypeScript at runtime, run a mandatory compile-time normalization pass (`events`, `callouts`, `compareIds`, `yearLabel`, `artifactIds`, `linkedPersonIds`, bilingual fallbacks, `strip_nulls()`) + explicit Python exception assertions (`ValueError`/`RuntimeError`, never bare `assert`) so React never hits `.length`/`.map` crashes. Keep exact `birthDate` for living relatives solely for dynamic client-side age calculation, while stripping living `notes`, speeches, WhatsApp threads, street addresses, postal codes, phones, emails, and BSN/IBAN text exclusively into the private OneDrive vault.
5. **Museum-Grade Visualization, 4-Tier Portrait Provenance & Motion-Design Films:** Present one permission-scoped family graph through calm archival typography (`Newsreader` + `Inter` + `Cormorant` on `#F9F8F4` parchment), four complementary tree views (default **Vertical Portrait-Card Kwartierstaat**, Horizontal Pedigree, 16-gen Fan Chart, Descendants), progressive evidence disclosure, Rijksmuseum plate gallery & swipeable Lightbox with %-coord golden callouts, branch-scoped MapLibre GL JS v6 + OpenFreeMap cartography, and an embedded AI Family Archivist. Enforce the 4-tier Portrait Provenance gate (`verified` / `inferred`, with uncaptioned prints quarantined in *Archiefstukken* with `person.portrait = null`) uniformly across tree, timeline, and the deterministic 60fps Motion-Design Documentary Engine (`24–40s` per-person + `70–100s` per-branch films with 5-role ElevenLabs `eleven_v4` `-16 LUFS` narration).

---

## End-to-End Workflow (7 Phases)

### Phase 0 — Family Intake, Full-Corpus OCR & Local Oral-History Transcription
*Why it matters:* Private family dossiers and oral histories consistently deliver the highest single-wave yield (nicknames, maiden names, shops, migration clues, and photo captions no public index holds).
- Read [references/research-strategies.md](references/research-strategies.md) (§0 & §2.1) and [references/data-architecture-and-storage.md](references/data-architecture-and-storage.md) (§1.3 & §4).
- Inventory and SHA-256 deduplicate all family files into a canonical private OneDrive/SharePoint vault (`≤ 360` decoded SharePoint chars).
- Execute the **Full-Corpus Transcription Gate**: Vision OCR with 2-up spread splitting on all scanned PDFs, convert legacy `.doc`/`.xls`, fetch KB/Delpher DIDL full-book `:ocr`, transcribe all audio/video locally via `whisper.cpp` (`large-v3-turbo`), write `.md` sidecars beside originals + mirror into `research/transcripts/`.
- Run a sharded reading swarm to extract an **Oral-History & Dossier Clue Table** (marking unproven family traditions as `hypothesis`), separating genealogical facts from vault-only private material.

### Phase 1 — Deterministic Seed Extraction & Household-Card Anchor Lock
*Why it matters:* One *Gezinskaart* / *Bevolkingsregister* plus one civil marriage act typically unlocks 2–3 generations, all siblings, exact birthplaces, and street addresses in seconds before any LLM turn is spent.
- Read [references/research-strategies.md](references/research-strategies.md) (§1.1 & §2.2).
- Run a polite, cache-first local Python harvester on OpenArchieven 1.1 (`search.json` uses `archive_code=`, `show.json` uses `archive=`; 1 surname + 1 archive code per query, paginating by raw row count before deduplication).
- Lock onto G1–G5 civil vital acts, household cards (reading both sides), and *Huwelijksbijlagen*.

### Phase 2 — Iterative Multi-Agent Deep Research Swarm (Sustained Waves)
*Why it matters:* Each wave's newly discovered maiden names, street addresses, wedding witnesses, and towns unlock the next wave 4–12+ generations back.
- Read [references/research-strategies.md](references/research-strategies.md) (full handbook).
- Run deterministic Python harvesters first, then fan out resume-safe (`stdin=DEVNULL`, `420–600 s` timeout, atomic `.partial.json` checkpoints, ≤ 12-line stdout) **Codex `gpt-6.3-astra` + Claude `claude-opus-5-6`** specialists via your multi-model harness, honoring live quota checks and the Dynamic Quota-Safe Concurrency Law.
- Sequence waves systematically (dedicating **1 API family per agent**): G6–G9 sibling & Dutch vowel-shift phonetic loops (`a↔e`, `ij↔y↔ei`, `oe↔u`, `c↔k`) + FAN-club witness tables → pre-1811 regional climbs (*Naamsaannemingen*, *Impost*, *Ondertrouw*/*Notarieel*, *Memories van Successie*, *Weeskamers*, Frisian *Autorisatieboeken*/*Stemkohieren*, 1832 OAT) → specialist enrichment (Stadsarchief Amsterdam Memorix & Rijksmuseum heritage visuals, WUR eDepot & Crossref/OpenAlex bibliographies, `repository.overheid.nl/sru`, Nationaal Archief inventory PDFs, regional press, DDB METS inner-page extraction on `zeitpunkt.nrw`, RKD URI-first provenance, maritime, WWI/WWII, Hebrew epigraphy).
- Schedule offline **Local High-Res Scan Paleography Waves** every 2–3 waves (zero 429 risk) and full **Forensic, Privacy, Zero-Aggregator & Bilingual Audits** every 4–5 waves. Never bypass WAF/CAPTCHA/Anubis gates; log outcomes as `complete`/`partial`/`deferred`/`blocked`.

### Phase 3 — Holding-Institution Resolution, Local Source Archiving & Visual QA
*Why it matters:* Aggregator URLs rot and obscure legal provenance; unverified downloads pollute galleries with truncated files, front-page mastheads, placeholders, and unproven namesakes.
- Read [references/source-archival-pipeline.md](references/source-archival-pipeline.md).
- Resolve 100% of records to original holding institutions via cache-first A2A lookup + verified institutional resolvers (zero aggregator leakage across `source.url`, `artifact.sourceUrl`, and `source.repository`/`reference`; never fake homepages).
- Archive local copies (`public/sources/<slug>.html`, `public/sources/scans/`, `public/artifacts/`, `raw-archive/`) so every citation offers both **"Open holding institution"** and **"Local archived copy"**.
- Pass every downloaded scan, engraving, place photo, and portrait through the **4-gate media QA pipeline** (magic bytes + `PIL Image.load()`, MD5/SHA-256 dedup, page-match check, labelled `≤ 1200 px` contact sheets reviewed via `read_file`), then promote verified scans with `promote_archival_scans.py` and tag portraits with `apply_portrait_provenance.py`.

### Phase 4 — Deterministic Compilation, Schema Normalization & Confidence Validation
*Why it matters:* Eliminates runtime React crashes, silent chronological/DAG regressions, false-precision percentages, and living-person privacy leaks before code ever reaches production.
- Read [references/data-architecture-and-storage.md](references/data-architecture-and-storage.md).
- Run `scripts/build_archive_data.py` → merge waves → sanitize living PII → bilingual NL/EN enrichment → `probabilistic_validator.py` → `promote_archival_scans.py` & `apply_portrait_provenance.py` → mandatory **schema normalization + `strip_nulls()` + explicit exception assertion gate** → `scripts/emit_worker_data.py`.
- Verify `0` DAG cycles (3-color DFS), `0` unreviewed P0/P1 biological-chronological anomalies, `100%` paired NL/EN coverage, `0` aggregator leaks, `0` living-person `notes`/forbidden tokens in the final Worker `archive.json`, and clean qualitative *Zekerheid* bands (*Zeer hoog* `95–99`, *Hoog* `85–94`, *Gemiddeld* `68–84`, *Laag* `35–67`).

### Phase 5 — Museum-Grade Bilingual Web App, Portrait Provenance & Motion-Design Films
*Why it matters:* Turns raw archival proof into a calm, emotionally resonant, source-grounded family experience that works effortlessly on phones (`360–390 px`) and desktops (`1440 px`).
- Read [references/design-and-ux-system.md](references/design-and-ux-system.md) and [references/photo-provenance-and-motion-films.md](references/photo-provenance-and-motion-films.md).
- Build the 5 core views (Stamboom with Vertical Portrait-Card Kwartierstaat default + 16-gen Fan Chart + Horizontal Pedigree + Descendants; Rijksmuseum Archiefstukken + swipeable Lightbox with golden callouts; Tijdlijn; MapLibre GL JS v6 + OpenFreeMap Kaart with branch-scoped shared-place leak prevention; Kroniek) plus Person Drawer, shareable `/persoon/<id>` Full Page, qualitative *Zekerheid* cards, and embedded AI Family Archivist.
- Enforce the strict **4-tier Portrait Provenance gate** (`verified` / `inferred`, with `status === 'verified'` required for portraits across tree, timeline, and films and uncaptioned vintage prints quarantined in *Archiefstukken* with `person.portrait = null`) and verify every portrait batch on `4×6` contact sheets + live book-plate `:ocr`.
- Wire the deterministic 60fps **Motion-Design Documentary Engine** (per-person `24–40s` + per-branch `70–100s` films, `TreeClimbStage`, `JourneyMapStage`, `ArchivalStages`) with 5-role ElevenLabs `eleven_v4` (`-16 LUFS`) narration, voice-as-master-clock sync, `14 dB` Web Audio ducking, and `prefers-reduced-motion` support.

### Phase 6 — Tree-Scoped Auth, Visual QA, Vault Sync & Deployment
*Why it matters:* Guarantees zero unauthorized branch/asset leakage, zero UI regressions across viewports, and durable family-owned archival preservation.
- Read [references/design-and-ux-system.md](references/design-and-ux-system.md) (§5) and [references/data-architecture-and-storage.md](references/data-architecture-and-storage.md) (§1.1–§1.3).
- Serve the SPA and all private assets behind Cloudflare Workers (`run_worker_first: true`) + D1 + KV with neutral `/login` (Google OAuth + Resend 6-digit email code), `filterArchiveForTrees()`, `/data/* → 403`, and fail-closed `asset-scopes.json` across all protected asset prefixes.
- Run **mandatory pre-deploy gates**:
  1. `npx tsc --noEmit && npm run build` (confirm `dist/assets/maplibre-gl-worker*.mjs` exists).
  2. Independent **cross-vendor review** (Opus 5.6 builds ↔ GPT-6.3-Astra reviews, or vice versa).
  3. **Hidden Mac & `browser-render` Visual QA Gate** on mobile (`390×844`) and desktop (`1440×900`) across all 5 tabs, featured `PersonDrawer`/`PersonFullPage` photo galleries, Lightbox, Photo Carousel, and Film Player — verifying zero console errors, **`CLS <= 0.004`**, **`100% >= 40×40px` mobile tap targets**, zero AI-orb overlap, and inspecting every rendered screenshot via `read_file`.
  4. Hash-verified sync to the private OneDrive/SharePoint vault (`export_to_onedrive.py`, verifying `≤ 360`-char decoded SharePoint paths), deploy via `wrangler deploy`, and verify live HTTP probes (`200` on `/login`, `302`/`401` unauthenticated on `/`, `/api/archive`, `/portraits/*`, `/places/*`, `/sources/*`, and `403` on `/data/*`).

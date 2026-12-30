# Family Genealogy Archive Kit

Turn scattered home folders, scanned books, oral-history recordings, and public historical records into a **verified, bilingual (`NL` / `EN`), private family museum** — backed by locally archived holding-institution sources, honest qualitative confidence (*Zekerheid*), strict living-person privacy, and an interactive web app with a grounded AI Family Archivist.

This repository is a complete, **100% synthetic-data starter kit** combining:

1. **The [family-genealogy skill](skills/family-genealogy/SKILL.md) and six specialist handbooks** guide intake, archival research, 3-model paleography consensus, and independent review in your preferred AI coding harness.
2. **The Visual & Technical Architecture Guides** ([`docs/ARCHITECTURE_AND_VISUAL_GUIDE.md`](docs/ARCHITECTURE_AND_VISUAL_GUIDE.md) and [`docs/RESEARCH_MARATHON_PLAYBOOK.md`](docs/RESEARCH_MARATHON_PLAYBOOK.md)).
3. **The Full Runnable Web Application & Edge Security Stack** (`src/` + `worker/` + Cloudflare D1/KV migrations + reusable validation, packaging, and vector-indexing scripts) pre-loaded with **Familie Van der Meer & De Vries** — a 100% fictional 3-generation demo family (12 people across Haarlem, Delft, and Zwolle, including a divorced-and-remarried showcase and 3 illustrated synthetic archival plates).

> **Privacy boundary** — Build the app from this generic kit. Seed approved family records into D1 from a separate private data repository. Keep originals and private notes in the vault, and credentials in a secret store.

---

## Skill v8.7 · BFS Hop-1→5 Priority, Validator v6 Capture Ratchets & Two-Layer Portrait Discovery

The bundled [Skill v8.7](skills/family-genealogy/SKILL.md) builds on v8.6 with four structural upgrades:
- **BFS Hop-1→5 Priority Law ([`research-strategies.md`](skills/family-genealogy/references/research-strategies.md) §6.0):** Enforces depth before distant breadth — compute exact undirected BFS hop distance from the root person and close `Hop 0 → Hop 3`, then `Hop 4 → Hop 5` on portraits, biographies (`>= 80 chars`), and primary scans before expanding `Hop 6+` collateral lines.
- **Mandatory Post-Ingest Capture Hook & Validator v6 Ratchets ([`source-archival-pipeline.md`](skills/family-genealogy/references/source-archival-pipeline.md) §3.2, [`data-architecture-and-storage.md`](skills/family-genealogy/references/data-architecture-and-storage.md) §3):** Every wave-ingest script must trigger a post-ingest original-source capture pass, backed by blocking Validator v6 gates (`mensenlinq_unarchived == 0`, `delpher_article_missing_scan == 0`, `hop_0_5_empty_bios == 0`, physical `archivedCopyUrl` existence, and zero-regression ratchets on empty bios and unarchived external URLs).
- **Two-Layer Social-Media & Owner-Assisted Portrait Workflow ([`research-strategies.md`](skills/family-genealogy/references/research-strategies.md) §6.4, [`photo-provenance-and-motion-films.md`](skills/family-genealogy/references/photo-provenance-and-motion-films.md) Part 1):** Pairs open search-engine discovery (Layer 1, zero login/CAPTCHA/WAF bypass) with a Hop-sorted Markdown checklist of 1-click social/photo search links + deterministic local drop-folder importer (`import_owner_portraits.py`) for the archive owner's own signed-in browser (Layer 2).
- **Public Starter-Kit Default vs. Owner-Authorized Private Archive Scope Split ([`living-coverage.md`](skills/family-genealogy/references/living-coverage.md)):** Keeps this public kit's default strictly adults-only (`>= 18y`) and synthetic-only, while allowing an owner-curated private invite-only family archive to explicitly include younger relatives (`--include-minors`) strictly behind fail-closed authentication — never in public repos or unauthenticated assets.

Carried forward from v8.6, v8.5 and v8.4:
- **Modern Family-Notice Mining, `1985–2026` & Full-Parentele Expansion ([`research-strategies.md`](skills/family-genealogy/references/research-strategies.md) §§6.5–6.6):** Uses public obituaries to bridge post-publication years, audits ancestral couples for dead-end sons and daughters, and expands downward by branch and era with duplicate checks and explicit citations.
- **Bulk VLM Transcription & Photo-Description Pipeline ([`paleography-consensus.md`](skills/family-genealogy/references/paleography-consensus.md) §5):** Routes high-volume transcription and factual photo captioning to **Gemini 4 Hydrogen** (`9.4/10` on Dutch *gezinskaarten*, 19th-century handwriting, Delpher press, and photos; zero hallucination — `Haiku` photo-only fallback; `Luna` unsuitable for handwriting). Emits clean searchable Markdown (`raw-archive/transcripts/`) + enriched HTML proof sheets with explicit `[onleesbaar]` uncertainty markers (never guessing names/dates), followed on **every release wave** by a mandatory rebuild of **both** D1 FTS5 and semantic vector embeddings (`scripts/build_chat_search_index.py` → `chat-vectors.bin` / `chat-vectors-meta.json`).
- **Visual `scanHighlights` & PDF Page-1 Thumbnails ([`source-archival-pipeline.md`](skills/family-genealogy/references/source-archival-pipeline.md) §3.3, [`design-and-ux-system.md`](skills/family-genealogy/references/design-and-ux-system.md) §3):** Runs Apple Vision ANE OCR (`VNRecognizeTextRequest`) on printed scans + VLM highlight boxes on multi-deed/handwritten folios (capped at box area `<= 0.45`), framing spreads around `scanHighlights[0]` via `<HighlightedScanImage>` with an interactive toggle. Generates non-blank page-1 JPEG thumbnails for all PDFs (`public/documents/thumbs/`, `<= 800 px`, EXIF-stripped) inheriting exact parent-PDF branch ACLs in `asset-scopes.json`.
- **Multi-Folio Aktenummer Resolver, `>= 800 px` Resolution Gate & Stratified Visual Audit ([`source-archival-pipeline.md`](skills/family-genealogy/references/source-archival-pipeline.md) §§2.4 & 4):** Never stops at cover pages (`idx=0`) on MAIS/Memorix registers — uses proportional-jump + Vision aktenummer verification, skips `< 90 KB` microfiche range-index sheets, parses cited `p. > 1` on DDB & Internet Archive IIIF manifests, enforces `max(w, h) >= 800 px` minimum scan resolution, and requires a stratified multimodal visual sample audit (`n >= 64`) before major releases.
- **Role-Based `["admin-only"]` Living-Person Open-Web Portrait Policy ([`photo-provenance-and-motion-films.md`](skills/family-genealogy/references/photo-provenance-and-motion-films.md) Part 1, [`data-architecture-and-storage.md`](skills/family-genealogy/references/data-architecture-and-storage.md) §1.2):** Open public web ONLY (`>= 2` independent corroboration signals, ZERO login/CAPTCHA/social-wall bypass); every approved living portrait is permanently dual-saved (`public/portraits/<personId>.jpg` + `Portretten/`) and gated fail-closed **`["admin-only"]`** (`privacyReviewStatus: 'pending_owner_avg_review'`, `ACL_PAYLOAD_REV = 'r3'`) until explicit owner AVG/GDPR sign-off.
- **Binary-Scan + Clean-OCR Gate & Curated-Only `▶` Video (from v8.4):** Rejects metadata-only/UI-chrome stubs (`0` allowed), resolves Delpher via `resolver.kb.nl` (DIDL/`:ocr`/`:image` JP2→ALTO crops) and municipal/museum archives via open IIIF/Memorix/Picturae/De Ree APIs with a **Binary Scan Coverage Scorecard**, and renders `▶` play badges strictly on curated films or substantively documented biographies.

## Pass 10 · Epistemic Uncertainty & Validator Gates

The drawer and full page distinguish `oral_testimony` from documentary evidence. Supply optional `identityConfidence`, `fatherLinkConfidence`, `motherLinkConfidence`, `certaintyNotesNl` and `certaintyNotesEn` on the person or in `verificationDetails`. Each assessment uses the existing `ConfidenceTier` values. Omitted links do not inherit identity confidence. Partial-scope viewers do not receive free-text certainty notes or assessments for hidden parents.

Run `python3 scripts/probabilistic_validator.py --archive public/data/archive.json` for a local diagnostic, not a release certificate. The [generic validator](scripts/probabilistic_validator.py) ignores `confirmed` as a score floor, caps testimony-only evidence at 84, collapses explicit derivative `evidenceCluster` groups and excludes `evidenceRole: context_illustration` from scoring. The CLI reports anomalies without rewriting the input. Keep private reports out of this repository.

The bundled [Skill v8.7](skills/family-genealogy/SKILL.md) specifies additional [Validator v6 permanent gates (§3)](skills/family-genealogy/references/data-architecture-and-storage.md) for private pipelines, including portal and image classification, exact dates, event subjects, global plus nested chronology, and post-ingest source-capture & Hop 0–5 biography ratchets. These checks are not all automated by the generic script. Follow [research strategies §§2.3, 5.3 and 6](skills/family-genealogy/references/research-strategies.md) for Dutch access rules, the Per-Person Source Exhaustiveness Scorecard, and the mandatory ARSI Convergence Ledger. Repeat independent read-only disproof on untouched stratified samples until there are zero new P0 and zero substantive P1 findings, not a fixed number of cycles.

## End-to-End Methodology: From Home Shoebox to Museum-Grade Archive

Most family-tree projects stall in one of two ways: either unverified aggregator trees accumulate duplicate namesakes and broken links, or rich family letters and recordings sit unread inside folders nobody opens. This kit solves both through a disciplined **seven-phase methodology**:

```text
Private shoebox & oral history          Public open-archive APIs & scans
  (PDFs, books, photos, audio)            (civil, church, press, notarial)
               \                                       /
                v                                     v
  [Phase 0] Full-Corpus OCR & Local Audio   [Phase 1] Deterministic Seed Lock
                                   \         /
                                    v       v
                     [Phase 2] Multi-Wave Research Marathon
                       (Python harvesters + multi-model QA)
                                        |
                                        v
            [Phase 3] Zero-Aggregator Resolution & 4-Gate Visual QA
                                        |
                                        v
           [Phase 4] Compile Normalization, Zekerheid & Privacy Gates
                                        |
                                        v
         [Phase 5] Bilingual Museum App, Portraits, Films & AI Archivist
                                        |
                                        v
         [Phase 6] 5-Tier Storage, OneDrive Vault & Fail-Closed Cloudflare
```

### Phase 0 · Full-Corpus Intake (Read Everything You Already Own First)
Private family dossiers and oral histories consistently deliver the highest single-wave return — nicknames, maiden names, shops, street addresses, migration clues, and photo captions no public index carries.
- **Inventory & SHA-256 deduplication** into a canonical private vault before external searching begins.
- **Full-corpus OCR on scanned PDFs & books:** 80–90% of family PDFs are image-only scans. Run native Apple Silicon `PDFKit` + `Vision OCR` with **dual-page spread gutter splitting** so two-column books never merge across pages, convert legacy `.doc`/`.xls` files, and pull full-book KB/Delpher DIDL `:ocr` XML when books exist in public collections.
- **Local oral-history transcription:** Transcribe family audio/video recordings locally with `whisper.cpp` (`large-v3-turbo`) — or an explicitly authorized transcription tool — so intimate family recordings stay under your control.
- **Structured Markdown sidecars & epistemic separation:** Write YAML-header `.md` sidecars beside every original and read every shard with a parallel reading pass to build an **Oral-History & Dossier Clue Table** that strictly separates **proven facts**, **oral-history leads** (tagged `hypothesis` until corroborated), and **vault-only private material** (never published to the web app).

### Phase 1 · Deterministic Seed Harvesting (Civil & Household Anchor Lock)
Before spending LLM turns on open-ended exploration, run polite, cache-first Python harvesters to lock onto Generations 1–5:
- **Civil registration (*Burgerlijke Stand*)** birth, marriage, and death acts.
- **Both sides of *Bevolkingsregisters* & *Gezinskaarten* (1850–1939):** One household card routinely unlocks 2–3 generations, all siblings (including early infant deaths), exact birthplaces, occupations, and dated street moves.
- ***Huwelijksbijlagen* (marriage supporting papers):** Extracts, parents' death certificates, military discharge papers, and *akten van bekendheid* that reveal foreign origins and pre-1811 dates.
- **Two-independent-identifier join discipline:** Never link a record on surname + approximate year alone; require at least two independent corroborating anchors (e.g., both parents' names, spouse name, exact birthdate/place, or shared street address).

### Phase 2 · Multi-Wave Iterative Research Marathon & Archival Tactics
Each wave's newly confirmed maiden names, witnesses, street addresses, and villages become the input seeds for the next wave — climbing 4 to 12+ generations back without burning rate limits. Every tactic below is documented with concrete recipes and pitfalls in [`skills/family-genealogy/references/research-strategies.md`](skills/family-genealogy/references/research-strategies.md) and [`docs/RESEARCH_MARATHON_PLAYBOOK.md`](docs/RESEARCH_MARATHON_PLAYBOOK.md):

- **Zero-429 shared-queue harvesting across open Dutch, German & international APIs:**
  - **OpenArchieven 1.1** (`archive_code=` on `search.json`, `archive=` on `show.json`, single surname + single archive code per query, **paginate by raw row count before deduplication**),
  - **KB Delpher JSRU & DIDL** (one quoted CQL phrase per request, at least 1.8 seconds apart, with a known positive control, plus full-book `:ocr`),
  - **Regional `courant.nu` newspaper banks** and article crop URLs,
  - **German DDB *Deutsches Zeitungsportal* Solr + OAI-METS exact inner-page extraction (`zeitpunkt.nrw`)** — reading the METS XML `fileGrp` to fetch the true inner article page rather than falling for the front-page masthead trap,
  - **Stadsarchief Amsterdam** (5001 *Ondertrouw*, 5062 *Kwijtscheldingen*, 5075 *Notarieel*), **Memorix / IIIF**, **Dutch parliamentary & government SRU (`repository.overheid.nl/sru`)**, **WieWasWie / CBG**, **Archieven.nl**, **RKD Triply SPARQL**, **Rijksmuseum**, **RMO**, **Het Nieuwe Instituut**, **Heidelberg**, **Internet Archive**, **UK TNA / Gazette**, and **NARA / Library of Congress / HathiTrust**.
- **High-yield breakthrough tactics:**
  - **FAN-club & same-block/witness archaeology:** Tabulating godparents, wedding witnesses, neighbors, church *Lidmatenboeken*, and *attestaties* to break maternal brick walls.
  - **G6–G9 sibling expansion loops:** Cracking stalled direct ancestors by tracing younger siblings' marriages, deaths, and later civil/social-security filings where parents' full names and birthplaces appear.
  - **Pre-1811 record hierarchy.** Check denomination before joining generations. Look for a conversion or mixed marriage to explain a mismatch. Consult church DTB baptisms/banns/burials, **1811–1812 *Naamsaannemingen*** (essential in patronymic Frisian/northern/eastern lines), ***Impost op het Trouwen & Begraven*** (Holland *Gaarderregisters* revealing socio-economic brackets), ***Memories van Successie* (1818–1927)** (revealing married daughters' surnames, emigrants, and complete heir trees), ***Weeskamers* & Frisian *Autorisatieboeken* / *Stemkohieren***, and **1832 Cadastre (*OAT* + *Minuutplan*) & *Waterschappen***.
  - **Reverse street-address & business/occupation press searches:** Bridging post-1939 privacy cutoffs and OCR-garbled surnames via *Adresboeken*, *Telefoonboeken*, *Handelsregister*, and employer/shop/anniversary notices.
  - **Maritime, military, migration & colonial forensics:** Ship-manifest margin stamps, *Marhisdata*, *Lloyd's Register*, VOC/HAL/SMN, pre-1925 passport & draft/*Militieregisters*, CompGen WWI *Verlustlisten*, and WWII Oorlogsbronnen / Joods Monument / Arolsen records.
  - **Cemetery burial-lot cards & Hebrew epigraphy:** *Stenen Archief* patronymic chains and German-Jewish community press.
  - **Museum & auction provenance / biographical dictionaries:** RKD, Rijksmuseum, RMO, and historical art/architecture periodicals.
  - **Offline 3-model paleography consensus & RSI IIIF re-acquisition:** Every 2–3 waves, crop already-downloaded `2,000–8,000 px` scans locally (zero 429 risk) and run independent multi-model vision transcription with `3×` micro-crop tie-breaking (benchmarked on **90 primary scans / 270 blind reads + 55 `3×` micro-crops** and **151 crisp IIIF rescues** in [`skills/family-genealogy/references/paleography-consensus.md`](skills/family-genealogy/references/paleography-consensus.md)). When a scan fails legibility or turns out to be a low-resolution thumbnail, trigger the **RSI self-healing IIIF re-acquisition loop** back to the holding institution's native `full/max` manifest before re-reading.
  - **WWII / CABR reading-room discipline:** Separate digitized index metadata (e.g., *Oorlogsbronnen*, *Arolsen*, *Joods Monument*) from physical reading-room dossiers (such as *CABR* / *Centraal Archief Bijzondere Rechtspleging*) — log reading-room leads with exact inventory numbers and access conditions without fabricating dossier contents from an index stub.
  - **Surname phonetic & orthographic reverse-engineering:** Systematic variant expansion across pre-1811 Dutch, German, French, and Latin spellings.
  - **Independent multi-model review & fleet reliability laws:** Run deterministic harvesters first, then assign one API family per worker. Cap concurrent runs at **MAX 2 per provider**, keep vision/extraction prompts to **3-document lean mini-batches**, split bilingual translation passes (NL authoring first, then `--tools ""` pure-text EN translation), compare disputed readings blind, checkpoint partial results atomically, and audit every 4–5 waves. Respect `robots.txt`, cooldowns, and maintenance windows.

### Phase 3 · Zero-Aggregator Preservation & 4-Gate Visual QA
Aggregators (`openarchieven.nl`, `geneanet.org`) are discovery indexes, never final citations.
- **Zero-Aggregator Invariant across all three surfaces** (`source.url`, `artifact.sourceUrl`, and `source.repository`/`reference`): Resolve every record to its **original holding institution** via cache-first A2A metadata and institutional permalink resolvers, preserving discovery keys only as `OA-index: <code>:<id>` and using `url = null` rather than fabricating a fake homepage.
- **Dual-link local archiving & Binary-Scan + Clean-OCR Gate:** Give readers both the holding institution’s permalink and a protected local proof sheet embedding the actual digitized scan JPEG wherever publicly available (KB `resolver.kb.nl` DIDL/`:ocr`/`:image` JP2→ALTO-cropped clippings for Delpher; open IIIF/Memorix/Picturae/De Ree/API scans for municipal/museum archives), rejecting metadata-only/UI-chrome stubs (`0` allowed) and publishing a per-repository **Binary Scan Coverage Scorecard** while preserving full originals in the private vault.
- **Four mandatory media QA gates** before promoting any scan:
  1. **Bytes & full decode:** Verify HTTP status, MIME, magic bytes, sensible byte thresholds, and full decode via `PIL Image.load()`.
  2. **Exact & content deduplication:** MD5/SHA-256 hash dedupe across all waves plus placeholder blocklists (*"Digitalisering volgt nog"*).
  3. **Inner-page & masthead verification:** Confirm printed issue, page, column, and target text match — never mistaking a newspaper front-page masthead for the interior notice.
  4. **Labelled visual contact sheets:** Render `≤ 1,200 px` sheets (`6–8` tiles) and inspect every tile visually before promotion.

### Phase 4 · Compile-Time Normalization, Qualitative *Zekerheid* & Living-Person Privacy
Frontend TypeScript casts cannot protect React from malformed JSON at runtime.
- **Deterministic compile-time normalization & exception gates:** Normalize every array (`events`, `callouts`, `compareIds`, `linkedPersonIds`, bilingual fallbacks), run recursive `strip_nulls()`, and assert graph invariants with explicit Python exceptions (`ValueError`/`RuntimeError`) so zero undefined arrays, zero dangling references, and zero ancestry cycles (**3-color DFS DAG check**) ever ship.
- **Honest qualitative confidence (*Zekerheid*):** [`scripts/probabilistic_validator.py`](scripts/probabilistic_validator.py) combines primary-source log-odds weights, diminishing-returns multi-domain corroboration, and **P0/P1/P2 bio-chronological plausibility checks** into four transparent qualitative bands — **Zeer hoog** (*Very high*), **Hoog** (*High*), **Gemiddeld** (*Medium*), and **Laag** (*Low*) — with expandable factor breakdowns instead of false-precision percentages.
- **Living-person privacy guardrails:** Retain exact `birthDate` solely for authorized client-side dynamic age calculation, while stripping living `notes`, speeches, private chats, street addresses, postal codes, personal emails, phones, and sensitive IDs strictly into the private vault.

### Phase 5 · Museum-Grade Bilingual Visualization & Grounded AI Archivist
One permission-scoped family graph rendered in calm archival typography (`Newsreader` + `Inter` + `Cormorant Garamond` on `#F9F8F4` parchment):
- **Four tree views + multi-partner/divorce geometry:** Vertical Portrait-Card Kwartierstaat, Horizontal Pedigree, 16-generation Fan Chart (*Waaier*), and Descendants (*Nazaten*) with flanking divorced/current-partner connectors (`⚭` current vs. dashed terracotta `gescheiden`/`divorced` pill), grouped child-to-couple attribution rails, and full relationship-path tracing.
- **3D MapLibre GL JS v6 Globe (`Kaart`):** Native globe projection with warm parchment atmosphere fog, `3D | 2D` Mercator toggle, Origins and International filters, expandable bilingual location stories and linked people. The bundled atlas works offline for the basemap. Set `VITE_MAP_STYLE_BASE` to a styles directory serving `positron` and `liberty` for vector tiles.
- **Thematic Family Stories reading room (`Verhalen` / `Stories`) & Timeline (`Tijdlijn`):** A data-driven Featured spotlight, six thematic shelves, distinct covers with a typographic fallback, and inline person previews in the reader. Shared [filter dropdowns](src/components/FilterDropdown.tsx) also narrow the chronicle and its footnoted chapters.
- **Rijksmuseum Plate Gallery (`Archiefstukken`) & full-width Registers:** Curated plates and promoted scans with `%-coord` golden callouts, links to related plates for comparison, explicit bilingual **Family Relevance** (`relevanceNl` / `relevanceEn`), slim-column registers (*Visuele archiefstukken* & *Volledig bronnenregister*) with sticky filters, sortable headers and floating Portal previews, and browser Back/Forward (`pushState`/`popstate`) navigation.
- **Portraits-First Face Archive, 4-Tier Provenance & Curated-Only 60fps Documentary Films:** Strict separation of `source` vs. `basis` (`verified` vs. `inferred`, quarantining uncaptioned prints in *Archiefstukken* with `person.portrait = null`), multi-source Tier A/B face-portrait harvesting with permanent dual-location JPEG preservation (`public/portraits/` + `Portretten/` vault), `<= 8`-tile visual contact-sheet QA, clean circular portraits (`rounded-full`), and selective curated-only `▶` video affordances (never default on sparse/stub/minimal living cards) driving deterministic 60fps per-person/per-branch documentary films with 5-role ElevenLabs `eleven_v4` (`-16 LUFS`) voice-as-master-clock narration, `14 dB` Web Audio ducking, and silent caption-timed fallback.
- **Grounded AI Family Archivist (`Archivaris` / `Archivist`):**
  - Defaults to **Claude Sonnet 5.6** (`claude-sonnet-5-6`) when Anthropic is configured, with **1-click switching** to **Claude Opus 5.6** (`claude-opus-5-6`), **Gemini 3.1 Pro**, and **Gemini Flash** (voice default), plus selectable `low` / `medium` / `high` reasoning effort and 3-breakpoint **Anthropic Prompt Caching**.
  - **Hybrid Retrieval (RRF, `k = 60`):** 256-dim int8 Matryoshka semantic vectors (`gemini-embedding-001`) + in-memory BM25 + Cloudflare D1 FTS5 full-text search — every path strictly pre-filtered to the signed-in viewer's `allowedTrees`.
  - Interleaved SSE streaming with collapsible inline tool calls, GFM pipe tables, React Portal `[1]` citation hover previews, persistent per-user D1 conversation history, and **full-duplex Gemini Live WebSocket Voice** (`16 kHz` PCM16 in / `24 kHz` PCM16 out, instant barge-in, strict CSWSH `Origin` validation, in-Worker scoped tool bridge).
  - **Read aloud** plays a single answer through [Gemini 2.5 Flash TTS](worker/tts.ts). `POST /api/archivist/tts` returns WAV audio in the `Charon` voice by default. The [Archivist widget](src/components/ArchivistWidget.tsx) caches audio for repeat playback during the client session.
- **Family collaboration** starts with a personal, one-time [WhatsApp invite link](worker/invites.ts). The recipient opens `/uitnodiging/*` in the [claim view](src/components/InviteClaimView.tsx) and verifies an identity. Members can use the [suggestion form](src/components/ContributionModal.tsx) or ask the Archivist to call [`submit_archive_suggestion`](worker/chatTools.ts). Both queue a suggestion in the [Contributions Inbox](worker/contributions.ts). [Chat attachments](src/components/chat/attachments.ts) support photos and PDFs with client-side image compression.
- **Review** happens in the four tabs of [Access Manager](src/components/AccessManagerModal.tsx) for members, invites, contributions and activity. An administrator can apply a supported person correction to live D1 in one click with `applyContributionPatchToDb`. Check the evidence before applying a change.

### Phase 6 · 5-Tier Storage, OneDrive/SharePoint Vault & Fail-Closed Cloudflare Delivery
- **Two repositories and a raw vault.** This generic starter contains the application, Worker, migrations, reusable tools and synthetic demo. A private family-data repository owns research waves, `data/familyArchive.json`, `config/archive-config.json` and the inputs for D1 seeding and R2 sync. D1 holds approved records and permissions, KV handles sessions and optional private R2 holds approved media. Keep originals, interviews, transcripts and private notes in the separate OneDrive/SharePoint vault. Verify SHA-256 hashes and keep decoded paths within 360 characters including tenant and library.
- **Runtime configuration** flows from [D1](worker/archiveDb.ts) through authenticated `/api/archive` to [`useArchiveConfig()`](src/utils/archiveConfig.tsx). Admin config CRUD uses `GET` and `PUT /api/admin/config` to read and replace settings, including adding or removing entries in a list. A version bump invalidates cached projections. [`public/.assetsignore`](public/.assetsignore) excludes the generated archive and asset permission JSON from Workers Assets.
- **Fail-closed edge security:** Cloudflare Workers (`run_worker_first: true`) serves a neutral `/login` (Google OAuth + PKCE or Resend 6-digit email OTP), enforces `allowed_trees DEFAULT '[]'` in D1, fails closed on KV revocation-overlay read failures, blocks external `/data/*` with `403`, filters every person/event/story/place/film through [`worker/treeFilter.ts`](worker/treeFilter.ts), and checks private media paths against D1 `archive_asset_scopes`.
- **Activity** flows in batches to [Worker telemetry](worker/telemetry.ts), which writes D1 `activity_log` and serves the admin summary. [Client telemetry](src/utils/telemetry.ts) runs `import('posthog-js')` only after login with `POSTHOG_KEY` configured. Set `POSTHOG_HOST` for the project region. Logout resets the client identity. Review identity fields and autocapture before enabling this optional integration.
- **Mobile installation & public map tile caching** uses the [manifest](public/manifest.webmanifest), [neutral icons](public/icons/icon-192.png), [install helpers](src/utils/pwa.ts) and [banner](src/components/PwaInstallBanner.tsx). The [Worker](worker/index.ts) checks exact paths in `PUBLIC_PWA_ASSET_MIMES` and rejects HTML SPA fallbacks for public files and bundles. The [service worker](public/sw.js) caches only public bundles, icons, the manifest, and a separate bounded LRU cache (`family-archive-map-v1`, max 120 entries) for strictly public CORS OpenFreeMap tiles. Failed app navigation while offline returns a bilingual NL/EN `503` page with zero private data. Logout clears all caches.
- **Two-phase boot & fail-closed IndexedDB SWR cache** starts with `GET /api/auth/me` (returning `scopeFingerprint`) and checks [`archiveCache.ts`](src/utils/archiveCache.ts) for a matching `(scopeFingerprint, lang)` snapshot. On a cold tree load, the client fires `GET /api/archive?mode=boot&lang=nl|en` (`boot-v1`, 30-field / 60-arg SQLite `json_object` incl. internal review-gate fields) in parallel with `GET /api/archive?mode=core&lang=nl|en` (`core-v3`), painting the tree immediately while full data upgrades in place. On a warm load, the cached `core-v3` paints immediately and revalidates conditionally via `If-None-Match`. [The hydrator](src/utils/archiveHydrate.ts) supports `boot-v1`, `core-v1`, `core-v2` and `core-v3`. [App.tsx](src/App.tsx) merges the second language only when `X-Archive-Version` and `X-Archive-Scope` match. The static demo has both languages and switches without API calls.
- **Deferred reads & uniform `404` anti-oracle boundary** use `/api/archive/sources` (optionally `?personId=<id>`), `/api/archive/films`, `/api/archive/story/:id` and `/api/archive/artifact/:id`. The Worker checks current access before evaluating `If-None-Match` and returns a uniform **`404`** (`{ error: 'Not found' }`) for both missing and out-of-scope sub-resources so restricted accounts cannot probe record existence, while session endpoints (`/api/auth/me`, `/api/archive`) fail closed with `401`/`403`. `ACL_PAYLOAD_REV = 'r3'` versions the scope/payload validator (holding `pending_owner_avg_review` portraits/gallery/artifacts strictly `["admin-only"]`), and [`worker/treeFilter.ts`](worker/treeFilter.ts) sanitizes nested event links, `parentIds`, pending living media, and partial-scope footnotes/books/interviews. Internal reads use `getScopedArchiveDatasetFromDb`, and a `WeakMap` reuses normalized BM25 documents per scoped dataset.
- **Session safety** uses `refreshSeqRef` to discard stale responses, `BroadcastChannel('family-archive-session')` to expire open tabs together, server-verified logout (retaining a retry banner if `POST /api/auth/logout` fails), and `pagehide`/`pageshow` BFCache guards that hide frozen snapshots and reload on restoration. An archive `401`, session `403`, scope change, or logout immediately clears IndexedDB, Cache Storage, local chat caches, state, and telemetry before returning to `/login`.
- **Layout, typography and mobile navigation** standardize UI controls on `12px` labels, `11px` metadata, and `14px` prose (`src/index.css`) and target `CLS <= 0.005` with reserved image dimensions, [SourceCardSkeleton](src/components/PersonDrawer.tsx), genuine Newsreader 600, calibrated Newsreader Fallback metrics, and a shared `<MapPreview />` SVG handoff into WebGL. Mobile phones default Pedigree to 3 generations, apply `env(safe-area-inset-bottom)` clearance across bars/drawers/lightbox, hide the floating Archivist orb behind open mobile drawers/modals, offer full NL/EN in [Access Manager](src/components/AccessManagerModal.tsx), support direct place/story jumps from [CommandSearch](src/components/CommandSearch.tsx), and keep 40 × 40 px tap targets. Keep gallery years as strings (`"1938"`). Each Escape press dismisses one layer. Network-aware idle/hover prefetching warms `PlacesView` only after full core is interactive, and [main.tsx](src/main.tsx) handles `vite:preloadError` with at most one online reload per tab session.

---

## Handbooks & Deep Guides

| Document | Purpose |
|---|---|
| [`skills/family-genealogy/SKILL.md`](skills/family-genealogy/SKILL.md) | Master 7-phase AI skill entrypoint and 5 non-negotiable gates |
| [`skills/family-genealogy/references/research-strategies.md`](skills/family-genealogy/references/research-strategies.md) | Zero-429 API taxonomy, 10 deep archival & paleography methods, multi-model orchestration, 24-strategy ROI table |
| [`skills/family-genealogy/references/source-archival-pipeline.md`](skills/family-genealogy/references/source-archival-pipeline.md) | Zero-Aggregator Invariant, 36 Dutch archive resolvers, Multi-Folio Aktenummer & DDB/IA IIIF page resolver, Binary-Scan + Clean-OCR Gate, `scanHighlights` & PDF page-1 thumbs, `>= 800 px` gate & stratified visual audit (`n >= 64`) |
| [`skills/family-genealogy/references/paleography-consensus.md`](skills/family-genealogy/references/paleography-consensus.md) | 3-model blind paleography consensus (90-scan / 270-read / 55 micro-crop benchmark, 151 IIIF rescues), Bulk VLM Transcription & Photo-Description (`Gemini 4 Hydrogen`, `[onleesbaar]` honesty, mandatory FTS5 + vector rebuild) |
| [`skills/family-genealogy/references/data-architecture-and-storage.md`](skills/family-genealogy/references/data-architecture-and-storage.md) | Two repositories, D1, optional R2, OneDrive ≤ 360-char vault sync, mandatory FTS5 + vector rebuild, PDF thumb ACL inheritance, `["admin-only"]` privacy-review gate (`ACL_PAYLOAD_REV = 'r3'`), compile-time normalization & qualitative *Zekerheid* |
| [`skills/family-genealogy/references/design-and-ux-system.md`](skills/family-genealogy/references/design-and-ux-system.md) | Museum design tokens, 4 tree views, `<HighlightedScanImage>` & PDF thumbs, plate gallery/lightbox, MapLibre cartography, bilingual React, neutral auth & Archivist |
| [`skills/family-genealogy/references/photo-provenance-and-motion-films.md`](skills/family-genealogy/references/photo-provenance-and-motion-films.md) | 4-tier Portrait Provenance gate, Tier A/B1/B2 face-harvesting swarm (incl. `["admin-only"]` living-person open-web policy), dual-location portrait preservation, `<= 8`-tile contact-sheet QA, curated-only `▶` video & 60fps films |
| [`docs/ARCHITECTURE_AND_VISUAL_GUIDE.md`](docs/ARCHITECTURE_AND_VISUAL_GUIDE.md) | Deep visual & technical blueprint of every UI, retrieval, voice, film, and security choice |
| [`docs/RESEARCH_MARATHON_PLAYBOOK.md`](docs/RESEARCH_MARATHON_PLAYBOOK.md) | Practical operator playbook for running multi-wave archival research sprints end to end |

---

## Repository Map

```text
family-genealogy-archive-kit/
|-- skills/family-genealogy/
|   |-- SKILL.md                 Seven-phase AI methodology entrypoint
|   `-- references/              Six complete specialist handbooks (incl. 3-model paleography consensus)
|-- docs/
|   |-- ARCHITECTURE_AND_VISUAL_GUIDE.md
|   `-- RESEARCH_MARATHON_PLAYBOOK.md
|-- config/                      Declarative synthetic archive example
|-- src/                         React 19 + Tailwind 4 + D3 + MapLibre GL v6 UI & synthetic master data
|-- worker/                      Cloudflare Worker auth, fail-closed treeFilter, Hybrid Archivist & Live Voice
|   `-- migrations/              D1 search, chat, invites, contributions, activity, archive and config
|-- migrations/                  D1 membership (`allowed_trees DEFAULT '[]'`), audit logs & source catalog
|-- scripts/
|   |-- probabilistic_validator.py   Bayesian confidence + 3-color DFS DAG + P0/P1/P2 bio-chronology checks
|   |-- emit_worker_data.py          Optional staging files for indexing and scope checks
|   |-- seed_archive_to_d1.py        Validates SQL locally and seeds D1 with readback
|   |-- sync_media_to_r2.py          Optional private media sync by SHA-256 manifest
|   `-- build_chat_search_index.py   Optional 256d int8 Matryoshka semantic vector index builder
|-- public/                      Synthetic plates, neutral icons, manifest and service worker
|-- .env.example                 Required & optional Worker secret variable names
`-- wrangler.jsonc.example       Cloudflare Workers, ASSETS (`run_worker_first: true`), D1, KV and optional R2 bindings
```

---

## 5-Minute Quickstart (Local Demo Mode)

Requires Node.js LTS, npm, and Git.

```sh
git clone "$KIT_REPOSITORY_URL" family-genealogy-archive-kit && cd family-genealogy-archive-kit
npm install && npm run dev
```

Open the local URL printed by Vite. The synthetic 3-generation demo (**Familie Van der Meer & De Vries**, rooted at `demo-root` = Lucas van der Meer) loads immediately **with zero backend secrets**. Try:
- Switching between **NL** and **EN** and exploring all four tree views (switch root to **Thomas van der Meer** in Descendants view to see the divorced-and-remarried flanking partner geometry and child-to-couple attribution rails).
- Opening **Verhalen / Stories**, **Archiefstukken** (click any synthetic plate for golden callouts, Family Relevance, and compare mode), **Tijdlijn**, **Kaart** (3D Globe + `3D | 2D` toggle across Haarlem, Delft, and Zwolle), and **Kroniek**.

| Local Vite Demo (`npm run dev`) | Private Cloudflare Installation (`wrangler deploy`) |
|---|---|
| Runs completely locally on the bundled synthetic demo with zero API keys; switches languages, tree views, stories, plates, map, and caption-timed film scenes. | Cloudflare Worker enforces `/login`, D1 membership, fail-closed `allowedTrees` filtering, D1 media permissions, D1 FTS5 + 256d semantic vectors, persistent chat history, and Gemini Live Voice. |

> **Security note:** Never deploy Vite's `dist/` or `public/` as an unprotected static site with real family data. In production builds (`npm run build`), the app refuses to fall back to bundled data and requires the authenticated `/api/archive` Worker endpoint.

Verify TypeScript and the production bundle from the repository root:

```sh
npx tsc --noEmit && npm run build
```

Confirm `dist/assets/maplibre-gl-worker*.mjs` is emitted.

---

## Installing & Running the AI Skill on Your Own Family

Copy the entire `skills/family-genealogy/` folder (keeping all six files under `references/` intact):

```sh
mkdir -p "$HOME/.agents/skills"
cp -R skills/family-genealogy "$HOME/.agents/skills/"
```

For workspace-scoped skill discovery (Claude Code `.claude/skills/family-genealogy/` or shared `.agents/skills/family-genealogy/`), place the folder in your research workspace and reopen your agent session so it loads under the skill name `family-genealogy`.

Start with a safe dry run on the synthetic demo before pointing it at private family files:

> Read `skills/family-genealogy/SKILL.md` and `references/research-strategies.md`. Using only the synthetic demo archive, build a Phase 0 clue table for `demo-root` separating proven facts, open questions, and vault-only material. Cite exact source IDs and do not query external archives.

---

## Customizing for Your Own Family

Start with the [example config](config/archive-config.example.json). The synthetic family uses `demo-root`, the four tree scopes `van-der-meer`, `de-vries`, `bakker` and `jansen`, and the shared branch `core`. Give each branch its own labels, colors and scope mapping. The four tree filters use the IDs in [the UI scope list](src/utils/i18n.tsx). Keep those IDs when relabeling for another family. Check the [record types](src/types/genealogy.ts), [scope filter](worker/treeFilter.ts) and [storage handbook](skills/family-genealogy/references/data-architecture-and-storage.md) when changing IDs.

Run the [D1 seeder](scripts/seed_archive_to_d1.py) from the kit with Python 3.10+ and explicit paths into Repo 2. Set `FAMILY_REPO` to that checkout. The dry run emits sensitive SQL into a fresh private directory and checks it in SQLite.

```sh
archive="${FAMILY_REPO:?Set FAMILY_REPO}/data/familyArchive.json"
config="$FAMILY_REPO/config/archive-config.json"
seed_dir="$(mktemp -d)"
python3 scripts/probabilistic_validator.py --archive "$archive" &&
python3 scripts/seed_archive_to_d1.py --dry-run --archive "$archive" \
  --config "$config" --out-dir "$seed_dir"
```

The seeder recomputes fail-closed scopes from the archive and config by default. Review row counts, roots and asset permissions. Keep generated SQL out of Git and remove it after verification. [The optional emitter](scripts/emit_worker_data.py) prepares local indexing inputs. Its generated JSON files are unnecessary for D1 delivery.

### Optional 256-Dimensional Semantic Search Index

For the synthetic demo, stage the index input and count entities locally. Run private indexing in an isolated workspace with the approved export as `public/data/archive.json`. Keep that file out of Git and the frontend build.

```sh
python3 scripts/emit_worker_data.py
python3 scripts/build_chat_search_index.py --dry-run
```

Only after confirming the indexable text is approved for external embedding, supply `GEMINI_API_KEY` and generate the matched `public/data/chat-vectors.bin` + `public/data/chat-vectors-meta.json` pair (gitignored and blocked externally by `/data/* → 403`):

```sh
GEMINI_API_KEY=... python3 scripts/build_chat_search_index.py
```

---

## Private Deployment (Cloudflare Workers + D1 + KV + optional R2 + OneDrive Vault)

### 1. Create Cloudflare D1 & KV and configure `wrangler.jsonc`

```sh
cp wrangler.jsonc.example wrangler.jsonc
npx wrangler d1 create family-archive
npx wrangler kv namespace create AUTH_KV
```

Update `REPLACE_WITH_YOUR_D1_ID`, `REPLACE_WITH_YOUR_KV_ID`, your custom hostname (replacing `stamboom.example.com`), `ARCHIVE_TITLE`, and verified Resend `MAIL_FROM` / `MAIL_REPLY_TO` in `wrangler.jsonc`. Keep **`run_worker_first: true`** on `ASSETS`.

### 2. Initialize D1 Schemas

The [initial schema](migrations/0001_init.sql) sets `allowed_trees` to `'[]'`. [Migration 0005](worker/migrations/0005_analytics_invites_contributions.sql) adds activity, invite links, contributions and attachments. [Migration 0006](worker/migrations/0006_archive_db_and_config.sql) adds structured archive records, declarative configuration and media permissions. [Migration 0007](worker/migrations/0007_r2_attachments.sql) adds an R2 key for attachments and preserves existing D1 uploads. Apply the schemas in order on a fresh database. Apply 0007 only once.

```sh
npx wrangler d1 execute family-archive --remote --file=migrations/0001_init.sql
npx wrangler d1 execute family-archive --remote --file=worker/migrations/0003_archivist_fts_schema.sql
npx wrangler d1 execute family-archive --remote --file=worker/migrations/0004_archivist_chat_history.sql
npx wrangler d1 execute family-archive --remote --file=worker/migrations/0005_analytics_invites_contributions.sql
npx wrangler d1 execute family-archive --remote --file=worker/migrations/0006_archive_db_and_config.sql
npx wrangler d1 execute family-archive --remote --file=worker/migrations/0007_r2_attachments.sql
```

After the dry run succeeds, repeat the seeder command above with `--remote --db family-archive` in place of `--dry-run`. It verifies remote row counts. **A full seed replaces archive tables.** Back up an existing database and reconcile live edits with Repo 2 before reseeding. Use `--verify-only` for a remote count check without writing.

> Note: `0003_archivist_fts_schema.sql` drops and recreates `archive_chunks` / `archive_chunks_fts`; back up or plan a reindex before re-running on an existing database. After loading approved single-scope text chunks into `archive_chunks`, rebuild FTS5 with `INSERT INTO archive_chunks_fts(archive_chunks_fts) VALUES('rebuild')`.

#### Optional private media in R2

After migration 0007, create a private bucket. Uncomment `r2_buckets` in your copy of [wrangler.jsonc.example](wrangler.jsonc.example) and set the bucket name for `MEDIA_BUCKET`. The [sync tool](scripts/sync_media_to_r2.py) reads `public/` relative to its own repository root. In an isolated private staging directory, put the script in `scripts/` and only approved derivatives under the matching `public/` media folders. Keep this staging directory separate from the app build.

```sh
python3 scripts/sync_media_to_r2.py --bucket "$R2_BUCKET" --account-id "$CLOUDFLARE_ACCOUNT_ID" --dry-run
```

Review the SHA-256 diff manifest plan. Omit `--dry-run` to upload, then repeat with `--verify` to check remote sizes. The tool prefers S3 SigV4, falls back to REST credentials or uses Wrangler with `--use-wrangler`.

[mediaR2.ts](worker/mediaR2.ts) serves authorized `HEAD` and `GET` requests from R2 first, falling back to `ASSETS` when the binding or object is missing. Both paths follow the fail-closed D1 access check. Test `ETag`/`304` and `Range`/`206` with an authorized viewer.

[ContributionModal.tsx](src/components/ContributionModal.tsx) and [chat attachments](src/components/chat/attachments.ts) use multipart `FormData`. R2 accepts up to **15 MB** per attachment. With no bucket bound, D1 stores attachments up to **1.8 MB** and larger uploads are rejected.

### 3. Seed Your First Administrator

Replace `ADMIN_EMAIL_HERE` and the scopes below with your own email and family branch IDs:

```sh
npx wrangler d1 execute family-archive --remote --command="$(cat <<'SQL'
INSERT INTO users
  (email, name, greeting, relation, role, allowed_trees, default_root_id, added_at, updated_at)
VALUES
  ('ADMIN_EMAIL_HERE', 'Archivaris', 'Welkom', 'Beheerder', 'admin',
   '["van-der-meer","de-vries","bakker","jansen"]', 'demo-root',
   datetime('now'), datetime('now'));
SQL
)"
```

### 4. Configure Secrets

Use [`.env.example`](.env.example) as your checklist and store secrets via Wrangler (never commit `.dev.vars` or `.env`):

```sh
npx wrangler secret put SESSION_SECRET
npx wrangler secret put RESEND_API_KEY
npx wrangler secret put ANTHROPIC_API_KEY     # defaults Archivist to claude-sonnet-5-6 (1-click claude-opus-5-6)
npx wrangler secret put GEMINI_API_KEY        # Gemini 3.1 Pro / Flash, 256d vectors & Gemini Live Voice
```

Optional secrets: `ADMIN_API_SECRET` (Bearer CLI/MCP automation), `ADMIN_EMAILS` (comma-separated bootstrap admins), and `GOOGLE_CLIENT_ID` + `GOOGLE_CLIENT_SECRET` (register `https://<your-domain>/api/auth/google/callback`; remove the placeholder `GOOGLE_CLIENT_ID` from `vars` if storing it as a secret).

### 5. Vault Sync, Build, Deploy & Security Probes

Sync raw scans, OCR sidecars, oral-history recordings, transcripts, and private living-person notes to your private OneDrive/SharePoint vault (decoded path `≤ 360` characters + SHA-256 verification), then build and deploy:

```sh
npx tsc --noEmit && npm run build && npx wrangler deploy
```

Verify the live fail-closed security boundary immediately after deploy:

```sh
base=https://stamboom.example.com
for path in /login / /api/archive '/api/archive?mode=boot&lang=nl' '/api/archive?mode=core' '/api/archive?mode=core&lang=nl' '/api/archive?mode=core&lang=en' /api/archive/sources /api/archive/films \
  /api/archive/story/probe /api/archive/artifact/probe /api/archivist/models /api/archivist/voice-live \
  /data/archive.json /data/asset-scopes.json /data/chat-vectors.bin \
  /portraits/probe /photos/probe /artifacts/probe /documents/probe /sources/probe /places/probe /audio/probe
do
  curl -sS --max-time 10 -o /dev/null -w "%{http_code} $path\n" "$base$path"
done
```

- [ ] Anonymous `/login` returns **`200`** with neutral zero-leak branding; `/` redirects **`302`** to `/login`.
- [ ] Anonymous requests to protected archive APIs and media prefixes return **`401`**.
- [ ] External `/data/*` returns **`403`** even when signed in.
- [ ] A restricted single-branch member sees only their authorized people, stories, shared-place excerpts, films, search hits, and assets (`403` on unauthorized or unclassified asset paths; partial-scope `footnotes`, `books`, `audioInterviews`, and out-of-scope nested event links are pruned).
- [ ] Repeat each detail request (`/api/archive/story/:id`, `/api/archive/artifact/:id`, `/api/archive/sources?personId=<id>`) with its `If-None-Match` header. An authorized match returns `304`. Missing or out-of-scope records return a uniform **`404`** for a signed-in viewer, even with a matching validator.
- [ ] An unknown `/icons/` file returns `404`. With the service worker active, offline navigation shows only the NL/EN `503` page.
- [ ] Revoking a member invalidates access immediately and logging out wipes IndexedDB (`family_archive_cache`), Service Worker caches (shell + public map cache), BroadcastChannel peer tabs, and client-side `archivist_history_*` / `archivist_model_prefs_*` caches.

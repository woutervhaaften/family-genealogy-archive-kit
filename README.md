# Family Genealogy Archive Kit

Turn scattered home folders, scanned books, oral-history recordings, and public historical records into a **verified, bilingual (`NL` / `EN`), private family museum** — backed by locally archived holding-institution sources, honest qualitative confidence (*Zekerheid*), strict living-person privacy, and an interactive web app with a grounded AI Family Archivist.

This repository is a complete, **100% synthetic-data starter kit** combining:

1. **The End-to-End Methodology & 6-File AI Skill** ([`skills/family-genealogy/`](skills/family-genealogy/SKILL.md) + 5 deep specialist handbooks) — battle-tested across multi-wave archival marathons and ready to run in Claude Code, Codex, or Antigravity on your own family.
2. **The Visual & Technical Architecture Guides** ([`docs/ARCHITECTURE_AND_VISUAL_GUIDE.md`](docs/ARCHITECTURE_AND_VISUAL_GUIDE.md) and [`docs/RESEARCH_MARATHON_PLAYBOOK.md`](docs/RESEARCH_MARATHON_PLAYBOOK.md)).
3. **The Full Runnable Web Application & Edge Security Stack** (`src/` + `worker/` + Cloudflare D1/KV migrations + reusable validation, packaging, and vector-indexing scripts) pre-loaded with **Familie Van der Meer & De Vries** — a 100% fictional 3-generation demo family (12 people across Haarlem, Delft, and Zwolle, including a divorced-and-remarried showcase and 3 illustrated synthetic archival plates).

> **Privacy boundary:** This starter contains zero real personal or family data. Keep original scans, interviews, private living-person notes, and credentials strictly in your private fork and personal vault.

---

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
  - **KB Delpher JSRU & DIDL** (historical newspapers + full digitized books via `:ocr`),
  - **Regional `courant.nu` newspaper banks** and article crop URLs,
  - **German DDB *Deutsches Zeitungsportal* Solr + OAI-METS exact inner-page extraction (`zeitpunkt.nrw`)** — reading the METS XML `fileGrp` to fetch the true inner article page rather than falling for the front-page masthead trap,
  - **Stadsarchief Amsterdam** (5001 *Ondertrouw*, 5062 *Kwijtscheldingen*, 5075 *Notarieel*), **Memorix / IIIF**, **Dutch parliamentary & government SRU (`repository.overheid.nl/sru`)**, **WieWasWie / CBG**, **Archieven.nl**, **RKD Triply SPARQL**, **Rijksmuseum**, **RMO**, **Het Nieuwe Instituut**, **Heidelberg**, **Internet Archive**, **UK TNA / Gazette**, and **NARA / Library of Congress / HathiTrust**.
- **High-yield breakthrough tactics:**
  - **FAN-club & same-block/witness archaeology:** Tabulating godparents, wedding witnesses, neighbors, church *Lidmatenboeken*, and *attestaties* to break maternal brick walls.
  - **G6–G9 sibling expansion loops:** Cracking stalled direct ancestors by tracing younger siblings' marriages, deaths, and later civil/social-security filings where parents' full names and birthplaces appear.
  - **Pre-1811 record hierarchy:** Church DTB baptisms/banns/burials, **1811–1812 *Naamsaannemingen*** (essential in patronymic Frisian/northern/eastern lines), ***Impost op het Trouwen & Begraven*** (Holland *Gaarderregisters* revealing socio-economic brackets), ***Memories van Successie* (1818–1927)** (revealing married daughters' surnames, emigrants, and complete heir trees), ***Weeskamers* & Frisian *Autorisatieboeken* / *Stemkohieren***, and **1832 Cadastre (*OAT* + *Minuutplan*) & *Waterschappen***.
  - **Reverse street-address & business/occupation press searches:** Bridging post-1939 privacy cutoffs and OCR-garbled surnames via *Adresboeken*, *Telefoonboeken*, *Handelsregister*, and employer/shop/anniversary notices.
  - **Maritime, military, migration & colonial forensics:** Ship-manifest margin stamps, *Marhisdata*, *Lloyd's Register*, VOC/HAL/SMN, pre-1925 passport & draft/*Militieregisters*, CompGen WWI *Verlustlisten*, and WWII Oorlogsbronnen / Joods Monument / Arolsen records.
  - **Cemetery burial-lot cards & Hebrew epigraphy:** *Stenen Archief* patronymic chains and German-Jewish community press.
  - **Museum & auction provenance / biographical dictionaries:** RKD, Rijksmuseum, RMO, and historical art/architecture periodicals.
  - **Offline paleography & handwriting waves:** Every 2–3 waves, crop already-downloaded `2,000–8,000 px` scans locally (zero 429 risk) to read marginalia, signatures, literacy, and clerk errors missed by indexes.
  - **Surname phonetic & orthographic reverse-engineering:** Systematic variant expansion across pre-1811 Dutch, German, French, and Latin spellings.
  - **Multi-model parallel wave orchestration with independent cross-verification:** Deterministic Python harvesters run **first**; then Codex (`gpt-6.3-astra`, high — API/pagination controls, schema/ID/rights verification, deterministic diffs) and Claude (`claude-opus-5-6`, high — multilingual paleography, marginalia, historical synthesis, NL/EN prose) run with blind cross-checks on contentious joins, atomic `.partial.json` checkpoints, dynamic concurrency/quota hygiene, and periodic forensic audits every 4–5 waves. Never bypass WAF/CAPTCHA/Anubis gates.

### Phase 3 · Zero-Aggregator Preservation & 4-Gate Visual QA
Aggregators (`openarchieven.nl`, `geneanet.org`) are discovery indexes, never final citations.
- **Zero-Aggregator Invariant across all three surfaces** (`source.url`, `artifact.sourceUrl`, and `source.repository`/`reference`): Resolve every record to its **original holding institution** via cache-first A2A metadata and institutional permalink resolvers, preserving discovery keys only as `OA-index: <code>:<id>` and using `url = null` rather than fabricating a fake homepage.
- **Dual-link local archiving:** Archive self-contained local copies (`public/sources/` scan-embedded museum HTML sheets + `raw-archive/`) so every citation offers both **"Open holding institution"** and **"Local archived copy"**.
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
- **3D MapLibre GL JS v6 Globe (`Kaart`):** Native globe projection with warm parchment atmosphere fog, `3D | 2D` Mercator toggle, expandable bilingual location stories, linked stories per place, and shared-place branch-leak prevention.
- **Thematic Family Stories reading room (`Verhalen` / `Stories`) & Timeline (`Tijdlijn`):** Featured spotlight, six thematic shelves, `RichStoryText` zero-raw-markdown editorial rendering, and right-aligned multi-select branch/era filters.
- **Rijksmuseum Plate Gallery (`Archiefstukken`) & full-width Registers:** Curated plates and promoted scans with `%-coord` golden callouts, side-by-side compare mode, explicit bilingual **Family Relevance** (`relevanceNl` / `relevanceEn`), slim-column registers (*Visuele archiefstukken* & *Volledig bronnenregister*) with floating Portal scan-hover previews, and browser Back/Forward (`pushState`/`popstate`) navigation.
- **4-tier Portrait Provenance & 60fps Documentary Films:** Strict separation of `source` vs. `basis` (`verified` vs. `inferred`, quarantining uncaptioned prints in *Archiefstukken* with `person.portrait = null`), clean circular portraits (`rounded-full`), and deterministic 60fps per-person/per-branch documentary films with 5-role ElevenLabs `eleven_v4` (`-16 LUFS`) voice-as-master-clock narration, `14 dB` Web Audio ducking, and silent caption-timed fallback.
- **Grounded AI Family Archivist (`Archivaris` / `Archivist`):**
  - Defaults to **Claude Sonnet 5.6** (`claude-sonnet-5-6`) when Anthropic is configured, with **1-click switching** to **Claude Opus 5.6** (`claude-opus-5-6`), **Gemini 3.1 Pro**, and **Gemini Flash** (voice default), plus selectable `low` / `medium` / `high` reasoning effort and 3-breakpoint **Anthropic Prompt Caching**.
  - **Hybrid Retrieval (RRF, `k = 60`):** 256-dim int8 Matryoshka semantic vectors (`gemini-embedding-001`) + in-memory BM25 + Cloudflare D1 FTS5 full-text search — every path strictly pre-filtered to the signed-in viewer's `allowedTrees`.
  - Interleaved SSE streaming with collapsible inline tool calls, GFM pipe tables, React Portal `[1]` citation hover previews, persistent per-user D1 conversation history, and **full-duplex Gemini Live WebSocket Voice** (`16 kHz` PCM16 in / `24 kHz` PCM16 out, instant barge-in, strict CSWSH `Origin` validation, in-Worker scoped tool bridge).

### Phase 6 · 5-Tier Storage, OneDrive/SharePoint Vault & Fail-Closed Cloudflare Delivery
- **5-tier storage boundary:** Git research dossiers → normalized master `src/data/familyArchive.json` → Worker-internal `public/data/archive.json` + fail-closed `asset-scopes.json` → Cloudflare D1 & KV runtime → private OneDrive/SharePoint preservation vault (enforcing decoded SharePoint paths `≤ 360` characters including tenant/library + SHA-256 sync verification).
- **Fail-closed edge security:** Cloudflare Workers (`run_worker_first: true`) serves a neutral `/login` (Google OAuth + PKCE or Resend 6-digit email OTP), enforces `allowed_trees DEFAULT '[]'` in D1, fails closed on KV revocation-overlay read failures, blocks external `/data/*` with `403`, filters every person/event/story/place/film through [`worker/treeFilter.ts`](worker/treeFilter.ts), and checks every private media path against `asset-scopes.json`.

---

## Handbooks & Deep Guides

| Document | Purpose |
|---|---|
| [`skills/family-genealogy/SKILL.md`](skills/family-genealogy/SKILL.md) | Master 7-phase AI skill entrypoint and 5 non-negotiable gates |
| [`skills/family-genealogy/references/research-strategies.md`](skills/family-genealogy/references/research-strategies.md) | Zero-429 API taxonomy, 10 deep archival & paleography methods, multi-model orchestration, 19-strategy ROI table |
| [`skills/family-genealogy/references/source-archival-pipeline.md`](skills/family-genealogy/references/source-archival-pipeline.md) | Zero-Aggregator Invariant, 36 Dutch archive resolvers, dual-link local archiving, 4-gate media QA |
| [`skills/family-genealogy/references/data-architecture-and-storage.md`](skills/family-genealogy/references/data-architecture-and-storage.md) | 5-tier storage, OneDrive ≤ 360-char vault sync, compile-time normalization, qualitative *Zekerheid*, living-person privacy |
| [`skills/family-genealogy/references/design-and-ux-system.md`](skills/family-genealogy/references/design-and-ux-system.md) | Museum design tokens, 4 tree views, plate gallery/lightbox, MapLibre cartography, bilingual React, neutral auth & Archivist |
| [`skills/family-genealogy/references/photo-provenance-and-motion-films.md`](skills/family-genealogy/references/photo-provenance-and-motion-films.md) | 4-tier Portrait Provenance gate, 4×6 contact-sheet QA, 60fps motion-design film stages & ElevenLabs `eleven_v4` audio sync |
| [`docs/ARCHITECTURE_AND_VISUAL_GUIDE.md`](docs/ARCHITECTURE_AND_VISUAL_GUIDE.md) | Deep visual & technical blueprint of every UI, retrieval, voice, film, and security choice |
| [`docs/RESEARCH_MARATHON_PLAYBOOK.md`](docs/RESEARCH_MARATHON_PLAYBOOK.md) | Practical operator playbook for running multi-wave archival research sprints end to end |

---

## Repository Map

```text
family-genealogy-archive-kit/
|-- skills/family-genealogy/
|   |-- SKILL.md                 Seven-phase AI methodology entrypoint
|   `-- references/              Five complete specialist handbooks
|-- docs/
|   |-- ARCHITECTURE_AND_VISUAL_GUIDE.md
|   `-- RESEARCH_MARATHON_PLAYBOOK.md
|-- src/                         React 19 + Tailwind 4 + D3 + MapLibre GL v6 UI & synthetic master data
|-- worker/                      Cloudflare Worker auth, fail-closed treeFilter, Hybrid Archivist & Live Voice
|   `-- migrations/              D1 FTS5 chunk index & per-user Archivist chat history schemas
|-- migrations/                  D1 membership (`allowed_trees DEFAULT '[]'`), audit logs & source catalog
|-- scripts/
|   |-- probabilistic_validator.py   Bayesian confidence + 3-color DFS DAG + P0/P1/P2 bio-chronology checks
|   |-- emit_worker_data.py          Emits Worker archive bundle + fail-closed `asset-scopes.json`
|   `-- build_chat_search_index.py   Optional 256d int8 Matryoshka semantic vector index builder
|-- public/                      Synthetic demo SVG archival plates, Archivist monogram & Worker data
|-- .env.example                 Required & optional Worker secret variable names
`-- wrangler.jsonc.example       Cloudflare Workers, ASSETS (`run_worker_first: true`), D1 & KV bindings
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
| Runs completely locally on the bundled synthetic demo with zero API keys; switches languages, tree views, stories, plates, map, and caption-timed film scenes. | Cloudflare Worker enforces `/login`, D1 membership, fail-closed `allowedTrees` filtering, private media `asset-scopes.json`, D1 FTS5 + 256d semantic vectors, persistent chat history, and Gemini Live Voice. |

> **Security note:** Never deploy Vite's `dist/` or `public/` as an unprotected static site with real family data. In production builds (`npm run build`), the app refuses to fall back to bundled data and requires the authenticated `/api/archive` Worker endpoint.

Verify TypeScript and the production bundle from the repository root:

```sh
npx tsc --noEmit && npm run build
```

Confirm `dist/assets/maplibre-gl-worker*.mjs` is emitted.

---

## Installing & Running the AI Skill on Your Own Family

Copy the entire `skills/family-genealogy/` folder (keeping all five files under `references/` intact):

```sh
mkdir -p "$HOME/.agents/skills"
cp -R skills/family-genealogy "$HOME/.agents/skills/"
```

For workspace-scoped skill discovery (Claude Code `.claude/skills/family-genealogy/` or shared `.agents/skills/family-genealogy/`), place the folder in your private family repository and reopen your agent session so it loads under the skill name `family-genealogy`.

Start with a safe dry run on the synthetic demo before pointing it at private family files:

> Read `skills/family-genealogy/SKILL.md` and `references/research-strategies.md`. Using only the synthetic demo archive, build a Phase 0 clue table for `demo-root` separating proven facts, open questions, and vault-only material. Cite exact source IDs and do not query external archives.

---

## Customizing for Your Own Family

Work in a **private fork** (Python 3.10+ for the scripts):

1. **Define your tree scopes first:** Align `LineageBranch` in [`src/types/genealogy.ts`](src/types/genealogy.ts), `TreeScope` / `TREE_SCOPE_META` in [`worker/treeFilter.ts`](worker/treeFilter.ts), and `ALL_SCOPES` / `BRANCH_TO_SCOPE` in [`scripts/emit_worker_data.py`](scripts/emit_worker_data.py).
2. **Compile your sanitized master archive:** Replace `src/data/familyArchive.json` following the schema normalization and living-person privacy gates in [`skills/family-genealogy/references/data-architecture-and-storage.md`](skills/family-genealogy/references/data-architecture-and-storage.md).
3. **Validate and package for the Worker:**

```sh
python3 scripts/probabilistic_validator.py --archive src/data/familyArchive.json
python3 scripts/emit_worker_data.py
python3 scripts/probabilistic_validator.py --archive public/data/archive.json
```

`emit_worker_data.py` fails closed: any unrecognized branch, unlinked asset, or unclassified non-demo file emits an empty scope array `[]` (denied with `403` by `worker/index.ts`). Pass `--emit-d1-sql data/seed-sources.sql` (gitignored under `data/`) to generate an optional D1 `source_documents` seed.

### Optional 256-Dimensional Semantic Search Index

Count indexable entities locally without calling any external API:

```sh
python3 scripts/build_chat_search_index.py --dry-run
```

Only after confirming the indexable text is approved for external embedding, supply `GEMINI_API_KEY` and generate the matched `public/data/chat-vectors.bin` + `public/data/chat-vectors-meta.json` pair (gitignored and blocked externally by `/data/* → 403`):

```sh
GEMINI_API_KEY=... python3 scripts/build_chat_search_index.py
```

---

## Private Deployment (Cloudflare Workers + D1 + KV + OneDrive Vault)

### 1. Create Cloudflare D1 & KV and configure `wrangler.jsonc`

```sh
cp wrangler.jsonc.example wrangler.jsonc
npx wrangler d1 create family-archive
npx wrangler kv namespace create AUTH_KV
```

Update `REPLACE_WITH_YOUR_D1_ID`, `REPLACE_WITH_YOUR_KV_ID`, your custom hostname (replacing `stamboom.example.com`), `ARCHIVE_TITLE`, and verified Resend `MAIL_FROM` / `MAIL_REPLY_TO` in `wrangler.jsonc`. Keep **`run_worker_first: true`** on `ASSETS`.

### 2. Initialize D1 Schemas

Review [`migrations/0001_init.sql`](migrations/0001_init.sql): `allowed_trees` defaults to `'[]'` (least privilege — zero branch access until explicitly granted). On a fresh database, apply all three schemas explicitly:

```sh
npx wrangler d1 execute family-archive --remote --file=migrations/0001_init.sql
npx wrangler d1 execute family-archive --remote --file=worker/migrations/0003_archivist_fts_schema.sql
npx wrangler d1 execute family-archive --remote --file=worker/migrations/0004_archivist_chat_history.sql
```

> Note: `0003_archivist_fts_schema.sql` drops and recreates `archive_chunks` / `archive_chunks_fts`; back up or plan a reindex before re-running on an existing database. After loading approved single-scope text chunks into `archive_chunks`, rebuild FTS5 with `INSERT INTO archive_chunks_fts(archive_chunks_fts) VALUES('rebuild')`.

### 3. Seed Your First Administrator

Replace `archief@example.com` and the scopes below with your own email and family branch IDs:

```sh
npx wrangler d1 execute family-archive --remote --command="$(cat <<'SQL'
INSERT INTO users
  (email, name, greeting, relation, role, allowed_trees, default_root_id, added_at, updated_at)
VALUES
  ('archief@example.com', 'Archivaris', 'Welkom', 'Beheerder', 'admin',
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
for path in /login / /api/archive /api/archivist/models /api/archivist/voice-live \
  /data/archive.json /data/asset-scopes.json /data/chat-vectors.bin \
  /portraits/probe /photos/probe /artifacts/probe /documents/probe /sources/probe /places/probe /audio/probe
do
  curl -sS --max-time 10 -o /dev/null -w "%{http_code} $path\n" "$base$path"
done
```

- [ ] Anonymous `/login` returns **`200`** with neutral zero-leak branding; `/` redirects **`302`** to `/login`.
- [ ] Anonymous `/api/*` and protected media prefixes return **`401`**.
- [ ] External `/data/*` returns **`403`** even when signed in.
- [ ] A restricted single-branch member sees only their authorized people, stories, shared-place excerpts, films, search hits, and assets (`403` on unauthorized or unclassified asset paths).
- [ ] Revoking a member invalidates access immediately and logging out wipes client-side `archivist_history_*` / `archivist_model_prefs_*` caches.

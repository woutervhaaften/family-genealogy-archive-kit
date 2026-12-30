# Data Architecture, Multi-Tier Storage, Confidence Validation & Privacy Guardrails

This reference documents the end-to-end data architecture proven in production for a multi-branch, bilingual (`NL`/`EN`) private family genealogy archive: why each storage tier exists, how deterministic compilation and schema normalization eliminate frontend crashes, how qualitative confidence (*Zekerheid*) and biological-chronological checks work, and how living-person privacy is enforced across the web app and private OneDrive/SharePoint vault.

---

## 1. Multi-Tier Storage Architecture

A museum-grade family archive separates **authoring**, **deterministic compilation**, **authenticated edge delivery**, and **long-term private preservation** into five distinct tiers:

```text
Tier 1: Canonical Research Dossiers (Git / Local Workspace)
├── research/*.json                     Structured wave findings & provenance manifests
├── raw-archive/                        Raw A2A JSON, uncropped scans, original downloads
└── public/{documents,portraits,...}/   Web-ready optimized archival media
                │
                ▼  scripts/build_archive_data.py (Deterministic Master Compiler)
                   Canonicalize IDs → merge waves → sanitize living PII → DAG check
                   → bilingual enrichment → confidence scoring → provenance & scan
                   promotion → schema normalization → compile-time assertions
                │
Tier 2: Compiled Master Dataset
├── src/data/familyArchive.json         Normalized, null-stripped master JSON
└── src/data/familyArchive.ts           Typed TypeScript import wrapper
                │
                ▼  scripts/emit_worker_data.py (Edge Packaging & Scope Compiler)
                │
Tier 3: Cloudflare Worker Static & Edge Data (Authenticated Only)
├── public/data/archive.json            Server-side master dataset (+ curated films/audio;
│                                       NEVER directly accessible at /data/* -> 403!)
├── public/data/asset-scopes.json       Fail-closed per-path branch authorization map
└── migrations/0002_seed_sources.sql    Idempotent D1 catalog seed
                │
Tier 4: Cloudflare D1 + KV (Runtime Auth, Audit & Source Catalog)
├── D1: users, audit_logs, source_documents
└── KV (AUTH_KV): signed sessions, OTP codes, rate limits, D1-outage fallback overlay
                │
                ▼  scripts/export_to_onedrive.py (Private Vault Sync)
                │
Tier 5: Private OneDrive / SharePoint Vault
└── Branch-organized archival evidence + OCR .md sidecars + vault-only private media
    (oral-history audio/transcripts, speeches, WhatsApp exports, GEDCOM/CSV/JSON exports)
```

### Why Each Tier Exists

| Tier | Purpose | What Lives Here | What Must NEVER Live Here |
|---|---|---|---|
| **1. Git / Local Dossiers** | Auditable, diffable research history across iterative waves | Structured JSON dossiers, manifests, scripts, non-PII templates | Unredacted WhatsApp logs, raw living-person interviews, secrets |
| **2. Compiled `familyArchive.json`** | Single deterministic source of truth for validation & build reproducibility | Fully merged, normalized, bilingual, validated genealogical graph | Raw unmerged wave fragments, aggregator URLs, living `notes` |
| **3. Worker `archive.json` + `asset-scopes.json`** | Fast in-isolate serving with strict per-user branch filtering (`filterArchiveForTrees()`) | Full server-side archive, curated film scripts, audio manifest, per-asset branch ACLs | Public unauthenticated access (`/data/*` always returns `403`) |
| **4. Cloudflare D1 + KV** | Low-latency multi-user auth, per-branch permissions, audit trail, source catalog | `users`, `audit_logs`, `source_documents`, ephemeral OTP/session/rate-limit keys | Bulk binary media or raw family transcripts |
| **5. Private OneDrive / SharePoint Vault** | Durable, human-browsable, family-owned archival preservation | All verified scans, HTML source sheets, `.md` OCR sidecars, GEDCOM/CSV exports, **plus** vault-only private audio/speeches/WhatsApp | Broken >360-char SharePoint paths, unverified partial copies |

### 1.1 2-Repo + D1 + R2 Production Architecture & Edge Performance Guardrails
For multi-family or long-lived deployments, separate the codebase cleanly into **two repositories plus the OneDrive raw vault**:
1. **100% anonymized generic app repo** (frontend SPA, Cloudflare Worker, D1 migrations, build/sync scripts — zero family names, zero private media, reusable across families).
2. **Lightweight private family-data repo** (canonical research JSON dossiers, compiled `familyArchive.json`, and branch configuration).
3. **Private OneDrive / SharePoint raw vault** (high-res original scans, raw oral-history audio/transcripts, `.md` OCR sidecars, speeches, and vault-only exports).

Core runtime & edge architecture patterns:
- **Declarative `archive_config` in D1:** Store family titles, branch palettes, `rootPresets`, and archive metadata in a D1 `archive_config` table rather than hardcoding them in frontend source. Update config rows and bump `archive_version` atomically via `db.batch(...)`.
- **Zero-Downtime Upsert-Then-Prune D1 REST Seeding & Anti-Destructive Guardrail (`seed_archive_to_d1.py`):** Seed normalized archive tables (`archive_config`, `archive_meta`, `archive_people`, `archive_stories`, `archive_artifacts`, `archive_places`, `archive_events`, `archive_chronicle`, `archive_sources`, `archive_asset_scopes`) via direct D1 REST API using **upsert-then-prune** ordering (never `DELETE` everything before inserting, which causes live read outages). **Anti-destructive guardrail:** abort before emitting SQL whenever mandatory config or core collections are empty, and skip `DELETE FROM <table>` on 0-row tables unless `--allow-empty-tables` is explicitly passed. Always default to fresh fail-closed scope recomputation (`use_existing_scopes=False`) and verify exact row-count readback across all tables.
- **Cloudflare R2 Private Media Serving (`worker/mediaR2.ts`, EU `WEUR`):** Store all authenticated binary media (`/portraits/*`, `/artifacts/*`, `/sources/*`, `/photos/*`, `/places/*`, `/documents/*`, `/audio/*`) plus large member contribution uploads (up to **15 MB** via multipart `FormData`, avoiding D1 base64 bloat) in a private R2 bucket (`MEDIA_BUCKET`). Serve R2-first strictly **after** `authenticateRequest` and fail-closed D1 `isAssetPathAllowed`, enforcing **RFC 9110 single-byte-range parsing** (`HEAD`/`GET`, `Range`/`206`, returning **`416 Range Not Satisfiable`** on invalid ranges), **`Cache-Control: private, no-cache`** (preserving `ETag`/`304` bandwidth savings while guaranteeing instant branch-revocation revalidation), `Vary: Cookie`, transparent `env.ASSETS` fallback for unsynced objects, and **explicitly logged R2 rollback errors** whenever a paired D1 contribution write fails. Sync with SHA-256 diff manifests (`sync_media_to_r2.py`, paced at `3.5 req/s` for Cloudflare's REST limit or AWS SigV4 S3 API) and verify `0` missing / `0` size mismatches.
- **Optional Third-Party Analytics Privacy Denylist:** If lightweight product analytics (e.g., PostHog) are enabled, strictly enforce `disable_session_recording: true` and a URL/referrer `property_denylist` so private `/persoon/<id>` routes, search queries, and family identifiers never leave the authenticated boundary.
- **128 MB Cloudflare Worker Isolate Peak Heap Protection (`P2-1`):**
  - Never cache unbounded response bodies or large archives in module globals. Bound in-isolate caches strictly (bounded ETag map + `≤ 4 MiB` byte-capped body cache) so concurrent requests never OOM a 128 MB Worker isolate.
  - Provide a dedicated **`getScopedArchiveDatasetFromDb()`** path for AI chat/voice callers that returns the scoped object graph directly without running `JSON.stringify` + `TextEncoder` (**`-45%` peak heap**!).
  - Emit an **`X-Archive-Scope` SHA-256 fingerprint header** alongside `X-Archive-Version` so client language switches detect live permission changes and never merge stale scopes; tie cached ACL payloads to an explicit **`ACL_PAYLOAD_REV`** cache-key constant; return `Cache-Control: no-store` on failure-safe config fallbacks; and attach a per-request **`WeakMap` BM25 cache** (**`13.8×` faster** retrieval!).
  - On the client, protect `refreshArchive()` with `401` handling, a monotonic **`refreshSeqRef`** guard against out-of-order responses, full state clear on logout, BFCache **`pageshow`** reload, and a **1 s bounded `clearSwCaches()`** on sign-out.
- **Exact Allowlist `PUBLIC_PWA_ASSET_MIMES` Non-HTML SPA-Fallback Guard:** When `not_found_handling: "single-page-application"` is enabled, **never** use prefix matching like `pathname.startsWith('/icons/')` — an unauthenticated `GET /icons/nonexistent.png` would fall back to `200 OK index.html` and get cached publicly! Replace prefix matching with an exact allowlist map (`PUBLIC_PWA_ASSET_MIMES`) + strict non-HTML MIME verification (`404`/`302` + `Cache-Control: no-store` on misses; `no-cache, must-revalidate` + `nosniff` on `/sw.js`), and apply the same non-HTML MIME guard on `/assets/*`.
- **Two-Phase `boot-v1` → `core-v3` Hydration & Fail-Closed IndexedDB SWR (`~94%` Smaller Cold Payload, `19 ms` Cold / `15 ms` Warm IDB Paint):** Large compiled archives (`20+ MiB` raw / `3.7+ MiB` gzip) become the dominant boot bottleneck (~20× larger than initial JS+CSS). Eliminate boot stalls while keeping strict per-branch security:
  1. **Phase 1 — Ultra-Lean `boot-v1` (`?mode=boot`):** Return only the active initial tree viewport, `rootPresets`, and minimal metadata (`~94%` smaller cold payload, `~19 ms` cold render). When assembling JSON in SQLite/D1 via `json_object(...)`, keep every `json_object(...)` call to **`<= 60` arguments** (28 projected fields + 2 internal review-gate fields stripped before the wire, well under SQLite/D1's hard 100-argument function limit!).
  2. **Phase 2 — Background `core-v3` (`?mode=core&lang=nl|en` — `-56%` gzip, `< 0.3 ms` `304`):** Hydrate the rest of the graph in the background using delta-encoded inline events, `verificationFactorDict`, `@nl`/`@@nl` escaping, and seamless `mergeArchiveLanguage()` on language toggle, while deferring full `sources`, `stories[].body`, `artifacts[].parsedText`, and film scripts to independently authorized on-demand routes.
  3. **Fail-Closed IndexedDB SWR Cache (`15 ms` Warm Paint):** Cache the hydrated archive in IndexedDB keyed by `viewerId` + `X-Archive-Scope` (`scopeFingerprint`) + `X-Archive-Version`. Synchronize sign-out and permission changes across tabs via **`BroadcastChannel`**, revalidate on BFCache **`pageshow`**, and **return uniform `404` on out-of-scope sub-resources** (never returning `403` in a way that causes the client to wipe a valid session!).

- **Mandatory Dual-Index Rebuild on Every Release Wave (D1 FTS5 + Semantic Vectors):** Whenever a release wave adds or updates people, stories, *gezinskaarten*, photo captions, or `raw-archive/transcripts/` Markdown files, rebuild **BOTH** retrieval indexes before deploy:
  1. **D1 FTS5 full-text index** (100% of deduplicated transcripts + local HTML proof sheets with fail-closed branch scopes, `0` guessed scopes, `0` email/postcode leaks, `0` truncation).
  2. **Semantic vector embeddings** (`scripts/build_chat_search_index.py` → matched `public/data/chat-vectors.bin` + `public/data/chat-vectors-meta.json`, copied into `dist/data/` and blocked externally at `/data/* → 403`) so hybrid RRF search immediately reflects every new wave record.

### 1.2 Cloudflare D1 Schema & Edge Authorization (`migrations/0001_init.sql`)
- **`users`**: `email` (`PRIMARY KEY COLLATE NOCASE`), `name`, `greeting`, `relation`, `role` (`CHECK (role IN ('admin', 'member'))`), `allowed_trees` (JSON array of branch slugs — **hardening rule: default new rows to `'[]'`, never all trees**), `default_root_id`, `avatar_url`, `added_at`, `updated_at`, `last_login_at`.
- **`audit_logs`**: `id` (`AUTOINCREMENT`), `at`, `email`, `name`, `method`, `detail`, `ip_country`, indexed on `at DESC`.
- **`source_documents`**: `source_id` (`PRIMARY KEY`), `title`, `tree_scope` (comma-separated branch slugs), `original_url`, `app_path`, `onedrive_rel_path`, `mime_type`, `byte_size`, `sha256`, `downloaded_at`, `status` (default `'linked'`). Seeded idempotently via `INSERT OR REPLACE` (also prune deleted `source_id`s when sources are retired).
- **Worker Runtime Enforcement (`run_worker_first: true`):**
  - `/data/*` always returns `403` (even for authenticated users); the Worker reads `archive.json` and `asset-scopes.json` internally via `env.ASSETS` and caches them per isolate.
  - Unauthenticated API/asset requests return `401`; unauthenticated page navigation returns `302` to `/login`.
  - `/api/archive` runs `filterArchiveForTrees()` and returns `Cache-Control: no-store` (**recommended hardening rule:** construct the filtered response with an explicit field allowlist rather than spreading `...archive`, and filter `footnotes`, `validationSummary.anomalies`, and nested events so nothing leaks across branches).
  - Protected asset prefixes (`documents`, `portraits`, `photos`, `artifacts`, `places`, `sources`, `audio`) require a non-empty entry in `asset-scopes.json` intersecting `member.allowedTrees`; missing or empty scope entries **fail closed (`403`)**, malformed URL paths return `400`, and responses carry `Cache-Control: private, no-cache`.
  - **PDF thumbnail inheritance & `["admin-only"]` privacy-review gate (`ACL_PAYLOAD_REV = 'r3'`):** Every PDF page-1 thumbnail under `/documents/thumbs/*` MUST inherit the **exact branch ACLs of its parent PDF** in `asset-scopes.json` / D1 `archive_asset_scopes`. Any living-person portrait, gallery item, or artifact marked `privacyReviewStatus: 'pending_owner_avg_review'` MUST be gated fail-closed **`["admin-only"]`** — `filterArchiveForTrees(..., isAdmin)` strips pending media from all non-admin payloads and `isAssetPathAllowed(..., role)` returns `403` on those files until explicit owner AVG/GDPR sign-off.
  - **Fail-closed scope emission rule:** In `emit_worker_data.py`, never assign `ALL_SCOPES` as a fallback for unknown branches or unlinked artifacts — require explicit classification and fail compilation on unclassified physical files.
  - **Auth & D1-outage resilience:** `SESSION_TTL_S = 30 days`, `OTP_TTL_S = 900s`, `OAUTH_STATE_TTL_S = 600s`, `RESEND_COOLDOWN_MS = 30s`, `MAX_OTP_ATTEMPTS = 5`, IP rate-limit window `900s`. Persist member revocations independently in KV (`d1fallback:members_overlay`) and fail closed if current authorization cannot be verified.

### 1.3 Private OneDrive / SharePoint Vault Sync (`export_to_onedrive.py`)
- **Clean branch folder topology:**
  ```text
  <vault>/
    README.md
    00-Overview-and-Exports/        # Master JSON, CSV, GEDCOM 5.5.1, Research-Reports/
    01-<family-a>/
      01..03-<branch-slug>/         # Original family dossiers + sidecar .md OCR transcripts
      04-Portraits-and-Scans/
      05-Downloaded-Sources/Archive-Scans/
      06-Private-Chat-Archive-Vault-Only/
    02-<family-b>/
      01-Documents-and-Speeches/    # Vault-only speeches, interviews, OCR .md sidecars
      02-Portraits-and-Scans/
      03-Downloaded-Sources/Archive-Scans/
      04-Private-Chat-Archive-Vault-Only/
  ```
- **SharePoint Decoded Path-Length Gate:** Calculate the full decoded SharePoint path including tenant + library prefix (`len(rel_path) + prefix_allowance`): target **`≤ 360` characters** (recommended safe budget `MAX_DECODED_LEN = 350` with a 40-char prefix allowance), and **never exceed `380` characters**. Raise an explicit error (or deterministically shorten long titles using a full-ID hash suffix, never only trailing characters) before writing.
- **Sidecar `.md` OCR Transcripts:** Place clean YAML-header `.md` transcripts right beside every scanned PDF, historical book, and audio recording in OneDrive so every artifact in the vault is full-text searchable.
- **Hash-Verified Sync (Never Size-Only Delete):** Compare **SHA-256** (not file size alone) before skipping overwrites or deleting moved source files. Never delete legacy folders without verifying exact hash-matched copy counts first.

---

## 2. Strict Schema Normalization & Compile-Time Assertions

Because `src/data/familyArchive.ts` casts compiled JSON via `rawArchive as unknown as FamilyArchiveDataset`, **TypeScript provides zero runtime protection** against missing arrays or `null` strings introduced by newly merged research waves. A single omitted `events`, `callouts`, `compareIds`, `yearLabel`, or `artifactIds` field will crash React at runtime (`Cannot read properties of undefined (reading 'length')` or `.map is not a function`).

### 2.1 Mandatory Compile-Time Normalization Pass (`build_archive_data.py`)
Run this normalization pass **after** all wave merges, enrichments, and scan promotions, and **before** final assertions and `strip_nulls()`:

| Entity | Mandatory Array Fields (coerce non-`list` → `[]`) | Mandatory String Fields & Fallback Order |
|---|---|---|
| **Person** | `spouseIds`, `childrenIds`, `sourceIds`, `artifactIds`, `events` (and optional `formerSpouseIds`, `gallery` guarded in UI or normalized to `[]`) | `firstName`, `lastName`, `displayName`, `branch`, `bio` → `""` if `None` else `str(v)` |
| **Event** | `personIds`, `sourceIds` | `type` → `"Other"` if blank/non-string; `title`, `description` → `*Nl` → `*En` → `""` |
| **Artifact** | `callouts`, `compareIds` (pruned to valid existing IDs, `!= self.id`, max 3), `linkedPersonIds` | `archiveSource` → `"Familiearchief"` if blank; `summary` → `summaryNl` → `summaryEn` → `""`; `parsedTextNl` → `summaryNl` → `summary` → `""`; `parsedTextEn` → `summaryEn` → `summary` → `""`; `date` → `str(year or "")` |
| **Story** | `linkedPersonIds` | `yearLabel` → `str(year or "")` if blank; `title`, `summary` → `*Nl` → `*En` → `""`; `body` → `bodyNl` → `bodyEn` → `summary` → `""`; `sourceCitation` → `""` |
| **Place** | `personIds`, `eventIds`, `artifactIds` | `name`, `region`, `country` → `*Nl` → `*En` → `""` |
| **PDF Dossier** | `linkedPersonIds` (pruned to valid `people_ids`) | `previewImageUrl` → `None` if file missing on disk |

### 2.2 Recursive `strip_nulls()`
After normalization, recursively strip `None` values from dicts and lists while preserving falsy primitives (`False`, `0`, `""`, `[]`):
```python
def strip_nulls(obj: Any) -> Any:
    if isinstance(obj, dict):
        return {k: strip_nulls(v) for k, v in obj.items() if v is not None}
    if isinstance(obj, list):
        return [strip_nulls(v) for v in obj if v is not None]
    return obj
```

### 2.3 Compile-Time Integrity Assertion Gate (Use Explicit Exceptions)
Raise `ValueError`/`RuntimeError` (never bare `assert`, which `python -O` strips) on **any** violation in the final emitted payload:
1. **Referential integrity:** Every non-null `fatherId`/`motherId` exists in `people`; every person has `len(sourceIds) >= 1` after pruning unknown IDs; every `artifact.linkedPersonIds` and `pdfDossier.linkedPersonIds` references valid people.
2. **Physical asset existence:** Every `artifact.imageUrl`, `person.portrait`, `place.heroImageUrl`, and `source.archivedCopyUrl` resolves to an existing file under `public/`.
3. **Source schema allowlist:** Every source has `type in {"primary_archive", "newspaper", "family_archive", "oral_testimony", "published_genealogy", "monograph"}` and a non-empty `repository`. Never tag interviews, WhatsApp recollections, or family hearsay as `primary_archive`.
4. **Zero-Aggregator gate:** `0` aggregator hostnames (`openarch`, `geneanet`) in `sources[].url`, `artifacts[].sourceUrl`, `footnotes[].url`, and `0` aggregator labels in `sources[].repository`.
5. **Artifact classification:** Every artifact has a non-empty `category` in `VALID_CATEGORIES`.
6. **Authoritative regression checks:** Pin critical verified lineage corrections (parent links, maiden names, divorce moves from `spouseIds` to `formerSpouseIds`, living status) so future wave merges can never silently regress solved facts.
7. **100% Direct-Ancestor Biography Richness & Meta-Jargon Scrubbing Gate:** Audit all deceased direct ancestors (G2–G8) to ensure every biography meets the richness threshold (`≥ 300 chars` in both `bioNl` and `bioEn`, grounded strictly in verified sources) and scrub all internal research/process meta-jargon (`OCR`, `transcriptie`, `database`, wave/pipeline notes) across the entire compiled archive so readers experience museum-grade prose everywhere.
8. **Human-Readable Event Description Dates & Localized Lightbox Metadata:** Keep ISO `YYYY-MM-DD` strictly inside machine-sorted `date` fields, and **never** expose raw ISO `YYYY-MM-DD` strings inside narrative event descriptions (`descriptionNl`/`descriptionEn`) or artifact lightbox/inspector headers — format localized Dutch/English dates instead.

---

## 3. Validator v3 Permanent Gates — Non-Circular, Edge-Aware Validation (*Zekerheid*)

**Living-era access before ingestion:** Check Dutch civil registers against **100y birth / 75y marriage / 50y death**, then verify the actual annual release and inventory. Test online index gaps monthly by sampling common surnames in open volumes by municipality, act type and month against adjacent years. Log aggregate counts, not identities; silence is not negative evidence. For an own birth act under **art. 1:23b BW**, request a certified *afschrift* from the issuing municipality for parentage, not a limited *uittreksel* without descent. For deceased residents, route CBG requests by death date: *persoonskaart* from 1939 until **1 October 1994**, *persoonslijst* thereafter (including the transition date). Respect access delays; store private documents outside the public kit. See [access procedure and sources](research-strategies.md) §2.3.

Raw percentages like `93.4%` imply false statistical precision to family readers, and naive heuristic validators suffer from circular score floors, stacked derivative books, and conflating a person's existence with the proof of their parent link. Compute a transparent, **non-circular, edge-aware** log-odds score (`scripts/probabilistic_validator.py`), then present **four clean qualitative bands** in the UI with an expandable breakdown of independent evidence clusters, edge certainty, and chronological checks.

### 3.1 Non-Circular Evidence Scoring, `oral_testimony` Separation & Derivative Deduplication
- **Rule 1 — Zero Circular Validation:** **NEVER** use a prior `confidence == "confirmed"` label as a score floor! Scores and qualitative certainty categories must compute strictly from independent verified evidence and chronological checks, never from legacy tags that simply echo earlier optimism.
- **Rule 2 — Separate `oral_testimony` from `primary_archive`:** Interviews, recorded recollections, and family chat memories are valuable leads but **never** primary civil vital acts. Classify them strictly as `oral_testimony` with a distinct lower weight and an explicit cap below `primary_proven` unless corroborated by independent civil, church, or archival records.
- **Rule 3 — Deduplicate Correlated Derivative Source Chains (`evidenceCluster`):** A historical book → later published genealogy → wave reading summary → biography all derive from the **same** underlying claim; counting them as 4 independent repositories inflates secondary lore into fake *Zeer hoog* certainty. Group known derivative chains (and multiple extractions of the same underlying archive inventory or URL) into **one `evidenceCluster`** before applying diminishing returns!
- **Strip all context illustrations before scoring:** Check `evidenceRole: context_illustration` and inspect **both** `repository` and `repo` (even when both exist), title, reference, URL and object metadata. Museum prints, paintings, ship models, maps, topographical plates, street or church views and archival image-bank scenery are context, not proof. Check RCE, KITLV and museum catalogues even when a generic title hides the medium. Keep display assets; remove these IDs from proof links, counts, weights, clusters and corroboration. Review actual vital scans or identified portraits for the specific claims they support.
- **Secondary-portal classifier:** Normalize case, punctuation, host, subdomains and metadata across the same fields. Demote Wikipedia, Wikidata, Geneanet, CompGen/DES (including casualty-list transcriptions), Oorlogsbronnen, Joods Monument profile pages, published pedigrees such as *Nederland's Patriciaat*, wave dossiers, JSON summaries and research notes even when labelled `primary_archive`. Treat index-only aggregators as finding aids. A separately inspected original scan needs its own citation and provenance; a file suffix, source ID, portal link or copied act title never grants primary status. Quarantine ambiguous records; add fixtures for each portal and each direct-scan exception.
- **Base prior:** `L_0 = 0.20` (~55% neutral-positive prior).
- **Source-tier log-odds weights (`_source_weight`):**

| Source Type | Verifiable / Linked Weight | Unlinked / Standard Weight | Hard Certainty Cap |
|---|---:|---:|---|
| `primary_archive` (BS / DTB / state archive) | `3.10` | `2.40` | None (up to `99`) |
| `family_archive` (dated family doc / contemporary passport / memoir) | `2.60` | `2.10` | None when dated primary artifact |
| `newspaper` (Delpher / KB / regional press) | `2.50` | `1.90` | None when corroborated |
| `published_genealogy` (e.g., *Nederland's Patriciaat*) | `1.75` | `1.25` | Secondary-only cap `<= 84` (*Gemiddeld*) |
| `monograph` | `1.70` | `1.20` | Secondary-only cap `<= 84` (*Gemiddeld*) |
| `oral_testimony` (family interview / oral history / chat memory) | `1.35` | `1.00` | Capped below `primary_proven` (`<= 84`) unless independently corroborated by civil/archival acts |
| Other | `0.80` | `0.80` | Secondary-only cap `<= 84` |

- **Per-cluster diminishing returns:** Group sources by independent `evidenceCluster` (collapsing derivative books/summaries and shared repository/inventory citations first, after final institutional URL rewriting). Within one derivative cluster: `C_d = max(w_d)`; no copy bonus. Across independent clusters (sorted descending): `L_sources = C_1 + 0.65 * C_2 + 0.35 * sum(C_3..N)`.
- **Honest caps & floors (strictly evidence-driven, zero `confirmed` floor):**
  - Secondary-only or `oral_testimony`-only non-living person (`primary == 0`, `newspaper == 0`, `dated_family_doc == 0`): cap `L_sources <= 1.55` and final score `<= 84` (cannot reach *Hoog* or *Zeer hoog* without primary or contemporary corroboration!).
  - Explicit annotation caps: `probable` (`<= 1.75`, final `<= 85`), `unverified_bridge` (`<= 0.85`), `context_unlinked` (`<= 0.40`).
  - Logistic transform `P = 1 / (1 + exp(-L))`, clamped strictly to **`35..99`** (never `100%` — genuine historical humility).

### 3.2 Separating Person Identity Certainty vs. Parent-Link (Edge) Certainty
A person can be 100% historically proven as an individual while their **parent-child edge** rests only on a probable inference or oral testimony. Never hide an unproven kinship bridge behind a person's high identity score:
- Emit **`identityConfidence`** (certainty that the person existed with the cited vital facts) **separately** from **`fatherLinkConfidence`** and **`motherLinkConfidence`** (certainty that the specific parent-child edge is proven by a connecting primary record naming both generations), plus **`certaintyNotesNl`** and **`certaintyNotesEn`** explaining gaps. A missing edge assessment stays unknown, not inherited from identity.
- An archive-wide generation headline (e.g., *"Up to 15 generations reconstructed, evidence-rated per link"*) must never claim *"16 Verified Generations"* if outer pre-1750 edges are secondary or `probable`.

### 3.3 Qualitative *Zekerheid* / *Confidence* Bands

| Internal Score | `verificationTier` | Dutch Label (*Zekerheid*) | English Label (*Confidence*) | Meaning |
|---:|---|---|---|---|
| `95–99` | `primary_proven` | **Zeer hoog** | **Very high** | Direct independent primary archival records with zero chronological conflicts |
| `85–94` | `corroborated` | **Hoog** | **High** | Corroborated across multiple independent clusters or contemporary press/dated family archives |
| `68–84` | `secondary_probable` | **Gemiddeld** | **Medium** | Published genealogy, `oral_testimony`, or secondary citation; primary scan not yet directly verified |
| `35–67` | `needs_review` | **Laag** | **Low** | Limited source coverage or unresolved date/kinship anomaly |

### 3.4 DAG Acyclicity & Global and Nested Event Checks
- **DAG Acyclicity (`dfs_cycle`):** Run 3-color DFS (`WHITE = 0`, `GRAY = 1`, `BLACK = 2`) over `fatherId` and `motherId` **after** all wave merges. A `BLACK` revisited node is legitimate pedigree collapse; a `GRAY` revisited node is an illegal cycle. Break/reject cycles and require `cycles_found == 0` before release.
- **Chronology:** Inspect **both global `events[]` and nested `person.events[]`**, including inline-only records and conflicting duplicates. Resolve the subject before comparing dates.
  - Use open bounds for `aft.` / `bef.`, uncertainty intervals for `ca.` and a baptism event for `bap.` (not exact birth). Preserve qualifiers even if a numeric year is present. Flag impossible ordering only for disjoint intervals; review ambiguity.
  - **Exact-date contradiction gate:** Compare each subject's birth and death fields against corresponding events and each other across both stores. Compare `YYYY-MM-DD` / `YYYY-MM` at common precision: different months conflict; different days conflict only if both days are known. Reject impossible calendar dates and death before birth, including same-year reversals.
  - **Subject gate:** Reject foreign-person `Death` leaks and parent-attached child `Birth` events even in plausible years. Compare subject IDs and named roles against `personIds` and the nested owner. Keep vital types only on the actual subject; retype a relative's contextual entry as `Other` or remove the wrong link.
  - Parse historical date qualifiers accurately — `aft.`/`na`, `bef.`/`vóór`, `bap.`/`ged.`, `ca.`, and multi-year register ranges (e.g., `1874–1893`) — so valid ranged records are never flagged falsely while true date errors are caught.
  - Record `entityScope: posthumous_legacy|company_entity|memorial|estate` only for justified non-personal events. Never exempt a personal vital event, marriage or wrong subject via a scope tag.
  - Catch **parent-vs-couple marriage role flips** (a parent's name on a child's marriage act misattached as the parent's own post-death marriage) and **pre-birth primary-source pollution** (a primary vital act dated before a person's birth year attached to a younger namesake!).
- **Biological & Chronological Sanity Rules:**

| Severity | Check | Rule / Threshold | Log-Odds Penalty |
|---|---|---|---:|
| **P0** | Death before birth | `deathYear < birthYear` | `-3.0` |
| **P0** | Father age extreme | `age_father < 13` or `> 85` (exempt if `legalFatherLegitimation` is set) | `-2.0` |
| **P0** | Born after father's death | `birthYear > father.deathYear + 1` | `-2.5` |
| **P0** | Mother age extreme | `age_mother < 13` or `> 56` | `-2.2` |
| **P0** | Born after mother's death | `birthYear > mother.deathYear` | `-2.8` |
| **P0** | Living person too old | `isLiving == True` and `birthYear < current_year - 110` (rolling cutoff) | `-1.8` |
| **P0** | Invalid / duplicate place | Duplicate `place.id` or `lat ∉ [-90, 90]` / `lng ∉ [-180, 180]` | `0` (hard error) |
| **P0** | Post-death personal act / marriage (`post_death_marriage == 0`) | Personal events & marriages in BOTH global `events[]` and `person.events[]` must satisfy `eventYear <= deathYear`; apply scope exceptions only to non-personal context as above | `0` (hard error) |
| **P0** | Pre-birth primary-source pollution | Flag primary vital acts dated `< birthYear` attached to a younger namesake (unless explicitly tagged parental/ancestral context) | `0` (hard error) |
| **P1** | Child marriage leaked onto parent (`child_marriage_leak_on_parent == 0`) | Strip parent IDs from children's marriage event `personIds` during compilation (A2A marriage exports include parents as participants) | `0` (build strip + assert) |
| **P1** | Birth date stored as marriage (`birth_date_as_marriage == 0`) | `birthYear + 14 <= marriageYear` and `marriage.date != birthDate` | `0` (build strip + assert) |
| **P1** | Implausible lifespan | `deathYear - birthYear > 108` | `-2.2` |
| **P1** | Father age outlier | `13 <= age_father <= 14` or `79 <= age_father <= 85` | `-1.0` |
| **P1** | Mother age outlier | `age_mother == 13` or `53 <= age_mother <= 56` | `-1.0` |
| **P2** | Large spouse age gap | `abs(birthYear - spouse.birthYear) > 38` (logged once via `pid < spid`; advisory) | `0` |

Require `0` unreviewed P0/P1 anomalies before deployment.

#### Validator v6 (12/12 Non-Circular Epistemic Gates + 4 Post-Ingest & Depth Release Ratchets)
Beyond biological chronology and DAG acyclicity, every mature archive validator enforces these permanent non-circular gates (with a synthetic regression suite proving each gate fires on seeded defects and returns `0` false positives):
1. **Zero `confirmed` score floor** + `oral_testimony` separation + derivative `evidenceCluster` deduplication.
2. **Person vs. parent-link certainty split** (`identityConfidence` independent of `fatherLinkConfidence`/`motherLinkConfidence`).
3. **Context illustration & `unproven_namesake` exclusion** from proof scoring (while preserving genuine primary archives like 1832 cadastral OAT/Minuutplans and institutional archive letters).
4. **Secondary portal reclassification** (Wikipedia, Wikidata, Geneanet, CompGen/DES, Oorlogsbronnen, Joods Monument, Stenen Archief, secondary museum portals cannot be `primary_archive`).
5. **Newspaper classification** (Delpher, DDB `zeitpunkt.nrw`, regional `courant.nu` must be `newspaper`, except official gazettes like *Staatscourant* royal decrees or physical archival letters/civil acts mentioning a newspaper).
6. **URL-twin type consistency** (identical normalized institutional URLs across source rows cannot disagree on `source.type`).
7. **Global + nested event exact-date contradiction gate** (`YYYY-MM-DD` / `YYYY-MM` compared at shared precision; no synthetic `YYYY-01-01` for `ca.` estimates).
8. **Foreign-person `Death` leak & parent-attached child `Birth` leak detection** (subject-verified against `personIds` and titles).
9. **Burial-as-Death separation** (`Burial` dates must not silently overwrite unknown `Death` dates).
10. **Foreign marriage vs. later municipal registration split** (`Marriage` date vs. later Dutch transcription `Document`).
11. **Story-to-person birth-year mismatch & stale prose date detection** (catching cleared/outdated vital dates lingering in biographies or stories, while exempting ship/firm/will titles and archive-wide namesake birth years).
12. **Living-status & rolling `110y` privacy boundary check** (`isLiving` consistency with confirmed death dates and rolling age cutoff).
13. **Zero unarchived Mensenlinq obituaries (`mensenlinq_unarchived == 0`):** Every specific Mensenlinq family-notice URL must have a verified local `scanImageUrl` AND `archivedCopyUrl` on disk.
14. **Zero uncaptured Delpher article scans (`delpher_article_missing_scan == 0`):** Every KB/Delpher `:mpeg21:a` article citation must have a verified local binary scan (`scanImageUrl`) AND clean `:ocr` proof sheet (`archivedCopyUrl`).
15. **BFS Hop 0–5 Biography Completeness (`hop_0_5_empty_bios == 0`):** Zero people within 5 hops of the root person may have an empty biography (`< 20 chars`); archive-wide `empty_bios` and `missing_archived_copy` enforce strict non-regression ratchets so new waves can never reintroduce unarchived URLs or empty-bio stubs.
16. **Physical `archivedCopyUrl` & `scanImageUrl` Integrity:** Every populated `archivedCopyUrl` and `scanImageUrl` must resolve to an existing non-empty file under `public/`, with `0` UI-chrome stubs.

### 3.5 Adversarial Forensic RSI Validation Gate & Mandatory Convergence Ledger
Automated validators catch structural bugs, but subtle reasoning errors (e.g., over-confident pre-1750 bridges, homonym source pollution, or subtle date discrepancies between memorial and civil sources) require an **Adversarial Forensic RSI Loop** (full workflow in [research-strategies.md](research-strategies.md) §5.3):
- Draw stratified high-risk slices across 6 strata (pre-1750 bridges, homonym pairs sharing sources, `oral_testimony` chains, global event-vs-lifespan boundaries, `company_entity`/posthumous events, flagship story claims).
- Dispatch independent cross-vendor auditors (Opus 5.6 high + Astra 6.3 high) with CLI-enforced `--read-only` to **disprove** claims against authorized, redacted primary transcripts. Missing reviews, unresolved disagreements or exhausted samples mean blocked, not converged.
- Apply **Dual Fixes** (remediate every verified data defect AND add a permanent deterministic validator check).
- **True Convergence Stop-Rule:** Never stop after a fixed cycle count if the latest fresh sample still uncovers substantive new P0 or P1 defects. Fix them, codify the permanent validator gate, and run the next cycle on a fresh untouched stratum until a fresh stratified sample returns **`0` P0 and `0` substantive P1s**.

Track every cycle in a mandatory **ARSI Convergence Ledger** (`research/arsi-convergence-ledger.md`):

| Cycle | Sample | Models | New P0s | New P1s | Source Reclassifications | Primary Breakthroughs | New Permanent Validator Gates | Convergence Status |
|---|---|---|---:|---|---:|---:|---|---|
| N | Size + untouched strata | Opus 5.6 high + Astra 6.3 high | Count | Total / substantive | Count | Count | Rule + regression test | Iterating / blocked / converged |

- **Graph Forensics, Schema Invariants & Necronym-Aware Duplicate-Person CI Gate (`graph_forensics.py`):** Enforce deterministic structural & schema invariants in CI before every release:
  1. `asym == 0` — every parent↔child and spouse↔spouse edge is strictly symmetric.
  2. `dangling_media == 0` — every referenced portrait, artifact, place image, and local source copy resolves to a real file on disk.
  3. `cycles == 0` — zero ancestry cycles under 3-color DFS.
  4. `impossible_lifespans == 0` — zero negative or `> 108`-year lifespans.
  5. `post_death_marriage == 0` & `child_marriage_leak_on_parent == 0` — zero misattached A2A marriage events.
  6. **Necronym-aware duplicate-person check (`person_dupes == 0`):** Flag same-parent/same-given-name sibling collisions while explicitly distinguishing **historic replacement siblings (*vernoeming*)** — where a later child received the exact given name of an earlier infant who died prior to the later birth — from accidental cross-wave duplicate records of the same individual.
  7. **Zero runtime-crash & placeholder invariants:** Enforce `non_str_gallery_years == 0` (string-normalizing `gallery[].year` to prevent numeric `year.split()` P0 crashes in React), `synthetic_placeholder_url == 0`, and `dup_covers == 0` across stories.
  8. **Automated duplicate `Birth` event pruning & DB-level homonym regression audit:** Prune duplicate same-person `Birth` events deterministically during compilation, and run a DB-level homonym regression audit ensuring prose/place entity links never conflate modern living namesakes with 19th-century ancestors.
- **Forensic Collateral Bio Audits:** Periodically audit collateral/non-direct biographies to catch misattached spouse/sibling/parent events, copied second-wife marriage dates, and duplicate same-date events before they reach family readers.

---

## 4. Living-Person Privacy Guardrails

A private family archive balances **living family utility** (knowing relatives' names, kinship, and current ages) against **strict exclusion of sensitive private material** from the web app.

### 4.1 What Stays in the Authenticated Web App vs. Private Vault Only

| Retained in Authenticated Web App (Branch-Scoped) | Strictly Excluded → Private OneDrive Vault Only |
|---|---|
| Living family members' names, kinship links (`fatherId`, `motherId`, `spouseIds`, `formerSpouseIds`, `childrenIds`) | Internal research `notes` on living people (must be empty on every `isLiving == True` person) |
| Exact `birthDate` (`YYYY-MM-DD`), `birthYear`, and `birthPlace` — **kept specifically for dynamic client-side age calculation** (`parseIsoYmd()` + `formatDynamicAge()`, handling leap-day birthdays on March 1 in non-leap years and infant months/days, avoiding stale hard-coded ages in prose) | Private speeches, wedding/birthday toasts, funeral remarks, oral-history audio & full transcripts |
| Approved public/family biographies, occupations, and verified historical milestones | WhatsApp / messaging thread exports (`_chat.txt`), group names, and message-derived events |
| Approved family portraits and historical photos | Living home street addresses, Dutch postal codes (`\d{4}\s?[A-Z]{2}`), phone numbers, email addresses, BSN/IBAN/notarial clauses, and sensitive personal remarks |

### 4.2 Archive-Wide Living-Person Privacy Shield Audit & Multi-Layer Sanitization
1. **Living-status & Privacy Shield Audit:** Classify a person as `isLiving = True` when explicitly flagged `living: true` OR when `deathDate` and `deathYear` are absent and `birthYear` falls within a conservative rolling privacy window (`>= current_year - 110`, with explicit primary-verified deceased overrides). Run an **archive-wide Privacy Shield audit** scanning:
   - Every `isLiving === false` person born `>= 1920` (or linked to post-1920 spouses/children) who lacks a verified death date — flip to `isLiving = True` unless death is proven by a primary record.
   - Every deceased person's biography (`bioNl`/`bioEn`) for accidental full-name leaks of living relatives.
   - **Historical dignity rule:** Respectfully omit Nazi-imposed forced middle names (e.g., 1938 *Namensänderungsverordnung* additions) from display names and prose while keeping original archival record identifiers intact for provenance.
   - Never set `deathDate` on a living person.
2. **Text sanitization (`sanitize_living_text` + privacy pass):**
   - Redact email addresses (`[redacted]`), strip Dutch postal codes, mobile phone numbers, notarial/financial clauses (`BSN`, `IBAN`, `huwelijkse voorwaarden`), static ages in prose, and sensitive quotations.
   - Maintain explicit `WEB_FORBIDDEN_SOURCE_IDS` and `WEB_FORBIDDEN_STORY_IDS` blocklists plus `is_sensitive_source()` metadata filtering, pruning removed source IDs from all people/events.
   - **Never promote raw `notes` into `bio` for living people** during ingestion (otherwise clearing `notes` later leaves private text inside `bio`).
3. **Final-payload compile-time privacy gate:**
   Run the serialized forbidden-token check and zero-living-notes check on the **final emitted Worker `archive.json`** (after film scripts and audio manifests are attached, not only before!):
   ```python
   serialized = json.dumps(final_worker_archive, ensure_ascii=False).lower()
   for token in WEB_FORBIDDEN_TOKENS:
       if token.lower() in serialized:
           raise RuntimeError(f"Web-privacy violation: forbidden token {token!r} in final payload")
   living_with_notes = [p["id"] for p in final_worker_archive["people"] if p.get("isLiving") and p.get("notes")]
   if living_with_notes:
       raise RuntimeError(f"Web-privacy violation: living people still have notes: {living_with_notes[:10]}")
   ```
4. **Physical file hygiene & canonical `safeLinkedPlaces` consistency:** Removing a private source or photo from JSON does **not** remove the file from `public/`. Always delete or move vault-only files out of `public/` before `emit_worker_data.py` runs its recursive asset inventory, and enforce a **single canonical `safeLinkedPlaces` filter** consistently across biography scenes, maps, and galleries so living-person location guardrails never drift across views.

# Multi-Model Paleography Consensus, Source-to-Markdown & IIIF Self-Healing Pipeline

This handbook documents the empirically validated methodology for turning raw historical archival scans and image-only PDFs into gold-standard, verified transcriptions: **3-model multi-vendor blind paleography with 3× micro-crop tie-breaks**, **100% P0 Source-to-Markdown conversion with honest low-res protection**, and the **RSI self-healing IIIF full-resolution re-acquisition loop**.

---

## 1. Why Single-Model Paleography Fails (Empirical Benchmark)

Across **90 high-value handwritten acts** (**270** independent blind reads across 3 frontier model families + **55** targeted 3× full-resolution micro-crop tie-breaks), strict 3/3 blind agreement broke down as follows:

| Field Class | 3/3 Blind Agreement | Practical Implication |
|---|---:|---|
| **Dates** | `77–84%` | Usually reliable, though digit pairs (`3`/`8`, `1`/`7`, `0`/`6`) still require tie-break on cursive dates |
| **Places** | `60–77%` | Frequently corrupted by dialect spelling, abbreviations, or nearby hamlet names |
| **Primary Names** | `43–58%` | Single-model reads miss or hallucinate unfamiliar surnames nearly half the time |
| **Key Details** *(ages, witnesses, addresses, margin notes, signatures)* | **`20–22%`** | **Single-model paleography misses nuances on `~78%` of complex historical handwriting!** |

Never publish a single-model transcription of a 17th–19th-century cursive deed, witness block, or margin note as settled truth.

---

## 2. The 4-Stage Multi-Vendor Paleography Consensus Protocol

### Stage A — Pre-Resize & Spread Splitting
- Pre-resize every full-page scan to **`<= 1200 px`** JPEG before passing it to vision models (prevents image-processing `400` errors and massive token waste).
- For wide two-page register spreads (civil books, church folios, *Gezinskaarten*), split into overlapping left/right half-page crops (`52.5%` / `47.5%`) so dense handwriting remains legible without shrinking to unreadable pixels.

### Stage B — 3 Independent Blind Reads (Multi-Vendor)
- Run **3 independent blind reads** across distinct model families — **`Gemini Neon`**, **`Claude Opus`**, and **`Codex Astra`** — withholding every other model's output so confirmation bias cannot cascade.
- **The `22×` Codex Pi Quota Win (Lean Mini-Batches):** Never feed 9–27 images into a single Codex Pi session (which triggers 40-minute context-pruning loops and massive quota burn). Instead, run **3-document lean mini-batches**: pass **`<= 6` resized images on Turn 1** and emit compact structured JSON on **Turn 2** — cutting Codex Pi quota consumption by **`22×`** while improving transcription accuracy.

### Stage C — 3× Full-Res Micro-Crop & 90° Rotation Tie-Break
- Whenever the 3 blind reads diverge on a surname, digit, witness, signature, or vertical margin note:
  1. Crop the disputed region from the **original full-resolution master scan** at **`3×` Lanczos zoom** with local grayscale + `autocontrast` enhancement.
  2. Rotate vertical/sideways margin annotations by **`90°` / `270°`** into upright reading orientation before re-reading.
  3. Re-read the micro-crop across models to resolve the exact glyph, recording literal diplomatic transcription (`[...]` unreadable, `[?]` uncertain) alongside the resolved reading.

### Stage D — Consensus Dossier Synthesis
- Emit a structured Gold-Standard Markdown dossier (`research/paleography-consensus/<source_id>.md`) containing:
  1. Source metadata (holding institution, permalink, scan resolution, QA verdict).
  2. Verbatim diplomatic transcription (preserving original line breaks, spelling, marginalia, and signature marks).
  3. Bilingual `NL` / `EN` structured summary (principals, parents, ages, occupations, street addresses, witnesses, legal margin notes).
  4. Explicit consensus log (`3/3 agreed`, `2/3 + micro-crop resolved`, or `unresolved_dispute`).

---

## 3. Full-Corpus Source-to-Markdown & Honest Low-Res Protection

Convert **100% of P0 primary archival scans and image-only PDFs** into searchable Markdown dossiers (`research/paleography-consensus/`) so every act is inspectable by humans, CI validators, and the AI Family Archivist.

### Honest Low-Res Protection Rule (Critical!)
- Classify every scan's legibility explicitly: `clear` | `partial` | `faint` | `illegible` | `wrong_crop`.
- **NEVER overwrite existing structured index notes** on `faint`, `illegible`, or `wrong_crop` scans with generic placeholder prose like *"te vaag om te lezen"* / *"too faint to read"*. Preserve the verified institutional index metadata intact and append an explicit scan-legibility flag instead.
- Route every `faint`, `illegible`, or `wrong_crop` source automatically into a deduplicated **`lowres_reacquisition_queue.json`** for the IIIF self-healing loop (§4).

### Six Systemic Archive-Quality Traps (Caught Across 1,191 P0 Scans & 22 PDFs)
Always screen for these six recurring institutional defects during Vision Paleography:

| Trap | What Actually Happened | Required Guardrail |
|---|---|---|
| **1. Memorix `/thumb/fullsize/` Upscaled Thumbnails** | Institutional paths labeled `/thumb/fullsize/` frequently serve blurry `~1000 px` derivatives rather than true master scans. | Flag as `faint` and upgrade via Memorix deed JSON + IIIF `full/2400,/0/default.jpg` (§4). |
| **2. Register-Cover-Only `wrong_crop` Scans** | OpenArchieven / institutional links occasionally point to frame 1 of a register volume (a leather cover or title page) instead of the cited act. | Flag `wrong_crop`; visually reject cover pages on contact sheets before spending paleography tokens. |
| **3. Facing-Page Preceding-Act Signatures** | On two-page spreads, signatures or margin notes from the *preceding* act on the left page bleed visually near the target act. | Check act numbers and column dividers before attributing a signature or margin note to the target person. |
| **4. Groom-Paired-With-Father Marriage Index Title Bugs** | Automated A2A indexers occasionally concatenate the groom's name with the father's name in the event title instead of the bride's name. | Read bride and groom directly from the scan body and correct the structured event title. |
| **5. Foreign-Marriage Transcription-Date Confusion** | Dutch municipal registers transcribed foreign marriages months or years later (*overschrijving huwelijksakte*); indexes often store the transcription date as the wedding date. | Record the **actual foreign wedding date** as the primary event date and log the Dutch transcription date in the note/reference. |
| **6. Carryover Archive-Year Tags** | Index records copied across multi-year register volumes occasionally inherit the volume's opening year instead of the act's real year. | Always read the written year from the scan's opening lines (*"In het jaar..."*) rather than trusting the index header. |

---

## 4. RSI Self-Healing IIIF Full-Resolution Re-Acquisition Loop

Turn low-resolution scan flags into an automated, respectful **self-healing loop** that upgrades blurry downloads to razor-sharp originals without ever bypassing access controls:

```text
Vision Paleography flags `faint` / `wrong_crop`
        │
        ▼  Append to deduped `lowres_reacquisition_queue.json`
        │
        ▼  Query public institutional Memorix deed JSON
           `webservices.memorix.nl/genealogy/deed/{uuid}` (respecting robots.txt; 0 WAF/CAPTCHA bypass)
        │
        ▼  Fetch high-res IIIF scan (`full/2400,/0/default.jpg` → 2400–5000 px crisp originals)
           (`151` crisp IIIF rescues across the marathon; ~66% recovery rate in < 60 s per batch!)
        │
        ▼  Contact-Sheet Visual QA Gate (reject register cover pages BEFORE spending LLM tokens!)
        │
        ▼  Re-run Vision Paleography → update Markdown dossier
        │
        ▼  Replace `public/sources/scans/` + OneDrive vault + log path in `replaced_r2_paths.json`
           → force R2 re-upload so edge CDN serves the upgraded master scan immediately
```

### Mandatory Self-Healing Invariants
1. **Strict `robots.txt` & access compliance:** Only query public institutional JSON/IIIF endpoints; never bypass WAF, CAPTCHA, or proof-of-work gates.
2. **Pre-token contact-sheet filter:** Inspect upgraded downloads on a labelled contact sheet (`<= 1200 px`, `<= 6–8` tiles) to discard register covers or wrong frames *before* spending Vision Paleography tokens.
3. **Forced R2 replacement tracking:** Because `sync_media_to_r2.py` skips unchanged filenames unless hashes differ or forced, record every upgraded file path in `replaced_r2_paths.json` and run a forced R2 re-upload + verification pass so users immediately receive the `2400–5000 px` master scan.

---

## 5. Bulk VLM Transcription & Photo-Description Pipeline (v8.5)

Reserve full 3-model blind consensus (§2) for high-stakes pre-1850 handwritten deeds and disputed lines. For **high-volume routine transcription and photo captioning** (19th/20th-century civil acts, Dutch *gezinskaarten*, Delpher clippings, and archival photographs), use a benchmark-backed cheap-VLM pipeline:

### 5.1 Benchmark-Backed Cheap-Model Routing

| Model | Role & Empirical Verdict | Where to Use / Avoid |
|---|---|---|
| **Gemini 4 Hydrogen** | **`9.4 / 10`** across Dutch *gezinskaarten*, 19th-century cursive handwriting, Delpher press, and factual photo captions — **zero hallucination** | **Default bulk VLM** for civil acts, household cards, newspaper clippings, and historical photo descriptions |
| **Claude Haiku** | Reliable factual photo descriptions; weaker on dense cursive registers | **Photo-only fallback** when Hydrogen quota/capacity is saturated; avoid for cursive registers |
| **Small / Luna-class models** | Hallucination-prone on cursive script; invents plausible Dutch names/dates | **Unsuitable for historical handwriting** — never route cursive deeds or *gezinskaarten* to Luna or non-vision models |

### 5.2 Output Contract, `[onleesbaar]` Honesty & Mandatory Dual-Index Rebuild
- **Clean searchable Markdown + enriched proof sheets:** Write structured Markdown transcripts under `raw-archive/transcripts/<batch>/` (YAML metadata header, verbatim text/structured fields, concise bilingual summary) and embed verified transcriptions into the corresponding local HTML proof sheets (`public/sources/*.html`) and gallery/artifact summaries.
- **Explicit uncertainty (`[onleesbaar]`):** Instruct every bulk VLM prompt to emit `[onleesbaar]` whenever ink, contrast, or script is unclear — **NEVER guess surnames, given names, dates, or house numbers**. Preserve existing verified institutional metadata on low-legibility scans (§3) rather than replacing it with guessed prose.
- **Mandatory release-wave dual-index rebuild:** New transcripts and photo descriptions remain invisible to the AI Family Archivist until indexed. On **every release wave** that adds or updates Markdown transcripts, *gezinskaarten*, civil proof sheets, or photo captions:
  1. Rebuild **Cloudflare D1 FTS5** across 100% of deduplicated transcripts (`raw-archive/transcripts/`) and local HTML proof sheets with fail-closed branch scopes (`0` guessed scopes, `0` email/postcode leaks, `0` truncation).
  2. Rebuild **semantic vector embeddings** (`scripts/build_chat_search_index.py` → matched `public/data/chat-vectors.bin` + `public/data/chat-vectors-meta.json`, verified in `dist/data/`) so hybrid RRF retrieval covers every newly transcribed record.

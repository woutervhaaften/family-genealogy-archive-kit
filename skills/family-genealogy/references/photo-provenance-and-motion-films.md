# Portrait Provenance Protocol, Face-Archive Swarm & Motion-Design Documentary Films (v8.7)

This handbook defines three tightly linked craft standards for archival genealogy apps: (1) a **zero-hallucination 4-tier portrait provenance gate** paired with a **multi-source face-portrait harvesting swarm** and **dual-location permanent face preservation** so real verified faces cover every branch without misidentification, (2) a **portraits-first, curated-only video affordance policy** that keeps `▶` play badges selective and uncluttered, and (3) a **deterministic 60fps motion-design documentary engine** with multi-voice narration that brings curated and richly documented lives to life without shipping gigabytes of stale MP4s.

---

## Part 1 — Strict 4-Tier Portrait Provenance Gate

Uncaptioned vintage photographs (e.g., loose studio prints or unlabelled scans in a relative's folder) are the #1 source of false-identity errors in family trees. Never attach a face to a person unless its identity is explicitly grounded.

### Data Model: Separate `source` from `basis`
Model `PortraitProvenance` with explicit provenance, extraction, QA, and privacy fields plus a strict status enum:
- **`source`:** Where the image file came from (archive, publication, album, donor, file path/URL, year).
- **`basis`:** *Why* we know this face depicts this specific person (printed caption, OCR-verified plate legend, signed memoir inscription, corroborated group photo).
- **`extractionMethod`:** How the clean head-and-shoulders crop was produced (e.g., `album-face-crop`, `pdf-plate-crop`, `group-photo-crop`, `archive-portrait-download`).
- **`qaSheetRef`:** Labelled visual QA contact-sheet identifier verified via `read_file` prior to integration.
- **`privacyReviewStatus`:** Required for every living-relative portrait — default to `'pending_owner_avg_review'` until explicit owner AVG/GDPR sign-off.
- **`status`:** `'verified' | 'inferred'` — missing/unknown provenance must default to `'inferred'`, never `'verified'`. Uncaptioned historical prints are **quarantined in *Archiefstukken* (`person.portrait = null`)** rather than assigned a third status value on `PortraitProvenance`.

### Evidence Ladder

| Tier | Status | Acceptable Proof | Web App & Film Rule |
|---|---|---|---|
| **Tier 1 — Captioned Archival / Published Plate** | `verified` | Printed name + dates under the plate, verified directly against live OCR or official archive metadata (national archives, war-grave/monument registries, biographical lexicons, captioned newspaper plates). | Assign as `person.portrait` + store full `portraitProvenance` (source, basis, caption, URL, year). Render neutral shield + source link. |
| **Tier 2 — Signed / Captioned Family Memoir or Labeled Print** | `verified` | Explicit inscription written by a relative who personally knew the sitter (e.g. a labelled print or memoir caption naming person + approximate year). | Assign as `person.portrait` + store full `portraitProvenance`. |
| **Tier 3 — Corroborated Living-Family Photo** | `verified` | Self-sent portrait or group photo explicitly captioned by multiple family members. | Assign as `person.portrait` (strip EXIF metadata; never expose raw chat/export filenames). |
| **Tier 4 — Uncaptioned Print or Context-Inferred Face** | `inferred` *(or quarantined in Archiefstukken)* | Vintage print with **no written caption on front or back**, or a face inferred solely from folder/chat proximity without confirmation. | **Uncaptioned historical prints → quarantine (`person.portrait = null`):** DO NOT assign as `person.portrait`. Keep honestly in *Archiefstukken* with `summaryNl`/`summaryEn` noting *"identiteit nog te bevestigen"* / *"identity pending confirmation"* (ensure the note sits in the field the Lightbox actually renders!).<br>**Living-family inferred crops → `status: 'inferred'`:** Surface an explicit amber *"pending confirmation"* banner until confirmed. |

### Single Enforcement Rule Across *Every* Surface
Enforce the same provenance predicate (`person.portrait && person.portraitProvenance?.status === 'verified'`) consistently across:
- Tree portrait cards (show an engraved typographic monogram + optional verified historical town backdrop when unverified)
- Timeline cards (**required hardening rule:** test explicit `=== 'verified'` rather than `!== 'inferred'`, so missing provenance never slips through)
- Motion-design film portrait pools, `personRef` helpers, title cards, tree-climb nodes, duet splits, and person-film photo walls
- Import/build scripts (never auto-promote imported portraits to `'verified'` regardless of source confidence)

### Systematic Multi-Source Face-Portrait Harvesting Swarm Pattern
To achieve high portrait coverage across all family branches without misattribution or privacy violations, run face harvesting as a **parallel, strictly disjoint swarm** (`Tier A` + `Tier B1` + optional `Tier B2` workers → independent `Verifier` visual QA → `Integrator` dual-location persistence & strict build):

| Swarm Track | Scope & Allowed Sources | Mandatory Guardrails |
|---|---|---|
| **Tier A — Owned Local Family Vaults** *(deceased + living)* | Scanned family albums, family monographs/books/PDFs, clearly captioned group photos (individual head-and-shoulders face cropping), and explicitly named local album folders already authorized by the archive owner. | **NEVER guess faces in unlabeled group photos** — queue unlabeled candidates in a dedicated owner-tagging list instead. **NEVER trigger macOS TCC popups on system photo libraries** (e.g., Apple Photos) without explicit authorization. Strip EXIF metadata, never expose raw chat/device filenames, and gate every living-relative crop fail-closed **`["admin-only"]`** (`privacyReviewStatus: 'pending_owner_avg_review'`) until owner AVG sign-off. |
| **Tier B1 — Lawful Public Historical Archives** *(deceased)* | National/municipal *beeldbanken*, war/monument registries, Wikimedia Commons, RKD, museum/academic collections, and illustrated historical newspapers. | Enforce **`>= 2.0s` polite pacing** per host, **zero WAF/CAPTCHA/login bypass**, and **anti-relative-avatar DOM selector discipline**: lock extraction strictly to the main-subject portrait element/caption — **never scrape family-card thumbs, linked relative avatars, or gravestones/monuments**. |
| **Tier B2 — Two-Layer Living-Person Open-Web & Owner-Assisted Portrait Policy** *(Layer 1: automated public web; Layer 2: owner's own signed-in browser)* | **Layer 1 (Automated):** Open public web & search-engine indexed results ONLY (Google/Bing/DDG Images, public `site:instagram.com`/`site:tiktok.com`/`site:facebook.com`/`site:linkedin.com` discovery hints leading to open public pages, plus company, team, university, school, sports club, municipal, and news pages) — strictly **ZERO** login, CAPTCHA, or social-media auth-wall bypass.<br>**Layer 2 (Owner-Assisted):** Generate a **BFS Hop-sorted Markdown checklist** (`Hop 3 → 4 → 5 → 6+`) with 1-click search links (Google Images, Instagram, Facebook, TikTok, LinkedIn, Google Photos) so the archive owner can browse in their own signed-in browser and drop saved `<personId>.jpg` files into a local drop folder (`import_owner_portraits.py`).<br>**Age-Scope Split:** Public/default starter-kit posture excludes minors (`< 18y`). In an **owner-curated, private invite-only family archive**, when the owner explicitly authorizes full family coverage (`--include-minors` / `owner_authorized_private_archive: true`), include younger family members (siblings/children/nieces/nephews) while keeping all data behind fail-closed private auth and NEVER in public repos. | Enforce **BFS Hop-1 → Hop-5 priority first** (close Hop 0–3, then Hop 4–5, before Hop 6+). Require **`>= 2` independent corroboration signals** (e.g., full name + verified family/employer/university/city/club link) before accepting any Layer-1 candidate. Every approved living portrait MUST be **dual-saved** (`public/portraits/<personId>.jpg` + `Portretten/`), tagged `privacyReviewStatus: 'pending_owner_avg_review'` (or `'owner_approved_family_branch'` when imported via Layer 2 by the owner), and gated **fail-closed `["admin-only"]`** in `asset-scopes.json` / D1 until explicit owner sign-off! |

**Tier B2 is Hop-first and covers the full authorized cohort, not an arbitrary sample:** order targets by **BFS hop distance (`Hop 0 → Hop 3` first, then `Hop 4 → Hop 5`, then `Hop 6+`)**, shard 100% of eligible people without portraits (`~40–50` per worker), and account for every ID, following [research-strategies.md](research-strategies.md) §6.4. Save approved crops as RGB, EXIF-stripped JPEGs in both locations below, and visually inspect **every** QA contact sheet, not a selection.

### Permanent Dual-Location Face-Archive Preservation Rule
Every visually approved face portrait MUST be preserved permanently as a **clean, un-circled, EXIF-stripped head-and-shoulders JPEG** (**`>= 160×160 px`**, **`<= 800 px`** max edge; circular clipping belongs in UI CSS only, never baked into the stored file) in **BOTH** locations:
1. **Web archive:** `public/portraits/<personId>.jpg` (served behind fail-closed asset scopes / private R2; all living portraits gated **`["admin-only"]`** until owner AVG sign-off).
2. **Canonical family backup vault:** `Portretten/` in OneDrive / cloud archive (observing the `<= 360`-char decoded SharePoint path limit and deterministic filename mapping so the family permanently keeps every harvested face portrait outside the web app).

Wire `person.portrait` and structured `portraitProvenance` (`source`, `basis`, `extractionMethod`, `qaSheetRef`, plus `privacyReviewStatus: 'pending_owner_avg_review'` + `["admin-only"]` scope for living relatives) into production JSON **only after** passing all 4 QA gates below.

### Mandatory 4-Gate Visual Contact-Sheet QA Gate
Before wiring any batch of portraits into production JSON:
1. **Gate 1 — Decode, Dimension & Framing Integrity:** Confirm clean un-circled head-and-shoulders JPEG, full decode via `PIL Image.load()`, dimensions `>= 160×160 px` and `<= 800 px` max edge, upright orientation, and stripped EXIF.
2. **Gate 2 — Deduplication & Anti-Junk Rejection:** Run MD5/SHA-256 hash dedup against existing and staged portraits; reject gravestones, monument plaques, relative-card thumbnails, blank plates, and duplicate-face leaks across different people.
3. **Gate 3 — Caption, Live `:ocr` & Privacy Lock:** Verify written/printed caption or anti-relative-avatar DOM provenance; for digitized books (e.g., KB/Delpher `:ocr`), fetch and read live `:ocr` for every plate page so double-portrait spreads are never swapped; confirm quarantined uncaptioned prints stay in *Archiefstukken* with `person.portrait = null` and visible uncertainty notes; confirm `privacyReviewStatus: 'pending_owner_avg_review'` on every living face.
4. **Gate 4 — Labelled Visual Contact-Sheet Inspection (`read_file`):** Render labelled contact sheets with **max `8` tiles per `<= 1200 px` wide sheet**, printing **`personId | name | source | living flag | WxH`** (plus lifespan & provenance status) under every tile. An independent verifier MUST visually inspect **every tile via `read_file`** for era plausibility, gender, crop framing, sharpness, orientation, and identity match before any portrait is wired into production JSON.

### Offline Visual Forensics & Portrait Recovery (Zero Network Cost)
Before launching external portrait hunts, mine what is already archived locally:
1. **Disk-Orphan Portrait Reconciliation Audit:** Cross-check `public/portraits/` and album crop directories against compiled `familyArchive.json` records where `portrait == null` (and multi-age album crops not yet linked to `person.gallery`). Routinely recovers already-verified portraits sitting unlinked on disk at zero network cost.
2. **19th-Century Photographer Atelier Backmark Dating:** Read studio imprints, branch addresses, and decorative reverses on *cartes de visite* and cabinet cards. Matching studio operating periods narrows undated portraits to exact decades and bridges migration links between cities when a studio operated dual branches.
3. **Monograph & Album Plate Cropping:** Zoom-extract wedding, ceremonial, and architectural plates embedded inside family monographs and PDFs — always recording the exact source PDF/page number and transcribing handwritten verso inscriptions verbatim into provenance metadata.

---

## Part 2 — Portraits-First, Curated-Only Video Affordance Policy

Not every person in a family tree needs a video — but having real, verified face portraits across **all branches** (deceased ancestors and living relatives alike) immediately transforms how a family recognizes itself in the archive.

- **Portraits-first across every card:** In the default **Vertical Portrait-Card Kwartierstaat** (`186 × 178–186px`), every verified face sits in a `64px` circular CSS mask (`rounded-full`) with a `3px` white ring straddling the branch-tinted top header band (falling back to a warm `Cormorant` monogram when no verified portrait exists).
- **Curated-only `▶` video affordances:** Keep video/story play badges (`▶`) and `▶ Bekijk verhaal` / `▶ Watch story` CTAs **strictly selective** across tree cards, fan-chart tooltips, and person drawers via a single shared predicate (e.g., `personMediaAffordance.ts`):
  - **Show `▶` ONLY when** the person has either (a) a **curated documentary film/script**, or (b) **substantive multi-source biographical depth** (rich narrative plus verified events, sources, and/or archival media that sustain a real documentary arc).
  - **NEVER render `▶` by default on sparse, stub, or minimal living-person cards.** Sparse cards remain calm and uncluttered while still displaying their verified face portrait.
- **Qualifying card interaction:** On eligible cards only, place a subtle **Play badge (`▶`)** on the lower-right rim of the portrait ring, and anchor a floating **`▶ Bekijk verhaal` / `▶ Watch story`** pill cleanly to the card's bottom edge on hover (desktop) or selection (mobile/desktop) to launch the player immediately.

---

## Part 3 — Deterministic Motion-Design Documentary Engine

Pre-rendering MP4s for 1,400+ people and every family branch produces tens of gigabytes of stale video that breaks every time a new deed is discovered. Instead, build a deterministic 60fps client-side **Cinema Motion-Design Engine** (`filmComposer.ts` + `StoryFilmPlayer.tsx` + specialized stage components) driven by live, permission-filtered archival assets.

### Why Static Slides Feel Boring (and How Real Motion Design Fixes It)
Static slideshows feel lifeless for three reasons: nothing evolves between hard cuts, decorative motion (random slow zoom) has no relationship to the story, and every card shares the same monotonous tempo.

The cure is **time-pure, meaning-driven choreography**:
- **Every stage is a pure function of playback time `t` (`stage(t)`):** Motion is deterministic, scrubbable to the exact millisecond, and never drifts out of sync with narration.
- **Every camera move encodes information:** Climbing upward means moving back in ancestry; flying across a map traces migration; pushing into a scanned deed highlights the exact clause being narrated; split panels closing together visualize a marriage.
- **Curated + Procedural Hybrid Composition:**
  - If a curated documentary script exists (injected server-side into the authenticated archive payload so private scripts never leak into the public JS bundle), it takes precedence.
  - Otherwise, `filmComposer.ts` deterministically assembles a **per-person short film (`24–40s`, 4–6 scenes)** or **per-branch documentary (`70–100s`, 7–10 scenes)** strictly from the viewer's `allowedTrees`.
  - A sequencing pass (`arrange()`) prevents adjacent scenes of the same visual stage type and protects the opening/finale bookends.
  - **Archival honesty:** State missing evidence plainly; allow pull-quotes *only* when the exact wording exists literally in the compiled archive; draw solid tree connectors *only* for proven links (using dashed `"kin"` lines for collateral/unproven links).

### Film Arcs

#### A. Per-Person Short Film (`24–40s`, 4–6 scenes)
1. **Opening Title Plate (`~5.0s`):** Warm charcoal/parchment cinema frame, subtle film grain, Ken Burns reveal on the **verified** portrait (or engraved monogram + birthplace view), branch badge, staggered serif name, odometer lifespan, qualitative `Zekerheid` seal, and portrait provenance credit.
2. **Roots & Tree Climb (`~5.5s`):** Dynamic camera climb from parents/origin into the person's place in the lineage over a parallax backdrop.
3. **Life Milestones & Archival Proof (`7–12s`):** Kinetic timeline scrubbing across verified life events (`Birth`, `Occupation`, `Marriage`, `Residence`, `Honour`, `Migration`, `Death`) paired with archival scan zoom-ins.
4. **Signature Story or Duet Spotlight (`~7.5s`, when available):** Editorial pull-quote with voice-synced word highlighting or a partner/parent split-panel duet.
5. **Legacy & Provenance Colophon (`~5.5s`):** Animated lineage bridge toward descendants + holding-institution credit roll.

#### B. Per-Branch Documentary (`70–100s`, 7–10 acts)
Respects `allowedTrees` automatically:
1. **Act I — Documentary Cold Open (`~6.5s`):** Odometer century counter (e.g., `1525 → 2026`), branch crest, and verified scale metrics (generations, ancestors, primary acts).
2. **Act II — Geographic Odyssey (`~9.5s` × 1–2 acts):** Animated multi-stop migration map across the branch's historical towns with arrival-triggered place photography.
3. **Act III — Portraits Across the Centuries (`~9.5s` × 1–2 acts):** 3-depth-layer photo wall showcasing **strictly `verified`** branch portraits with kinetic name/occupation captions.
4. **Act IV — Primary Archival Evidence (`~9.5s`):** Bounded Ken Burns push-ins and golden callout sweeps over real scanned deeds, civil acts, and artifacts.
5. **Act V — Defining Turning Points (`~10s` × 2 acts):** Two signature narrative chapters grounded in curated archive stories.
6. **Act VI — Living Bridge & Archival Colophon (`~6.5s`):** Connection into the present generation + holding-institution credits.

---

## Part 4 — Stage-by-Stage Choreography Principles

| Stage Component | Concrete Motion & Timing Mechanics |
|---|---|
| **`TreeClimbStage`** *(Dynamic Tree-Climbing Camera)* | For each generation step, **hold for 45%** of the step duration (so the viewer reads the name/face) and **glide for 55%** to the next ancestor. Spring-open incoming nodes just before the camera arrives; add a subtle mid-transit zoom dip so motion breathes; apply gentle sideways sway on single-node climbs; move background generation rings in parallax; pull back during the **final 12%** to reveal the full climbed constellation. |
| **`JourneyMapStage`** *(Animated Migration Map)* | Drive camera flights with `d3.interpolateZoom`. Weight scene timing proportionally: **intro `0.7`**, **stop dwell `1.0`**, **flight leg `1.25`**, **outro `0.8`**. Draw route arcs in **screen space** so dashed strokes maintain constant visual density across zoom levels. Animate live distance and year counters, and trigger town photo cards strictly on arrival. |
| **`ArchivalStages` — Scan Zoom & Callouts** | Establish the full uncropped scan first, then push in at **`1.25×–2.3×`** clamped so edges never bleed off-canvas. Trim blank margins, wipe in the golden callout frame, and sweep a subtle highlighter across the relevant line. Only box a curated text highlight when a callout shares **at least 2 significant words** with the highlight. |
| **`ArchivalStages` — Duet & Quote** | For relationships, slide split portrait panels smoothly toward center, then draw the interlocking relationship ring between them. For archival quotes, light up words progressively in sync with voice progress. |
| **`ArchivalStages` — Timeline & Photo Wall** | Use a **rest-then-rush** easing curve between dated milestones (lingering on each event, zipping cleanly across empty decades). On photo walls, bring verified portraits forward one at a time from **three parallax depth layers**. |
| **Kinetic Editorial Typography & Titles** | Stagger headline words by **`75–110ms`**, roll years with an odometer counter, and pair with slow atmospheric background drift. |
| **Scene Transitions & Preloading** | Use **`0.75s`** transitions alternating between editorial curtain wipes and subtle camera zooms while the **outgoing scene continues moving** (never freeze-frame before a cut). Preload the next scene's images and map geometry during the active scene. |

---

## Part 5 — Multi-Voice ElevenLabs v4 Narration & Procedural Score

### Voice Casting & Mastering Pipeline
- **5 Distinct Voice Roles:** 2 main narrators (warm editorial Dutch/English), 1 historian/archivist voice for context/provenance, and 2 quotation voices for primary-source excerpts.
- **Audio Generation & Normalization:** Generate narration via **ElevenLabs `eleven_v4`**, loudness-normalize every clip to **`-16 LUFS`** (broadcast documentary standard), and measure exact clip duration with **`ffprobe`** into the manifest (`filmAudioManifest`).
- **Cache-Key Integrity:** Hash **all** synthesis inputs into the clip cache key: normalized text, language, voice ID, model ID, stability/similarity settings, and `emphasis` directives—and actually forward `emphasis` into the TTS request so script edits reliably regenerate clips.
- **Bilingual Parity & Transparency:** Generate matching narration per supported UI language (`nl` and `en`) rather than playing Dutch audio under English subtitles. Whenever a historical quotation is read by a synthetic voice, display an explicit subtle on-screen label noting it is an **AI voice reading**.

### Client-Side Audio Sync & Web Audio Ducking (`cinematicAudio.ts`)
- **Voice as Master Clock:** When a narrated clip is playing, treat `audio.currentTime` as the authoritative clock for visual choreography. Snap visual time if drift exceeds **`0.3s`**; ease smaller drift smoothly at **`12%` per animation frame** to avoid jitter.
- **Zero-Gap Pooled Playback:** Maintain **4 pooled `<audio>` elements**, preloading 2 clips ahead. Guard every async `play()` call with an incrementing **playback token** so rapid skipping or pausing can never let a stale promise overlap two voices.
- **Graceful Degradation:** If a clip stalls while buffering, pause visual advancement for up to **`5s`**, then continue deterministically on wall-clock time. When a scene has no pre-recorded audio, estimate duration cleanly from word count (no jarring browser-robot TTS fallback).
- **Procedural Documentary Score:** Synthesize a warm, minimalist harmonic pad/piano score via the **Web Audio API** (zero external music downloads, instant mute toggle). Anchor all emotional moods to a **shared tonal center (`D`)** and switch harmonic moods strictly on **bar lines** so scene cuts sound musically seamless. Automatically **duck the score by `14 dB`** whenever narration enters (`0.09s` attack down, `0.5s` release back up).

### Player Controls & Accessibility
- Full keyboard and touch controls: `Space` play/pause, `←`/`→` scene skip, clickable segmented chapter progress bar, `0.8× / 1× / 1.25×` playback speed, live `NL/EN` language switch, audio mute, and `Esc` close.
- Responsive from `390px` mobile portrait/landscape to `1440px+` widescreen.
- **Reduced Motion (`prefers-reduced-motion: reduce`):** Detect the OS preference and switch to calm crossfades, static focal crops, and instant text reveals while preserving narration, subtitles, and chapter navigation.

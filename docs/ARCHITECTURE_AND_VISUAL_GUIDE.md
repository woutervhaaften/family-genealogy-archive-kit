# Architecture and visual guide

Start at **Lucas van der Meer** (`demo-root`). Follow a line to an ancestor, open a record, zoom to a handwritten phrase and return to the same point in the tree. Each step should reveal more evidence while preserving the reader's place, language and access rights.

This guide describes the design contract for the complete archive. Use the [quickstart and deployment checks](../README.md) to distinguish the synthetic Vite experience from a configured private installation. The measurements, presentation rules and security tests below are acceptance criteria for a fork. Sample data cannot exercise every case, and the sample defaults need review before private use.

```text
                        one authorized graph
                                 |
          +-----------+----------+-----------+-----------+
          |           |          |           |           |
        Tree       Timeline   Stories     Gallery       Map
          |           |          |           |           |
          +-----------+----------+-----------+-----------+
                                 |
                   person / event / source ID
                                 |
                 citation -> sheet -> scan detail
```

A film and an Archivist answer follow the same links. They must never recover a person, image, quotation or relationship removed from this graph.

## 1. Museum-grade editorial design system

The paper background groups the collection. A white plate isolates an object. Strong ink and a quiet border leave the document itself as the most detailed thing on screen. Use one token source for CSS, SVG tree geometry, map layers and film stages. The following palette gives the kit its base colors. The [design handbook](../skills/family-genealogy/references/design-and-ux-system.md) also describes lighter hairlines and view-specific accents.

| Token | Value | Use |
|---|---|---|
| Paper | `#F9F8F4` | Page and tree canvas |
| Archival ink | `#1C1A17` | Names, body copy, high-contrast controls |
| Plate | `#FFFFFF` | Raised cards and image mounts |
| Warm border | `#E6E2D8` | Quiet separation of adjacent surfaces |
| Botanical forest | `#1B433B` | Selected actions, focus and navigation |
| Antique gold | `#C4A470` | Rings, rules and callout frames |
| Terracotta | `#A0523D` | Historical dissolution, pending review and warnings |
| Linen / secondary ink | `#F3EFE6` / `#5C5850` | Scan mats and readable metadata |

Use **Newsreader** at weight 400 for display names, reading text, dates and quotations. Load genuine **Newsreader 600** for emphasis. The [Newsreader Fallback faces](../src/index.css) reduce layout shifts during font loading. For normal Georgia, set size adjustment to 94.2%, ascent to 97% and descent to 26%. For Georgia Italic, use 85.5%, 107% and 29% respectively. Both use a zero line gap. Use **Inter** for navigation, search, labels, tables and small controls, anchored to three shared UI typography tokens in [`src/index.css`](../src/index.css): `--fs-ui-label` (`12px` / `0.75rem`) for primary controls and pills, `--fs-ui-meta` (`11px` / `0.6875rem`) for compact badges and metadata, and `--fs-ui-body` (`14px` / `0.875rem`) for readable UI prose. Reserve **Cormorant Garamond** for historical italic accents, engraved monograms and film numerals. A warm ink shadow at 6–10% opacity lifts a plate without darkening its contents.

Maintain AA contrast of at least **4.5:1 for ordinary text** and **3:1 for large text and meaningful control boundaries**. Keep gold decorative, give focus a strong outline and pair every color with text or geometry. Check muted labels after opacity and background tint are applied. Keep active labels fully legible even when their connectors recede.

The [example configuration](../config/archive-config.example.json) defines the palette for **Familie Van der Meer & De Vries**, rooted at `demo-root`. The four named branches are tree scopes. Shared `core` records do not grant access to another scope. The views read labels, colors and tints from [`useArchiveConfig()`](../src/utils/archiveConfig.tsx).

| Branch | Accent | Tint |
|---|---|---|
| `van-der-meer` | `#1B433B` | `#EEF4F1` |
| `de-vries` | `#2E4C6D` | `#EEF2F7` |
| `bakker` | `#7B4F2A` | `#F6F0E9` |
| `jansen` | `#6B3438` | `#F6ECEC` |
| `core` | `#4A463F` | `#F3F1EC` |

### Progressive disclosure

| Task | Mobile at 390 × 844 | Desktop at 1440 × 900 |
|---|---|---|
| Choose view and language | Compact NL/EN toggle, mode controls on a second row and scrollable navigation | Segmented language control, floating navigation lower left and independent tree controls lower right |
| Establish a root | Frame the root first, targeting at least 0.60 scale | Target at least 0.72 scale and reserve 446 px when the drawer opens |
| Explore a person | Tap into a full-screen drawer, then open a single-column dossier | Hover briefly for a 304 px preview, select for a 430 px drawer, open a full page with a 320 px sidebar |
| Inspect a document | Image first, details in a draggable sheet | Plate and 390 px details panel together |
| Ask the Archivist | Full-height panel using `100dvh`, inputs at least 16 px | Floating panel around 440 px wide, expandable to 540 px |

A card shows a name, lifespan or compact dynamic age (`4 mnd` / `4 mo`, `31 jr` / `31 yr`) and one location. The drawer adds relationships, biography, a single-row action strip (`Life film`, `Show in tree`, `Set as root` — collapsing into a 2-column mobile grid with `Life film` spanning full width), a prominent button into the full dossier, events, photos, confidence and sources. The full dossier at `/persoon/demo-root` uses a clean circular portrait frame (`rounded-full`) matching the monogram medallion, synthesizes complete family lifelines (marriages, children, parents), and supports sustained reading. Navigation across tabs, selected people, full pages and the lightbox pushes clean browser history states (`pushState` / `popstate`) so the browser Back/Forward buttons step naturally through the archive without leaving the app, and [CommandSearch](../src/components/CommandSearch.tsx) jumps directly to matching places and stories as well as people and artifacts. Deep links require the same authorization as navigation. On mobile, Pedigree defaults to **3 generations**, bottom navigation, tree controls, lightbox bars, and launchers respect `env(safe-area-inset-bottom, 0px)`, the floating Archivist orb hides on `< 768 px` whenever a drawer, reader, or modal is open, and navigation, filters, admin tabs, film and transcription controls use tap targets of at least 40 × 40 CSS pixels. Support keyboard focus and restore it when overlays close. Escape dismisses the top layer only. For example, leave the full transcription before closing the scan, then return to the underlying reader.

The [person drawer](../src/components/PersonDrawer.tsx) counts unique source IDs to keep the **Bronnen (N)** tab stable while records load. Each `SourceCardSkeleton` reserves at least 152 px. After four seconds the drawer shows the available records even if the request is still pending.

Fit the pedigree and its generation labels in the same paint. Aim for zero layout shift on initial fit and when opening Register. Keep the side-branch toggle at least 40 px high on phones and the recovery button at least 44 px high. The drawer and dossier accept numeric dates defensively. A present `gallery[].year` must be a string or the [validator](../scripts/probabilistic_validator.py) flags it as P2.

Resolve language from `?lang=`, saved preference, then Dutch. Keep desktop controls stable across translations and offer NL/EN in the sticky story reader bar. Update the document language. Resolve each localized field in order from requested language to generic text to alternate language to empty text. The fallback keeps a partial record readable. Release QA must still find missing translations, including SVG labels, dates, source captions, occupations and film controls.

## 2. Four tree views and multi-partner geometry

| View | Reading task | Layout |
|---|---|---|
| **Vertical Portrait-Card Kwartierstaat** · default | Recognize people and move back through generations | Root below ancestors. Cards about 186 × 178–186 px on a 22 px dot grid, 54 px branch band, 64 px circular portrait with a 3 px white rim, two-line name and rounded orthogonal links. |
| **Horizontal Pedigree** | Follow one path across generations | Root on the left. Compact 210 × 62 px cards in generation columns with Bézier links. |
| **16-generation Fan Chart** · *Waaier* | Compare depth and missing evidence across lines | Central medallion and a 228° fan with generation rings and four lineage quadrants. Sparse lines keep enough angle to remain visible. |
| **Descendants** · *Nazaten* | Read households and see which couple had which children | Earlier root above or to the left. Children in birth order, growing down or right. Use an earlier root when the selected person has no recorded descendants. |

Keep coordinates separate from drawing. A pure layout pass computes units, cells, links, couples, sibling brackets, generation levels and bounds. Measure each expanded footprint, including pills and rails, before separating neighboring subtrees. Use stable IDs for selection. On expansion, translate the camera by the change in the originating card's position so the card stays under the pointer.

The fan allocates angle by damped known-line counts, using exponents of 0.5 and 0.75. When both sides exist, constrain early splits to 24–76%. Refit labels at roughly 12% zoom steps, changing between radial and tangential text, abbreviating and finally suppressing unreadable labels. A 16-generation capacity says nothing about the depth of the three-generation demo.

### Read a relationship from its line and label

Draw separate cards without a heavy household wrapper. Every partner link carries its own status. Derive a marriage from evidence and keep former spouses separate from `spouseIds` in `formerSpouseIds`. A shared child alone establishes a co-parent relationship.

| Relationship | Connector and glyph | NL / EN badge |
|---|---|---|
| Current partner | Solid, with a neutral marker where marriage is undocumented | *partner* / *partner* |
| Documented current marriage | Solid with golden interlocking rings ⚭ | *gehuwd* / *married* |
| Documented divorce | Dashed terracotta connector and a distinct pill | **gescheiden** / **divorced** |

Use the same localized label on the card, in tooltips and in accessible text. Never infer divorce from widowhood or an absent date. The three foreground opacity levels are active lineage **1.0**, co-parent or current partner **0.88–0.92**, and former-partner context **0.74**. Unrelated background geometry recedes to **0.46**. Recompute emphasis on selection so an active former partner can be read at full contrast.

```text
Vertical Descendants, two documented relationships

 [former partner] - - gescheiden - - [selected person] ---- ⚭ gehuwd ---- [partner]
                  |                                     |
             met … / with …                        met … / with …
           +------+-------+                       +-----+------+
        [child]        [child]                 [child]      [child]
```

- **Vertical Descendants** places two partners on opposite flanks along one baseline. Anchor each child rail at its own couple connector. Group children by the recorded pair of parent IDs. Use *met …* or *with …* plus the visible partner's name. Keep a single-parent rail when the other parent is unknown or out of scope.
- **Horizontal Descendants** orders partners chronologically by documented relationship dates, using child chronology only as a layout hint. Preserve a deterministic tie-break for undated partners. Stack each group with its own rail so links never imply the wrong parent.
- **Pedigree** keeps the main line compact with expandable `+1 partner` and `+siblings` pills. Count only visible relatives. Use dashed half-sibling brackets only if the known parents differ.
- **Pedigree collapse** can put a person on several valid paths. Highlight all paths to the current root using path-aware traversal. Reverse direction in Descendants. Changing perspective via `meta.rootPresets` must select an authorized root and depth.

## 3. Verhalen / Stories and the reading room

The Timeline answers *when?* Period and branch filters intersect. An active branch filter excludes `core` stories. Only an untagged story inherits its first linked person’s branch. The paginated [Timeline](../src/components/TimelineView.tsx) localizes dates and layers its spine behind the event dots. The reading room answers *what would I like to read?* It can bring related events from several decades into one essay without changing the historical dates.

[Stories](../src/components/StoriesView.tsx) ranks the visible collection for **Featured** using source links, available illustrations, text length and linked people. The next three picks favor different themes. Assign each cover image once, then use an editorial type plate when no unused image remains. An explicit category takes precedence over bilingual keyword matching across six shelves.

| Theme | Editorial focus |
|---|---|
| War & Resistance | Events, testimony and the limits of surviving records |
| Origins & Migration | Household moves between places such as Haarlem, Delft and Zwolle |
| Art, Music & Science | Objects, works and documented contributions |
| Craft & Enterprise | Trades, workshops and changes across generations |
| Discoveries & Mysteries | Competing readings, unresolved identities and new leads |
| Life Portraits | A person's life reconstructed from linked events |

Use [FilterDropdown](../src/components/FilterDropdown.tsx) to combine theme, branch, period and evidence filters with text search. Sort by featured rank, oldest, newest or longest. Preserve filters and scroll position when the reader closes. The [chronicle](../src/components/SummaryView.tsx) filters chapters by branch, previews footnotes in a Portal and omits research questions missing evidence or a next step.

The Story Reader opens a quiet, book-like modal with a narrow serif reading column, clear heading, source credit and links to people. Keep the image caption and evidence distinct from the author's narration.

### RichStoryText

Parse structure before inline emphasis. Normalize line endings, collect headings, list items, blockquotes and paragraphs, then parse `**bold**` before `*italic*`. A bold phrase at a paragraph boundary can serve as an inline section heading. Split oversized prose at sentence boundaries while preserving quotations, abbreviations and emphasis. Render text as React nodes and keep raw HTML inert.

| Input fragment | Reader sees |
|---|---|
| `## Haarlem` | A section heading |
| `**Delft** in *beeld*` | **Delft** in *beeld* |
| `- Zwolle` | One semantic list item |
| `> Haarlem` | A block quotation |

In [RichStoryText](../src/components/RichStoryText.tsx), hover or focus a matched name to preview the person and click to open the record. Test adjacent marks, long paragraphs, missing translations and unmatched delimiters. Correct malformed markup during editing. No raw Markdown delimiters should remain visible in a published story. Verify quotations word for word against the cited record.

## 4. Archiefstukken · Rijksmuseum plate gallery and lightbox

A `curated` plate is an editorial selection. A `scan` is a verified source page promoted through a person or event link. Retain the tier across rebuilds. Keep orphan scans out of the catalog. See the [media gates](RESEARCH_MARATHON_PLAYBOOK.md) before promoting a new batch.

Reserve width and height or an aspect ratio before image decode, including for story covers and reader heroes. Measure cold loads in both languages against **`CLS <= 0.005`**. Mount each uncropped plate with `object-contain` on linen. Use two columns below 640 px, a single scrollable filter row, a year and a two-line title. Paginate in sets of 48. A filter change resets the page. Compute each facet's count with the other filters applied. Hand the lightbox the filtered sequence so Next cannot jump outside the selection.

The [registers](../src/components/ArtifactsView.tsx) keep search controls in place when switching from Gallery. Measure sticky headings before paint, reserve the source table with skeleton rows and format names with `personName(p, lang)`. The [lightbox](../src/components/ArtifactLightbox.tsx) reads localized callout text from the record. Its fallback dictionary contains six synthetic examples and twenty generic document labels.

### Keep the highlight on the evidence

Store each gold callout as `{ x, y, w, h }` in **0–100% of the actual image** from its top-left corner. Require positive dimensions, `x + w <= 100` and `y + h <= 100`. The example below frames a line a quarter of the way down a page.

```text
{ x: 10, y: 25, w: 40, h: 8 }

rendered image       800 × 1000 px
highlight origin      80 ×  250 px
highlight size       320 ×   80 px
target zoom          clamp(75 / max(40, 8), 1.85, 3.2) = 1.875
```

Place the image and overlay in the **same transformed wrapper**. Exclude the mat and letterboxing from the calculation. Pan to the box center, clamp the image edges and collapse the mobile details sheet. Verify alignment after resize, zoom and rotation.

The Compare control opens a related, authorized plate. Remove self-links, missing records and hidden branches from `compareIds`. Each artifact carries an explicit bilingual **Family relevance** block (`relevanceNl` / `relevanceEn`) explaining why the document matters to the family before the transcription drawer (`parsedTextNl` / `parsedTextEn`, automatically omitted when identical to the summary). Full-width slim-column register views (*Visuele archiefstukken* and *Volledig bronnenregister*) pair every row with a floating React Portal `HoverPreviewCard` thumbnail preview, and offer **Open holding institution** for the authoritative permalink alongside **Local archived copy** for the protected evidence sheet.

Use arrow keys, filmstrip and Escape alongside touch controls. At fit scale, a horizontal swipe over 48 px, faster than 1.5 seconds and wider than 1.2 times its vertical travel advances a plate. When zoomed, pan with one finger and anchor pinch zoom at the midpoint. Suppress synthetic clicks for 450 ms after a swipe, pinch or drag over 10 px. Trap focus in the dialog and restore it on close. Cancel stale PDF loads and release object URLs.

## 5. Kaart · MapLibre GL JS v6 cartography

[Places](../src/components/PlacesView.tsx) opens on the **3D globe** with a `3D | 2D` toggle for Mercator. A lightweight shared `<MapPreview />` SVG renders during lazy chunk loading and crossfades smoothly (`duration-500 motion-reduce:transition-none`) once the first WebGL frame draws (`map.once('render')`), preventing any blank flash. The local Natural Earth atlas supplies an offline-ready neutral parchment background. Set `VITE_MAP_STYLE_BASE` to a directory serving `/positron` and `/liberty` styles (for example `https://tiles.openfreemap.org/styles`) for vector tiles: [`App.tsx`](../src/App.tsx) preconnects and fetches the archival style in parallel via `preparePlacesStyle()` after full core is interactive, tints background/water to match parchment, and switches map labels dynamically between `name:nl` and `name:en`. Keep search terms and family labels local. Bind the Vite-emitted module worker before map construction.

On phones, arrange map controls in two rows clear of the Archivist launcher. Check that the era menu opens above both rows and every pill measures at least 40 × 40 px without horizontal scrolling. Show tree zoom controls only on Tree.

Origins and International filters use country and event data. A birthplace abroad can match both. Draw routes only between consecutive, visible stops named in a story. The drawer pre-indexes events by person in a `Map`, supports expandable location stories and links names to previews and records.

```ts
import maplibregl from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'

maplibregl.setWorkerUrl(workerUrl)
```

Verify `dist/assets/maplibre-gl-worker*.mjs` after building. On a style change, increment a generation counter and ignore obsolete load callbacks. Reattach sources and layers from the latest filtered data. Provide a searchable place list when WebGL or the style fails.

### A shared city grants no additional access

Suppose two branches each have material about Haarlem. A viewer with only `de-vries` access should get the corresponding Haarlem dossier even when the most prominent image belongs to `van-der-meer`.

1. On the Worker, intersect each record's scopes with `allowedTrees`. Derive place membership from authorized residents, excluding shared `core` links as a reason to join branches.
2. Select only permitted `histories[branchId]`, people, events, artifacts, photographs and hero images. A city name alone cannot authorize an image.
3. Within this result apply the branch and era filters. Recompute counts, cluster totals, colors, routes and hover text. The place dossier may offer other branches only within the viewer's grants.
4. Search inside a dossier narrows its list without rewriting the historical essay. Close the dossier when the place leaves the active result.

**Regression test** — Compare a restricted response to a fixture with the excluded branch physically removed. Counts, photos, captions, map routes, search suggestions and source links should agree. Inspect the network response as well as the visible markers.

## 6. Zekerheid · Confidence and structural integrity

The [validator](../scripts/probabilistic_validator.py) combines evidence and chronological plausibility in log-odds space. This is a reproducible Bayesian heuristic. Its bands describe the available evidence and cannot establish a relationship by themselves.

Resolve institutional URLs first. Otherwise unrelated records discovered through a single index can collapse into one repository group. Begin at `L₀ = 0.20` and weight the strongest evidence within each normalized repository domain.

| Source class | Verifiable link | Standard or unlinked |
|---|---:|---:|
| Primary archive | 3.10 | 2.40 |
| Family archive | 2.60 | 2.10 |
| Newspaper | 2.50 | 1.90 |
| Published genealogy | 1.75 | 1.25 |
| Monograph | 1.70 | 1.20 |

```text
C(domain) = max(weight) + min(0.70, 0.25 × (record_count − 1))
            sort domain contributions from strongest to weakest
L_sources = C1 + 0.65 × C2 + 0.35 × sum(C3 … Cn)
L         = 0.20 + adjusted L_sources + chronological adjustments
P         = 1 / (1 + exp(−L))
```

Repeated records from one institution earn diminishing credit. Check independence manually when several repositories copy one account. Apply annotation caps, evidence floors and final calibration. Secondary-only evidence for a deceased person tops out at 84. A direct family record for a living person gives a source contribution floor of 2.75. Keep the internal range at 35–99.

| Internal band | Zekerheid | Confidence | Reader explanation |
|---|---|---|---|
| 95–99 | **Zeer hoog** | Very high | Strong direct records and consistent dates |
| 85–94 | **Hoog** | High | Corroboration across records or contemporary accounts |
| 68–84 | **Gemiddeld** | Medium | Useful secondary support with primary verification pending |
| 35–67 | **Laag** | Low | Sparse evidence or an unresolved conflict |

Show the qualitative label, then expandable source counts, checks and caveats. Never show family readers decimal probabilities or percentage scores.

### Graph and date gates

Run three-color depth-first search on child-to-parent edges after merging. **White** means unseen, **gray** means on the active path and **black** means complete. Returning to gray is a cycle and blocks release. Returning to black can be legitimate pedigree collapse. Keep spouse edges out of this traversal.

| Severity | Examples | Operator action |
|---|---|---|
| P0 | Death before birth, father under 13 or over 85, mother under 13 or over 56, birth more than a year after paternal death or after maternal death, invalid coordinates or duplicate place ID | Stop and inspect the act, legal recognition, date precision and entity join. |
| P1 | Lifespan over 108 years, paternal ages 13–14 or 79–85, maternal age 13 or 53–56 | Review original evidence and record any justified exception. |
| P2 | Spouse birth years more than 38 years apart | Log once per pair and check for namesakes. |

Check implausible living flags against the privacy cutoff. Distinguish legal recognition from biological chronology. Require zero cycles and zero unreviewed P0/P1 findings. Review the report even when a command exits successfully.

## 7. Archivaris / Archivist

The assistant can answer *Which record supports this relationship?* Its answer must be traceable to material the signed-in viewer can open. Supply the selected person ID and language as context. Derive identity and tree grants from the session on the Worker. Revalidate every tool argument against the scoped dataset.

### Three retrieval paths

```text
                      question + selected person
                                  |
                   current membership and scope
                                  |
         +------------------------+-----------------------+
         |                        |                       |
  semantic vectors         lexical BM25             D1 FTS5 BM25
  visible entity IDs       FilteredArchive          scoped chunks
         |                        |                       |
         +---------- rank fusion -+                       |
                         |                                |
                         +----- evidence selection -------+
                                      |
                         tool results and citations
```

| Path | How it works | Why keep it |
|---|---|---|
| Semantic | The [index builder](../scripts/build_chat_search_index.py) requests 256-dimensional Matryoshka embeddings from `gemini-embedding-001`, normalizes and quantizes to int8. Load `/data/chat-vectors.bin` and `/data/chat-vectors-meta.json` internally as a matched pair. | Finds related wording across language and phrasing. Filter IDs before ranking. |
| Lexical | In-memory BM25 over the already scoped `FilteredArchive`, boosting exact names and selected-person context. | Preserves rare spellings, exact places and record terms. |
| Document | D1 FTS5 ranks permitted transcriptions of documents, books and approved audio excerpts. Join `archive_chunks_fts.rowid` to `archive_chunks.id` and bind `WHERE tree_scope IN (...)` before limiting. | Recovers a passage that never entered the biography. Keep full private transcripts out. |

The three-way design uses **Reciprocal Rank Fusion (RRF, k = 60)**. Each ranked list contributes `weight / (60 + rank)` to a matching evidence ID. This avoids comparing a cosine similarity directly with a BM25 score. In the starter search path, lexical and vector entity hits are fused while independently ranked FTS passages accompany them. To fuse all three lists numerically, map passages and entities to common evidence IDs first. Deduplicate citations and keep the precise passage locator.

The FTS migration creates an external-content table. Load approved chunks with one allowed scope per row, then populate or rebuild the FTS index after content changes. A comma-separated catalog scope is unsuitable for a single-value SQL `IN` test. Test a known phrase for an authorized and a denied viewer. Surface an unavailable index as a retrieval error. An empty result has a different meaning.

### Streaming, citations and history

Interleave server-sent events in conversation order. A tool call may split a paragraph into two text blocks.

| SSE event | UI action |
|---|---|
| `text_delta` | Append to the matching answer block. |
| `tool_start` | Insert a collapsible inline card and mark the operation in progress. |
| `tool_result` | Update that card with result count, elapsed time and scoped previews or an error. |
| `sources` | Bind numbered evidence markers to the authoritative source list. |
| `done` | Finish streaming, clear progress and finalize the turn. |

Render a marker such as `[1]` with a React Portal `HoverPreviewCard` so scroll containers cannot clip the preview. Show the thumbnail, custodian, reference and title on hover or focus. Tap or click through to the authorized person, artifact or source. Reject dangling references and unsafe URLs. Never let a model-supplied link bypass the scoped lookup. Responses also parse GFM pipe tables (`| col | col |`) safely around `[[person:id|Label]]` chips and replace raw `---` rules with clean vertical whitespace.

The runtime selector defaults to **Claude Sonnet 5.6** when Anthropic is configured, with 1-click switching to **Claude Opus 5.6**, **Gemini 3.1 Pro**, and **Gemini Flash** (voice default), plus **low**, **medium**, and **high** reasoning effort where supported. Present only configured choices. Store conversations in D1 `archivist_conversations` under the authenticated `user_email`. Enforce ownership on every read and change. Partition local caches by viewer email, clear them on logout and recheck earlier content when access narrows.

### Contributions and read aloud

Members can propose a correction in the [contribution form](../src/components/ContributionModal.tsx) or through the Archivist’s [`submit_archive_suggestion` write tool](../worker/chatTools.ts). Both paths create a review item in the [Contributions Inbox](../worker/contributions.ts). [Attachment handling](../src/components/chat/attachments.ts) supports multimodal photo and PDF uploads. The client resizes and compresses photos to JPEG and checks document size before upload. Submit only material approved for the selected provider.

For **Read aloud**, the [widget](../src/components/ArchivistWidget.tsx) sends the selected answer to [`POST /api/archivist/tts`](../worker/tts.ts). Gemini 2.5 Flash TTS uses `Charon` by default and the Worker returns WAV. Replay uses a client session audio cache. Keep this audio out of the service worker cache.

### Full-duplex Gemini Live voice

```text
mic -> 16 kHz PCM16 -> GET /api/archivist/voice-live -> Worker -> Gemini Live
ear <- 24 kHz PCM16 <- scheduled playback queue     <- Worker <- audio + captions
                                     scoped tool calls <-----> filtered archive
```

Use a WebSocket upgrade to the same origin. Authenticate the session and enforce **`Origin === url.origin`** before accepting the socket to prevent cross-site WebSocket hijacking (CSWSH). Reject a missing or foreign origin. Keep the provider credential on the Worker. Confirm client and server register the same route before enabling voice.

The reference model is `gemini-2.5-flash-native-audio-latest`. Stream microphone frames while playing output. Schedule the next buffer at the preceding buffer's end for gapless playback. On barge-in, stop queued output immediately and discard stale frames. Show live captions and a clear microphone state. The in-Worker tool bridge uses the same scoped graph and bound D1 queries as text chat. Release microphone tracks and audio nodes on disconnect.

Live voice transmits audio externally. Enable it only with permission. The [intake workflow](RESEARCH_MARATHON_PLAYBOOK.md) keeps private oral-history transcription local.

## 8. Four-tier portrait provenance

**Source** answers *Where is the photograph held?* **Basis** answers *Why is this particular sitter identified?* Record `sourceNl` / `sourceEn`, `basisNl` / `basisEn`, exact person ID, status and any year or citation. Require a real file and explicit evidence before setting `verified`.

| Tier | Evidence | Display decision |
|---|---|---|
| 1 | Published plate or archival caption checked against the scan, OCR or inventory | Verified portrait with citation |
| 2 | Signed memoir or explicitly labelled print from someone who knew the sitter | Verified portrait with inscription as basis |
| 3 | Approved self-supplied image or group image corroborated by family members | Verified after stripping EXIF and private filenames |
| 4 | Contextual inference, folder proximity or an uncaptioned vintage print | Treat as inferred. Quarantine the uncaptioned print in *Archiefstukken* with `person.portrait = null`. |

Use exactly two status values, `verified` and `inferred`. Missing provenance fails the portrait check. An inferred image under review gets an explicit pending-confirmation banner. An uncaptioned print carries *identiteit nog te bevestigen* / *identity pending confirmation* in the visible gallery summary.

```ts
const portrait = person.portrait && person.portraitProvenance?.status === 'verified'
  ? person.portrait
  : null
```

Apply this predicate to **Tree, Timeline, Stories and Films**, including title frames, duets and photo walls. Use an engraved monogram or a correctly captioned contextual image otherwise. Review a separate 4 × 6 portrait sheet at no more than 1,200 px wide. Match every face to its label and verify left/right positions on double plates. Follow the [portrait and film handbook](../skills/family-genealogy/references/photo-provenance-and-motion-films.md) for batch review.

## 9. Deterministic 60 fps documentary films

A film is a timed interpretation of the current authorized graph. A corrected date can flow into a new viewing without re-encoding a video library. Load the scoped scripts and audio manifest from `GET /api/archive/films` when playback is requested. Prefer a reviewed script, otherwise compose scenes from available evidence.

| Format | Target | Narrative arc |
|---|---|---|
| Person | 24–40 seconds, 4–6 scenes | Title and portrait credit → roots → milestones and deed → optional duet or literal quotation → legacy and sources |
| Branch | 70–100 seconds, 7–10 scenes | Opening century and scale → journey → verified portraits → primary record → turning points → present-day connection and credits |

Render each stage as a function of playback time. At 60 fps a frame has about 16.7 ms. Derive motion from elapsed time so a dropped frame or seek lands at the correct point. Alternate stage types, protect the opening and closing scenes and preload the next scene during playback.

| Stage | Motion and evidence |
|---|---|
| `TreeClimbStage` | Hold each step for 45%, glide for 55% and pull back over the final 12%. Solid links require proven relationships. |
| `JourneyMapStage` | Interpolate camera zoom between documented stops. Weight intro, dwell, flight and outro at 0.7, 1.0, 1.25 and 0.8. Draw screen-space routes and reveal the town on arrival. |
| `ArchivalStages` | Establish the whole plate, then push in 1.25–2.3×. Match at least two significant words before highlighting a clause. Use verified portraits in duets and quote only literal source text. |

### Voice is the master clock

Cast five ElevenLabs `eleven_v4` roles, two narrators, one historian and two quotation readers. Prepare approved NL and EN clips separately. Label synthetic readings of historical quotations. Normalize each clip to **−16 LUFS**, measure duration with `ffprobe` and store it in the manifest. Include normalized text, language, voice, model, settings and emphasis in the cache key.

- Follow `audio.currentTime`. Snap drift over 0.3 seconds and ease smaller differences by 12% per frame. Preload two clips ahead in a four-element pool and invalidate stale play promises after seeks.
- Duck the Web Audio score **14 dB** under speech with a 0.09 second attack and 0.5 second release. Offer immediate mute.
- Wait up to five seconds for a stalled clip, then continue on elapsed time. With no clips installed, use a **silent, caption-timed** version based on reading length. Keep captions in the selected language.
- Support play/pause, chapter skip, seek, speed, language and Escape. Under `prefers-reduced-motion: reduce`, replace flights and rolling text with static focal crops, instant text and soft crossfades. Preserve evidence, captions and navigation.

## 10. Five storage tiers and fail-closed access

| Tier | Responsibility | Boundary |
|---|---|---|
| 1 · Research | Reviewed findings and source references | Separate provisional leads from claims approved for publication. |
| 2 · Master | `data/familyArchive.json` and `config/archive-config.json` | Validate IDs, evidence and branch assignments together. |
| 3 · Delivery | D1 seed SQL, media permissions and optional search index | Treat generated files as sensitive and keep them outside the frontend bundle. |
| 4 · Runtime | D1 archive, configuration, users, search, chat and collaboration. KV sessions, challenges and rate limits. Optional private R2 media and attachments. | Check current membership before serving a scoped projection. |
| 5 · Preservation | Private OneDrive/SharePoint vault for raw scans, audio, transcripts and private notes | Verify hashes and enforce a decoded path of **≤ 360 characters** including tenant and library. |

### Two repositories keep family data out of the app build

**Repo 1** is this generic, anonymized kit. It owns the reusable React engine, Worker, migrations, methodology skill, tools and synthetic demo. **Repo 2** is the private family data repository. It owns the research waves, `data/familyArchive.json`, `config/archive-config.json` and private inputs for D1 seeding and R2 sync. Keep the raw archival vault separate from both repositories. Store credentials in a secret store.

```mermaid
flowchart TD
    Kit["Kit and synthetic demo"] --> Build["Generic app build"]
    Vault["Raw archival vault"] -->|Reviewed findings| Private["Private research, archive and config"]
    Private --> Seed["Validate and seed"]
    Vault -->|Approved derivatives| Sync["SHA-256 media sync"]
    Sync --> R["Optional private R2"]
    Seed --> D["D1 records, configuration and media permissions"]
    B[Browser] <--> W["Worker · run_worker_first"]
    Build --> W
    W --> L["Neutral login or invitation claim"]
    L --> M["Verified membership and current grants"]
    W <--> K["KV sessions and rate limits"]
    D --> F["Scoped SQL and filterArchiveForTrees()"]
    M --> F
    F --> P["Scoped /api/archive and Archivist tools"]
    P --> B
    M --> S{"Media path granted?"}
    D --> S
    S -->|yes| H["R2 first, then protected ASSETS"]
    R --> H
    S -->|no| N[403]
    H --> B
```

Apply [0005](../worker/migrations/0005_analytics_invites_contributions.sql) for activity, invites, contributions and attachments, then [0006](../worker/migrations/0006_archive_db_and_config.sql) for the archive, configuration and media permissions. Follow the [README](../README.md) for prerequisite migrations. Point [the seeder](../scripts/seed_archive_to_d1.py) at Repo 2 with `--archive` and `--config`. Use `--dry-run` to validate the SQL locally. The seeder recomputes fail-closed scopes by default. A full seed replaces archive rows, so reconcile approved live edits before reseeding and verify remote counts afterward.

[`public/.assetsignore`](../public/.assetsignore) excludes `data/archive.json` and `data/asset-scopes.json` from Workers Assets. Optional vector files remain available to internal Worker requests. Keep private inputs outside `src/` and `public/` because this ignore file only governs asset uploads.

### Optional R2 media and attachments

Apply [0007_r2_attachments.sql](../worker/migrations/0007_r2_attachments.sql) once after 0006. It adds `r2_key` while preserving existing D1 attachment rows. Enable the commented `r2_buckets` block in your deployment copy of [wrangler.jsonc.example](../wrangler.jsonc.example) and bind a private bucket as `MEDIA_BUCKET`. Use [`scripts/sync_media_to_r2.py`](../scripts/sync_media_to_r2.py) with `--bucket` and `--account-id` from isolated staging. The tool scans the `public/` tree beside `scripts/`, compares a per-destination SHA-256 diff manifest and uploads via SigV4, REST or Wrangler. Preview with `--dry-run`. After sync, use `--verify` to confirm zero missing keys and zero size mismatches before retiring fallback files.

After authentication and the fail-closed D1 path check, [mediaR2.ts](../worker/mediaR2.ts) tries R2 first and falls back to `ASSETS` for an absent object or unbound bucket. Test an authorized `HEAD` and `GET`, then replay the `ETag` in `If-None-Match` for `304` and request a byte `Range` for `206`. Repeat with a denied viewer. Neither a cached validator nor a partial request may bypass authorization.

[ContributionModal.tsx](../src/components/ContributionModal.tsx) and [chat attachments](../src/components/chat/attachments.ts) send multipart `FormData`. R2 stores up to **15 MB** per attachment with a key in D1. Without the binding, the Worker stores up to **1.8 MB** in D1 and rejects larger files. Keep member uploads in the review workflow.

### Runtime configuration and review

[The D1 archive adapter](../worker/archiveDb.ts) reads the site, branches, tree scopes and perspectives. The authenticated response includes the scoped configuration alongside the records. The [admin config API](../worker/index.ts) supports CRUD through `GET /api/admin/config` and `PUT /api/admin/config`. Read the current configuration first, edit the relevant section and submit the complete updated list when creating, changing or removing an entry. Read it back and check the new `archive_version`.

[Access Manager](../src/components/AccessManagerModal.tsx) has four tabs.

| Tab | Responsibility |
|---|---|
| Members | Assign roles, permitted trees and a default root. |
| Invites | Generate a [personal one-time WhatsApp link](../worker/invites.ts) and share it privately. The [claim view](../src/components/InviteClaimView.tsx) at `/uitnodiging/*` verifies Google or email sign-in. Test expired, revoked and already claimed links. |
| Contributions | Inspect the proposal and evidence. One-click `applyNow` invokes `applyContributionPatchToDb` for supported person edits. Check its result. Unsupported edits require manual review. |
| Activity | Review the D1 summary and event feed. |

### Compile before serving

The [storage handbook](../skills/family-genealogy/references/data-architecture-and-storage.md) describes the full compiler. A TypeScript cast cannot validate imported JSON. Normalize after the last merge, including scan promotion and film attachment. Use explicit exceptions for invalid data so optimized Python runs keep the checks.

| Entity | Minimum normalization |
|---|---|
| People and events | Arrays for spouses, children, sources, artifacts, events and event participants. Validate parent IDs and at least one source per person. |
| Artifacts | Arrays for `callouts`, `linkedPersonIds` and up to three valid `compareIds`. Check category, file, summary, archive credit and transcription fields. |
| Stories and places | Supply `yearLabel`, title, body, citation and linked IDs for stories. Validate place coordinates, branch histories and person, artifact and event arrays. |
| Sources and dossiers | Validate custodian, type, local paths and linked IDs. Remove missing previews and report unresolved links. |

Strip nulls recursively after normalization while preserving `false`, zero, empty strings and empty arrays. An omitted optional portrait has the same display outcome as a null portrait. Reject duplicate IDs, dangling links and unclassified physical files. Check the final serialized payload again after adding film and audio metadata.

### Request-by-request authorization

1. Serve a neutral `/login` with no branch slugs, surnames or counts. Verify an allowlisted email through Google OAuth or a six-digit Resend code. The handbook specifies a 15-minute code lifetime, five attempts, 30-second resend cooldown and uniform responses.
2. Use a signed `Secure`, `HttpOnly`, `SameSite=Lax` session cookie. Resolve live membership and revocations from D1 and any valid KV overlay. Reject unverified grants. A URL, cached root or chat request cannot expand `allowedTrees`.
3. Run [filterArchiveForTrees()](../worker/treeFilter.ts) before delivery. Prune relationships, nested events, presets, stories, source references, footnotes, anomalies, place histories, film scripts and audio. Recompute totals and root selection. Prefer an explicit output allowlist. Check every inherited field when spreading an object.
4. Revalidate `/api/archive` using `Cache-Control: private, no-cache, must-revalidate` and `Vary: Cookie`. Always deny external `/data/*` with **403**, including signed-in requests for vectors and the scope map.
5. For `/portraits/*`, `/photos/*`, `/artifacts/*`, `/documents/*`, `/sources/*`, `/places/*` and `/audio/*`, validate the decoded path. Require a nonempty entry in D1 `archive_asset_scopes` intersecting the viewer's grants. Missing, empty or disjoint scope means **403** for a signed-in restricted member. Keep permitted assets private and revalidated.

The [initial schema](../migrations/0001_init.sql) defaults to empty grants. Audit each media assignment against the intended access list. Test restricted and revoked members independently of administrators.

### Archive loading and cache boundaries

[App.tsx](../src/App.tsx) starts with the smallest graph needed for fast first paint and upgrades seamlessly in place. The [Worker](../worker/index.ts) checks current grants on every request, including deferred reads and conditional requests.

| Request | Scope and timing |
|---|---|
| `GET /api/auth/me` | Authoritative `no-store` session check returning viewer identity plus `scopeFingerprint` (computed across sorted grants, role, and default root) so client caches fail closed on any permission drift. |
| `GET /api/archive?mode=boot&lang=nl\|en` | Lightweight `boot-v1` cold-start payload (28-field / 56-arg SQLite `json_object`, metadata + core people only) fired in parallel with `mode=core` on cold tree loads so the fan/pedigree paints immediately. |
| `GET /api/archive?mode=core&lang=nl\|en` | Full scoped `core-v3` graph (event deltas `[id, patch]` + shared `verificationFactorDict` + summaries and reading metrics). Upgrades `boot-v1` in place without unmounting `<ArchiveShell>`, and persists to the fail-closed IndexedDB SWR cache ([`archiveCache.ts`](../src/utils/archiveCache.ts)) keyed by `(scopeFingerprint, lang)`. |
| `GET /api/archive/story/:id` | Load the story body and translations when `hasBody` indicates more text. Returns uniform **`404`** if missing or out of scope (even with `If-None-Match`). The reader reserves at least 65vh while waiting. |
| `GET /api/archive/artifact/:id` | Load transcription and OCR fields only for scans with `hasParsedText`. Returns uniform **`404`** if missing or out of scope. |
| `GET /api/archive/sources` | Load the full authorized register on demand. Add `?personId=<id>` to fetch a dossier’s sources (returning uniform **`404`** for a missing or out-of-scope person). |
| `GET /api/archive/films` | Load only permitted scripts and audio metadata when the [film player](../src/components/FilmPlayerModal.tsx) opens. The [branch catalog](../src/utils/branchFilmCatalog.ts) stays separate. |

[archiveDb.ts](../worker/archiveDb.ts) encodes inline events as IDs, `[id, patch]` deltas or complete records and uses a `<= 56`-argument SQLite `json_object()` for `boot-v1` (staying safely under SQLite's 100-argument function limit). [archiveHydrate.ts](../src/utils/archiveHydrate.ts) handles `boot-v1` (marking `deferred.fullCore: true`) alongside `core-v1`, `core-v2` and `core-v3`, applies event patches before deriving translated fields, expands `verificationFactorDict` indices and restores omitted empty lists and strings. In bilingual mode, `@nl` selects the Dutch field and `@@nl` represents literal `@nl`. On warm reloads, [`archiveCache.ts`](../src/utils/archiveCache.ts) paints the verified `(scopeFingerprint, lang)` `core-v3` snapshot immediately and revalidates conditionally via `If-None-Match` (`304`); any `no-store` header, malformed entry, scope mismatch, logout, or auth failure wipes IndexedDB immediately.

On the first language switch (gated until `!deferred.fullCore`), compare both `X-Archive-Version` and `X-Archive-Scope`. Only a match permits `mergeArchiveLanguage()` to add translations while retaining hydrated sources, films, story bodies and transcriptions. Otherwise replace the snapshot and its request maps. The static demo already has both languages. Switching in either direction makes zero API calls.

`refreshSeqRef` orders requests. A separate `refreshInFlightRef` counts overlapping refreshes so a language change waits for them to finish. An archive `401`, session-endpoint `403` (`/api/auth/me` or `/api/archive`), or `X-Archive-Scope` mismatch takes precedence even from an older request. `handleLogout()` awaits `POST /api/auth/logout` before clearing client state (surfacing a retry banner if the server call fails so a live session cookie is never left behind), broadcasts `'expired'` over `BroadcastChannel('family-archive-session')` to log out sibling tabs simultaneously, clears IndexedDB + Service Worker caches + local chat caches + telemetry (bounded to 1 second), and replaces history with `/login`. A `pagehide` handler hides frozen documents before BFCache entry and a persisted `pageshow` reloads to recheck access.

All sub-resource detail routes (`/api/archive/story/:id`, `/api/archive/artifact/:id`, `/api/archive/sources?personId=...`) fail closed before evaluating `If-None-Match`: a signed-in viewer receives a uniform **`404`** for both missing and out-of-scope records, even with a matching validator, preventing cross-branch existence probing. Only an authorized match can return `304`. In [`worker/treeFilter.ts`](../worker/treeFilter.ts), `sanitizeEvent` strips out-of-scope `personIds`, `artifactId`, and `sourceIds` on both person-inline and top-level events, prunes out-of-scope `parentIds`, and filters partial-scope `footnotes`, `books`, and `audioInterviews`.

Within the **128 MB** Worker budget, bound the ETag cache to 32 entries and the response cache to two bodies totaling 4 MiB. Separate validators by mode, language, archive version, sorted grants, role and preferred root, using **`ACL_PAYLOAD_REV = 'r2'`** so cache keys rotate whenever scope or payload semantics change. Internal consumers call `getScopedArchiveDatasetFromDb` to avoid allocating a serialized response and cache entry. [BM25 search](../worker/chatSearch.ts) keeps normalized documents in a `WeakMap` keyed by the scoped archive so unused datasets can be collected. Config changes and applied corrections bump the version.

[Vite](../vite.config.ts) splits lazy views (letting Rollup split icons and D3 organically per chunk). Skip speculative downloads on slow connections or with Data Saver. Idle-prefetch Command Search and Timeline on confirmed 4G, and warm `PlacesView` (plus its optional public vector style) only after `core-v3` finishes booting. For a stale chunk after deployment, [main.tsx](../src/main.tsx) handles `vite:preloadError` with one online reload per tab session, guarded by `sessionStorage`.

### Public shell and offline navigation

The [manifest](../public/manifest.webmanifest), [neutral icons](../public/icons/icon-maskable-512.png), [PWA helpers](../src/utils/pwa.ts) and [install banner](../src/components/PwaInstallBanner.tsx) support installation. Match public shell paths exactly with `PUBLIC_PWA_ASSET_MIMES`. Check the expected non-HTML MIME type for shell assets and `/assets/*` so an unknown icon or stale bundle cannot cache the SPA fallback. Serve `/sw.js` with `no-cache, must-revalidate` and `nosniff`.

The [service worker](../public/sw.js) caches only public bundles, neutral icons, the manifest (`family-archive-shell-v2`), and a separate bounded LRU cache (`family-archive-map-v1`, max 120 entries, serialized writes) strictly for unauthenticated CORS OpenFreeMap `/styles/`, `/sprites/`, `/fonts/`, and `/planet/` responses. Keep HTML, APIs, login, invites, data and private media out of Cache Storage. On network rejection for an app or person-page navigation, return a self-contained bilingual NL/EN `503` page with `no-store`, a restrictive CSP and zero private data. Preserve HTTP responses, including redirects, `401` and `500`. Logout sends `CLEAR_CACHES` to purge both shell and map caches. Test offline navigation after viewing a private dossier.

### Activity telemetry

[Client telemetry](../src/utils/telemetry.ts) batches events to `POST /api/telemetry/event`. [Worker telemetry](../worker/telemetry.ts) records them in D1 `activity_log` and provides `GET /api/admin/activity`. This path works independently of PostHog. Only after authenticated login does the client run `import('posthog-js')` when `POSTHOG_KEY` is configured. Select the destination using `POSTHOG_HOST`. Review identity fields and autocapture before enabling external analytics. Logout resets the client identity.

### Living-person boundary

Keep exact `birthDate` only for authorized dynamic age calculation. Recompute on the client and account for leap days and infant ages. A reader who receives the date can inspect it, even when only age is displayed. Limit access accordingly. Treat uncertain modern living status conservatively.

Keep living-person `notes`, speeches, private chats, oral-history originals and transcripts, street addresses, postal codes, personal emails, phones and sensitive identifiers exclusively in the private vault. Never copy notes into biography fields. Sign-in emails belong to the separate authentication store. Inspect captions, filenames, EXIF, source sheets, search chunks, cached vectors and physical assets as well as the main graph.

### Acceptance pass

Test both languages at 390 × 844 and 1440 × 900. Exercise the four tree views, a two-partner family, the reader, timeline, shared city, comparison lightbox, drawer, full dossier, citations and reduced-motion film. Verify keyboard and touch paths, no console errors and no hidden data in responses. Run the [live security probes](../README.md) with anonymous, restricted and revoked sessions before sharing access.

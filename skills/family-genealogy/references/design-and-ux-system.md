# Museum-Grade Bilingual Design System, Visualization Architecture & Security

This handbook codifies the reusable visual design language, multi-view genealogy visualization architecture, source-grounded exploration UX, privacy/authorization model, and embedded AI archivist patterns proven in production. The guiding principle is **one permission-scoped family graph, multiple ways to explore it, and progressively disclosed primary evidence**.

---

## 1. Museum Editorial Design Language

### Aesthetic & Visual Hierarchy
- **Reference tone:** Calm archival museum book inspired by Rijksmuseum catalogues and classic Dutch book typography. Zero garish gradients, zero emoji icons in UI chrome, generous whitespace, and warm ink shadows (`rgba(28, 26, 23, 0.06–0.10)`) rather than cold neutral grey.
- **Typography:**
  - **Editorial serif (`Newsreader`):** Page titles, person names, dates/years, pull-quotes, and historical place essays. Keep titles at weight `400` so scale and whitespace—not heavy bolding—carry the hierarchy.
  - **Clean geometric sans (`Inter`):** Navigation, filters, tables, metadata, badges, and interactive controls. Standardize on a **global 3-token UI label scale** (`12px` primary control/meta label, `11px` compact micro-badge, `14px` body/list label; always **`16px` minimum** on mobile inputs to prevent iOS Safari auto-zoom).
  - **Display serif (`Cormorant Garamond`):** Engraved monograms (when no verified portrait exists) and large documentary film numerals.
- **Surface & Ink Tokens (Single Source of Truth):**
  - Store all surface, ink, and branch colors in **one shared token module** consumed by CSS, D3/SVG trees, MapLibre layers, and Canvas/DOM film stages so branch hues never drift across views.
  - Core surfaces: Warm parchment canvas `#F9F8F4` | Elevated paper cards `#FFFFFF` | Museum linen mat `#F3EFE6` | Hairline border `#E8E5DC` / `#EAE5DA`.
  - Core inks: Primary ink `#1C1A17` | Secondary ink `#5C5850`.
  - **WCAG AA Contrast Guardrail:** Muted metadata shades like `#8C867B` (~3.4:1 on `#F9F8F4`) and `#7B756A` (~4.3:1) fail AA for small (`< 14px`) text. Darken small body/meta labels on parchment to `≥ 4.5:1` (e.g. `#666056` or `#5C5850`) and reserve lighter warm greys for non-essential dividers or large display text.
- **Per-Branch Color System:**
  - Use muted archival inks strictly as semantic accents (small dots, map markers, card top bands, pale tints), never as garish full-bleed backgrounds. Active UI pills stay warm beige or primary ink.
  - Example 5-branch palette:
    - Paternal primary: Warm bronze `#9D7753`
    - Paternal maternal: Archival sage `#5E8663`
    - Maternal paternal: Slate blue `#4E7494`
    - Maternal maternal: Rose-ochre `#A5636E`
    - Partner / secondary family: Deep teal `#3B7A82`
    - Fallback for unclassified records: neutral `unassigned` (`#7A7469`) — never silently coerce unknown branches into a real family branch.

---

## 2. Tree Visualization Architecture

Combine three layout engines with two orientations to deliver four complementary views over the same graph. Each view answers a distinct user question:

| View | Primary User Need | Geometry & Visual Implementation |
|---|---|---|
| **Vertical Portrait-Card Kwartierstaat** *(Default Pedigree)* | Recognize faces, feel family warmth, and read generations top-to-bottom | Root at bottom, ancestors ascending above. `186 × 178–186px` vertical cards on a subtle dot-grid parchment canvas (`radial-gradient(#D9D3C7 1px, transparent 1px)` at `22px` pitch). Soft branch-tinted header band (`54px`), centered `64px` circular portrait with `3px` white ring + subtle bottom-right play badge (`▶`), serif name (max 2 lines), lifespan / live dynamic age, italic birthplace, and rounded orthogonal connectors. |
| **Horizontal Pedigree** | Trace a specific ancestral line rapidly across many generations | Root at left, ancestors extending rightward. Compact `210 × 62px` cards, smooth Bézier connectors, and aligned generation columns. |
| **16-Generation Fan Chart (Waaier)** | Grasp overall breadth, depth, and research completeness at a glance | `228°` radial fan with concentric generation rings, central portrait medallion, and 4 lineage-based color quadrants. Defaults to 16 generations (configurable up to 17 on desktop or via archive metadata); pedigree defaults to 4 generations. |
| **Descendants (Nazaten)** | Explore how an earlier progenitor's family branched out over centuries | Children ordered by birth year, growing downward or rightward. Partners grouped alongside each person with stacked cards for multiple marriages/relationships. |

### Core Geometry & Interaction Patterns
1. **Separate Layout from Rendering:** Compute all positions, edges, couple connectors, sibling brackets, generation bands, and bounding boxes in a pure layout module (`buildTreeLayout()` returning `units`, `cells`, `links`, `couples`, `brackets`, `generationLevels`, `bounds`). React stays a thin declarative renderer.
2. **Account for Actual Occupied Footprints:** D3 tidy-tree separation must measure actual card dimensions, expanded sibling clusters, stacked partner cards, and divorce pills—never assume fixed node width.
3. **Proportional Fan-Chart Wedge Allocation:** Allocate radial wedge angle from recursive known ancestral-line counts using dampening exponents (`0.5` and `0.75`), while preserving a `24%–76%` minimum/maximum split across the first two levels when both parents exist. This keeps deep, asymmetrically researched branches legible instead of crushing them into 1-degree slivers.
4. **Adaptive Zoom-Aware Typography:** Dynamically switch fan labels between radial and tangential orientation, progressively abbreviate given names, suppress unreadable micro-labels below threshold, and recalculate label fitting in ~`12%` zoom increments to avoid per-frame layout thrash.
5. **Cycle-Aware Lineage Highlighting (Pedigree Collapse):** Use cycle-aware DFS to highlight *every* valid ancestral path from the selected person to the root (handling repeated ancestors / *kwartierherhaling*). Descendant mode reverses the traversal; partner relationships provide a fallback. Dim unrelated branches while keeping the selected lineage visible—even extending past the current generation cap.
6. **Collateral Relatives & Relationship Semantics:**
   - **On-demand expansion:** Render sibling and additional-children counts as compact pills. Expanding reveals bracket-connected cards while **pinning the originating card's screen coordinates** so the camera never jumps disorientingly.
   - **Half-siblings:** Draw dashed sibling brackets *only* when recorded parents demonstrably differ—never guess from missing data.
   - **Partner status:** Distinguish marriages with interlocking golden rings (`⚭`, `#C39B5A`), co-parents with a neutral marker, and divorces/former partners with dashed connectors + explicit `gescheiden` / `divorced` pills.
7. **Data-Driven Perspective Switching (`meta.rootPresets`):**
   - Supply localized perspective presets (label, `rootId`, preferred view mode, default generation depth) from archive metadata rather than hardcoding people in frontend code.
   - Allow promoting *any* person to root in one click. When Descendants mode is opened on a leaf/young person with sparse descendants, proactively suggest earlier progenitors as one-click pivots.

---

## 3. Source-Grounded Exploration UX

Every screen progressively discloses evidence from quick glance to full primary-source inspection:

| Surface | Purpose | Implementation Pattern |
|---|---|---|
| **Tree Hover Popover** | Identify a node without losing spatial context | `90ms` mouse-only delay, `304px` card showing portrait, relation to root, lifespan, verification badge, and top 2 prioritized sources. |
| **Source Hover Popover** | Inspect documentary proof inline | `120ms` delay, `340px` card with document scan thumbnail, archival reference, and embedded PDF preview; also supports keyboard focus. |
| **Person Drawer** | Investigate a person while keeping the tree visible | Desktop: `430px` inset panel (`16px` outer margin). Mobile: full-screen overlay. Contains biography, relatives, photo gallery, events, sources, qualitative *Zekerheid* card, and quick pivot/film actions. |
| **Person Full Page (`/persoon/<id>`)** | Read and share a standalone dossier | Canonical `/persoon/<id>` (accepting `/person/<id>` alias). Synced via `history.replaceState` + document `<title>`. Desktop: main editorial article + `320px` metadata sidebar; Mobile: single-column flow. Long timelines group by decade while keeping major life events uncollapsed. |

### Popover & Media Lifecycle Invariants
- Render popovers via React Portals, measure with `ResizeObserver`, try preferred placement sides, clamp inside viewport bounds, and fall back to pointer coordinates.
- Disable hover popovers on touch/narrow viewports to prevent sticky-tap traps.
- Always attach an `AbortController` to PDF/preview fetches and call `URL.revokeObjectURL()` on unmount or target change.

### Rijksmuseum-Grade Artifact Plate Gallery, Uniform Filters & Sticky Registers
- **Uniform `FilterDropdown` Across All Tabs:** Use one consistent, archival-styled `FilterDropdown` component across Tree, Artifacts, Timeline, Stories, Map, and Registers so filter ergonomics, keyboard navigation, and active-count pills feel cohesive everywhere.
- **Sticky + Sortable Registers:** Tabular archival registers (people, events, sources, artifacts) use sticky column headers (`position: sticky; top: 0`) paired with deterministic multi-column sorting (name, year, branch, verification tier) for effortless scanning of thousands of records.
- **Gallery (`ArtifactsView`):**
  - Display primary scans uncropped inside a warm linen mat (`aspect-[4/3.6] bg-[#F3EFE6]`) with `object-contain`, generous inner padding, and a soft print drop shadow.
  - Always use **2 columns on `< 640px`** (never 3 cramped columns), a single horizontally scrollable category chip row on mobile, year pill, and 2-line clamped serif title.
  - Keep large archives fast with `content-visibility: auto` and 48-item pagination. Bind the page counter to the active filter key so changing filters resets to page 1 without a `useEffect` cascade.
  - **Cross-filtered facet counts:** Compute each facet's count by applying all *other* active filters so currently selected options never disappear. Pass the *filtered* list into the lightbox so next/previous navigation matches what the user sees.
  - **Visual `scanHighlights` framing (`<HighlightedScanImage>`) & PDF page-1 thumbnails:** For multi-deed folios and printed scans carrying normalized `scanHighlights` (box area `<= 0.45`, generated via Apple Vision ANE OCR on printed scans or VLM on handwritten folios), render through `<HighlightedScanImage>` framing the initial viewport around `scanHighlights[0]` with an interactive toggle to show/hide highlight overlays so entries hidden in the bottom third of a two-page spread appear immediately. Display non-blank PDF page-1 JPEG thumbnails (`public/documents/thumbs/`, `<= 800 px`, EXIF-stripped, inheriting parent-PDF ACLs) in dossier cards and source hover popovers.
- **Full-Screen Lightbox (`ArtifactLightbox`):**
  - Open **image-first** on `< 1024px` (`showSidebar = window.innerWidth >= 1024`); desktop shows a `390px` details sidebar, mobile shows a `76dvh` rounded-top (`rounded-t-3xl`) bottom sheet with `48px` drag-down-to-close on the sheet header.
  - Size the plate stage with CSS container queries (`100cqh` / `100cqw`) so the scan always fits cleanly above its caption.
  - **Interactive Golden Callouts:** Store callout bounding boxes in percentage coordinates inside the *same* transformed wrapper as the image so highlights remain pixel-aligned at any zoom. Clicking a callout smoothly zooms to `clamp(75 / max(w, h), 1.85, 3.2)`, pans using rendered image dimensions, and auto-closes the mobile sheet so it never obscures the highlighted region.
  - **Touch, Zoom & Click Suppression:** Support `<`/`>` buttons, `ArrowLeft`/`ArrowRight`/`Escape` keys, bottom thumbnail filmstrip, single-finger pan when zoomed, two-finger pinch zoom (anchored to finger midpoint, with bounded pan), and swipe navigation (`> 48px`, `|dx| > 1.2 * |dy|`, `< 1.5s`). Whenever drag exceeds `10px`, or a pinch/swipe occurs, set `suppressClickUntil = now + 450ms` so the browser's synthesized click never accidentally toggles zoom.
  - **Wheel & Accessibility:** Attach wheel-zoom with a native `{ passive: false }` listener (React's synthetic `onWheel` is passive and ignores `preventDefault()`), and give the lightbox proper `role="dialog"`, `aria-modal="true"`, focus trap, and focus restoration on close.

### Timeline & Stories View (Cover Deduplication & Editorial Fallback Plates)
- Combine Period and Branch filters with **AND** logic; a story matches if its own branch *or* any linked person's branch matches. Keep period/era boundaries identical across Timeline and Map via shared config.
- **1-to-1 Story Cover Deduplication + Editorial Typographic Fallback Plates:** Track assigned cover URLs across the rendered story grid so **no two story cards recycle the same photograph**. When all candidate visuals are already claimed (or no verified photo exists), render a composed **editorial typographic fallback plate** (warm linen ground, subtle hairline frame, branch ink accent, serif date/monogram) rather than duplicating another story's image.
- Resolve card visuals through a deterministic 6-tier fallback chain, always paired with a truthful caption:
  1. Linked primary scan or artifact thumbnail
  2. Verified (`status === 'verified'`) portrait of a linked person
  3. Historical place photograph matched by explicit **`placeId`** (never fragile substring matching)
  4. Another artifact linked to an involved person
  5. Place photograph linked to an involved person
  6. Branch setting image (captioned with the actual place/subject, never mislabelled with a bare branch name)

### MapLibre GL JS v6 + OpenFreeMap WebGL Cartography (3D Globe & Prose Hover-Linking)
- **3D Globe Default + Origins vs. International Stories Filter + Prose Person Hover-Linking:**
  - Default the interactive map to **3D Globe projection** (with clean zoom transition to regional flat detail) so overseas, colonial, and cross-border migrations read naturally at global scale.
  - Provide a dedicated **Origins vs. International Stories** filter separating core ancestral hometowns from international career/migration/wartime stories.
  - Enable **prose person hover-linking** inside bilingual place essays so hovering or tapping a relative's name previews their card and jumps directly to their dossier without losing map context.
- **Zero-Key Vector Setup:**
  - Bind Vite's emitted module worker explicitly before instantiating any map:
    ```ts
    import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
    maplibregl.setWorkerUrl(maplibreWorkerUrl);
    ```
  - Use free, zero-API-key **OpenFreeMap** vector styles (`https://tiles.openfreemap.org/styles/positron` with a subtle warm sepia canvas filter for *Archival* mode; `https://tiles.openfreemap.org/styles/liberty` for *Topographic* mode) with verified `['Noto Sans Bold']` glyphs. Add `<link rel="preconnect" href="https://tiles.openfreemap.org" crossorigin>` and a **bounded public-only Service Worker tile cache** (caching only public OpenFreeMap vector tiles/glyphs, **never** any authenticated private family data!) for instant 3D Globe rendering. Avoid anonymous raster tile hosts.
  - Sum per-place record counts inside clusters via MapLibre `clusterProperties`.
- **Safe Style Switching:** Increment a `styleGen` ref on every `setStyle()` call, ignore stale `style.load` callbacks from earlier generations, reattach idempotent sources/layers from a `latestDataRef` (never stale closure state), and handle `error` events so `mapReady` never deadlocks if a tile style request fails.
- **Preventing Cross-Branch Leaks on Shared Places (Critical!):**
  When two family branches share a major city (e.g., Amsterdam or The Hague), naive place records leak Branch B's stories, photos, and counts into a Branch A viewer's map. Prevent this systematically:
  1. Store branch-scoped data in the schema (`histories[branchId]`, and tag every place event, artifact, and hero image with `branchIds[]`).
  2. Derive place branch membership from residents' branches, excluding any shared modern "core" household node so it doesn't artificially merge unrelated ancestral towns.
  3. Scope marker counts, marker colors, hover summaries, hero images, artifacts, and people lists to the active branch filter—offering an explicit `"+N from other branches"` toggle only when the viewer is authorized for those branches.
  4. Never synthesize a branch summary from a *search-filtered* people list (typing in the drawer's search box must not rewrite the place essay).
  5. Close the Place Detail drawer automatically if the active place leaves the current filter, and always enforce branch authorization on the server first.
- **Mobile & Fallback:** Frame national overview cleanly (`zoom ~6.05` on `< 640px`), expose branch/style/route/era controls on mobile, open Place Detail as a draggable bottom sheet (`top-14 inset-x-0 bottom-0`) sharing the lightbox's drag-to-close component, and provide a searchable place-list fallback if WebGL initialization fails.

### Qualitative *Zekerheid* (Confidence) Cards
Compute deterministic Bayesian posterior scores (`0–100`) under the hood, but **never display false-precision percentages** (`98.4%`) on person cards. Map scores to 4 clear qualitative tiers:

| Internal Score | NL Label | EN Label | Color Token | Category Bar |
|---|---|---|---|---:|
| `≥ 95` | **Zeer hoog** | **Very high** | `#2E6254` (deep archival green) | `96%` |
| `85–94` | **Hoog** | **High** | `#3B7A82` (teal) | `78%` |
| `68–84` | **Gemiddeld** | **Medium** | `#9E783B` (warm ochre) | `55%` |
| `< 68` | **Laag** | **Low** | `#A0523D` (muted terracotta) | `28%` |

- Title the expandable card **`Zekerheid`** / **`Confidence`** (avoid intimidating jargon like *Probabilistische zekerheid*).
- Clicking expands the plain-language assessment summary, passed/failed verification factors (primary civil/church acts, independent archive corroboration, biological/chronological sanity), and explicit caveats (e.g., legal recognition, patronymic ambiguity). Pair with distinct verification badges separating primary evidence, family records, probable compilations, and unresolved links.

### Supporting Exploration Surfaces & Master Family Essays
- **Command Search (`Cmd/Ctrl+K`):** Autofocus modal with `Escape` dismissal returning bounded results grouped by People, Artifacts, Places, and Stories.
- **Editorial Chronicle (`SummaryView`) & Master Family Essays:** Chaptered narrative overview with sticky horizontal chapter pills on mobile, fixed left chapter rail + `660px` reading column on desktop, searchable source collections, and an explicit **Research Gaps** section. Author long-form **Master Family Essays** (`~1,200` words, structured with `### Heading` sections, zero em dashes, zero raw `**` markdown leaks, zero duplicate covers, and explicit multi-branch `"core"` scope safety when spanning multiple branches). Provide an **inline `NL | EN` language toggle** directly inside the `StoryReader` top bar so readers can switch languages mid-essay without leaving the story.

---

## 4. Bilingual Architecture, Defensive React & Responsive Invariants

### Bilingual (`NL` / `EN`) Architecture
- A root `LanguageProvider` owns `lang`, `setLang`, `toggleLang`, and `t(nl, en)`, synchronizing `<html lang={lang}>`.
- Resolution order: URL query param (`?lang=`) → `localStorage` → default (`nl`).
- Data field helper `pickLang(obj, baseKey, lang)` resolves: requested localized field (`summaryEn`/`summaryNl`) → generic field (`summary`) → alternate language → `""`.
- Centralize all UI labels, event types, categories, branch names, and tree tooltips in shared dictionaries so no hardcoded untranslated strings leak into SVG or canvas layers.

### Defensive React Patterns
- **Null-safe collections & primitive coercion everywhere:** Always guard optional arrays (`(person.events ?? []).map(...)`, `Array.isArray(val)`) because partial or branch-filtered archives legitimately omit empty arrays. Coerce union fields like `gallery[].year` defensively (`String(year ?? '')`, e.g., `photoYear()`) before calling `.split()` so a numeric year can never crash a gallery modal, and wrap the root tree in an `AppErrorBoundary` with a `>= 44px` touch-friendly reload button.
- **O(1) lookups:** Precompute `useMemo(() => new Map(people.map(p => [p.id, p])), [people])` rather than linear `.find()` inside render loops.
- **Deduplication & cleanup:** Deduplicate merged people/sources/events via `Set`/`Map`, filter dangling IDs after branch filtering with `.filter(Boolean)`, and cancel in-flight fetches with `AbortController`.
- **URL Sanitization (`safeHref`):** Restrict clickable links (especially in AI-generated responses or external citations) to root-relative paths (`/persoon/...`, `/sources/...`) or verified `https://` URLs, rejecting `javascript:`, `data:`, and control characters.

### Mobile (`360–390px`), Desktop (`1440px`), PWA Install, Perceived Speed & Hidden Mac Visual QA Gate
- **CLS `<= 0.004` & Font Discipline:** Reserve explicit aspect-ratio / height boxes (`h-60 sm:h-72`, fixed Story Reader hero frames, stable desktop `NL ↔ EN` header widths, `0.000` Register/Pedigree CLS) on every image and card so lazy decoding and `NL ↔ EN` or tab switches cause virtually zero layout shift (`CLS <= 0.004`); drop unused font italics, include real `Newsreader 600` (avoiding faux-bold), and configure measured fallback font metrics.
- **Hidden Mac Visual QA Gate Lessons (Mandatory Before Deploy — `360×800` Android + `390×844` iPhone + `1440×900` Desktop):**
  - Run automated off-screen real-browser smoke tests on **`360×800` Android**, **`390×844` iPhone**, and **`1440×900` Desktop** opening real `PersonDrawer` / `PersonFullPage` views across featured photo galleries (catching numeric-field runtime crashes that static TypeScript misses).
  - Verify **`100% >= 40×40px` mobile tap targets** across 3D Globe map pills, Pedigree side-branches buttons (`min-h-10`), Stories, and Registers, with **safe clearance from the floating AI-archivist orb on `360×800` Android** so bottom controls never collide.
  - Scope tree zoom controls strictly to `activeTab === 'tree'` so they never float over other tabs.
- **Network-Aware Prefetch:** Guard chunk prefetching against `navigator.connection.saveData` / `2g`; idle-prefetch only tiny high-frequency chunks (`CommandSearch`, `TimelineView`) on `4g`, hover/focus-prefetch secondary views, and **never** prefetch heavy map/geo bundles (`vendor-maplibre`, `vendor-geo`).
- **PWA Mobile Install UX, `vite:preloadError` & Zero-Private-Data Offline `503` SW:**
  - Ship a complete `manifest.webmanifest` (`display: "standalone"`, `dir`, `categories`, `display_override`, `prefer_related_applications: false`) with mobile install guidance.
  - Register a single `sessionStorage`-guarded `vite:preloadError` reload handler in `main.tsx` so long-lived open PWA tabs recover cleanly across deployments.
  - Serve `/sw.js` with `Cache-Control: no-cache, must-revalidate` and `X-Content-Type-Options: nosniff`. On network rejection only (never intercepting HTTP `401`/`302`/`500`), return a self-contained inline bilingual `NL`/`EN` **`503` offline page** with strict CSP, `Cache-Control: no-store`, and **zero cached private family data**.

| Element | Mobile (`360–390px`) | Desktop (`1440px`) |
|---|---|---|
| **Header & Switchers** | Compact brand switcher + single `NL`/`EN` toggle (`< sm`); move About into Profile menu. View-mode switchers sit on a dedicated second row (`top-[58px]`) so they never collide with account emails. | Segmented `NL \| EN` toggle (`sm+`). View-mode switchers lift to `xl:top-4` only when wide enough to clear long emails. |
| **Navigation & Tree Controls** | Centered, horizontally scrollable nav bar; compact tree controls on a second row above nav. | Bottom-left floating navigation; independent bottom-right tree controls. |
| **Tree Camera Framing** | Minimum initial scale `0.60`, prioritizing root visibility. | Minimum initial scale `0.72`, reserving `446px` horizontal inset when Person Drawer is open. |
| **Person Pills** | Always single-line: `inline-flex max-w-full items-center gap-2` with `<PersonAvatar />` + `<span className="truncate whitespace-nowrap">` — never 2-line clipped chips. | Same single-line invariant. |
| **Inputs & Overlays** | Minimum `16px` font size on inputs (prevents iOS Safari auto-zoom); full-screen Person Drawer & `100dvh` AI assistant. | `430px` Person Drawer; floating `440px` AI panel (expandable to `540px`). |

---

## 5. Living-Person Privacy & Tree-Scoped Auth (Cloudflare Workers)

### Living-Person Web Rules
- Retain `birthDate` for living relatives *only* to compute live age dynamically (`formatDynamicAge`) without baking stale ages into static JSON.
- **Never** publish private speeches, funeral cards containing living home addresses or phone numbers, chat excerpts/group names, internal research notes on living people, or sensitive remarks to the web app. Keep raw private family material exclusively in the personal encrypted vault/OneDrive.

### Neutral Branded Auth & Fail-Closed Proxy Architecture
```text
Neutral /login (zero family names or branch data exposed)
    ├── Google OAuth 2.0 + PKCE (verified email + allowlisted membership)
    └── Resend Email Code (6-digit code, 15m TTL, 5 attempts, resend cooldown, uniform response)
                 ↓
    Signed Session Cookie (Secure, HttpOnly, SameSite=Lax)
                 ↓
    Live Membership Lookup → allowedTrees[] (D1 primary + KV fallback overlay)
                 ├── /api/archive  → filterArchiveForTrees() (strips unauthorized nodes, edges, presets, stats)
                 ├── /portraits/*, /photos/*, /artifacts/*, /places/*, /sources/*, /documents/*
                 │                 → fail-closed asset-scopes.json check (403 on missing/unmatched)
                 └── /api/chat     → permission-scoped graph + D1 FTS5 retrieval
```

- **Neutral Login Screen:** `/login` uses generic archival branding and never leaks surnames, branch titles, or counts before authentication. Archive titles and `rootPresets` load only from the authenticated payload.
- **Graph-Wide Filtering (`filterArchiveForTrees`):** Filter people by `allowedTrees`, then prune dependent stories, artifacts, places, and **dangling relationship IDs** (parents/spouses/children outside permitted trees), scope `rootPresets`, recalculate summary counts, and explicitly strip any inherited metadata fields rather than blindly object-spreading unfiltered parent objects.
- **Fail-Closed Private Asset Proxy:** Block direct `/data/*` access outright. For non-admin sessions, every protected asset path must exist in `asset-scopes.json` with a non-empty intersection against the viewer's `allowedTrees`; missing or empty mappings return `403`.
- **WhatsApp Personal Invite Links:** Admins generate personalized, tree-scoped invite links (pre-bound to `allowedTrees` and `default_root_id`) formatted for direct 1-tap WhatsApp sharing, pairing frictionless family onboarding with strict allowlist enforcement.
- **D1 Quota Resilience:** Store memberships and source indexes in D1, backed by a KV overlay + protected admin roster so logins and permission updates survive D1 free-tier read/write limits.
- **Post-Deploy Verification:** Always assert live HTTP codes after deploy: `200` on `/login`, and `302`/`401` (unauthenticated) on `/`, `/api/archive`, `/portraits/*`, `/places/*`, `/sources/*`, and `/assets/*`.

---

## 6. Embedded AI Family Archivist Widget

Embed an archive-grounded conversational assistant that respects the exact same `allowedTrees` boundary and makes every retrieval step transparent:

| Capability | Proven Engineering Pattern |
|---|---|
| **Context Awareness** | Pass `selectedPersonId`, `lang`, viewer identity, and server-verified `allowedTrees` with each query. |
| **Chat History** | Persist per-user conversations in D1 (e.g., last 30 threads, 60 messages/thread). Partition any browser `localStorage` cache **by authenticated viewer ID** so shared devices never leak threads across accounts. |
| **Voice I/O & Gemini TTS Read-Aloud** | Use browser `SpeechRecognition` with automatic fallback to `MediaRecorder` + server transcription. Provide natural bilingual **Gemini TTS read-aloud** via authenticated `POST /api/chat/tts` (with spoken-text markdown/citation cleanup and browser speech synthesis fallback) plus optional hands-free follow-up listening. Request shorter, natural phrasing in voice mode. |
| **Visible Tool-Call Steps (SSE)** | Stream Server-Sent Events showing real server-orchestrated retrieval stages (running → completed, hit counts, elapsed ms) in a collapsible trace above the answer. |
| **Strict Archive Grounding** | 1. Search permission-filtered compiled family graph (boosting exact name hits and `selectedPersonId`).<br>2. Query scoped D1 FTS5 document/transcript chunks ranked by BM25 (top ~7 chunks).<br>3. Rank linked stories, places, artifacts, and dossiers.<br>4. Cap assembled context (~22,000 chars) and return up to 8 deduplicated evidence chips. Surface FTS5 errors explicitly rather than silently reporting zero matches. |
| **In-App Deep-Link Tokens** | Emit structured tokens in assistant answers (validated through `safeHref()`) that open the referenced person, artifact, or story film directly inside the app. |
| **AI Archivist Write Tool & Admin Approval Inbox (1-Click Live D1 Apply)** | Allow authenticated family members (via chat tool call or contribution modal, supporting up to **15 MB** R2 photo/PDF uploads) to propose factual corrections, stories, or photos into a moderated D1 inbox. Verify `personId` against `archive_people` (`tree_scope === treeScope \|\| 'core'`) at **both** submission and live D1 apply; never persist status `'applied'` if the D1 patch fails; give admins a **1-click live D1 apply** workflow with full audit logging. |

---

## 7. Production & Mobile UX Hardening Patterns (Pass 9)

Real mobile user testing exposes subtle edge cases that desktop QA misses. Enforce these five production hardening patterns across frontend and Worker:

1. **2-Pass Kinship & Biological-Timeline Homonym Disambiguation:** Never auto-link a name in prose via naive middle-name truncation (which falsely links a modern living namesake to a 19th-century ancestor!). Run a shared 2-pass resolver across `RichStoryText` and `PlacesView` that weights kinship proximity and biological-timeline overlap (`birthYear`/`deathYear` vs. story/place era) before creating any entity link, paired with a DB-level homonym regression audit in CI.
2. **Durable Background AI Archivist Runs on Serverless Workers:** Keep long multi-step AI archivist queries alive even if a mobile browser backgrounds or disconnects: run the agent loop inside `ctx.waitUntil(...)`, write a D1 `status`/`updatedAt` heartbeat every **`10 s`**, expire stale runs via a **`50 s` CAS (compare-and-swap)** guard, auto-resume via client polling on reconnect, and perform an **immutable viewer-scoped local cache teardown** on account switch so no chat state ever leaks across users.
3. **Deterministic Markdown + Inline Entity/Citation Tokenization:** Parse narrative prose through a deterministic tokenizer emitting compact multi-citation badges (`[1, 2]`) with **zero leaked `**`** markdown markers, **zero out-of-range raw brackets**, and **in-place portaled source previews** working identically on mobile tap and desktop hover.
4. **Mobile PWA Ergonomics & Warm Rendering:**
   - Set `interactive-widget=resizes-content` in the viewport meta tag and pin chat/modal headers via `visualViewport` so the mobile soft keyboard never pushes headers off-screen; guard IME/dictation input with a monotonic `submitGeneration` counter so voice/IME commits never double-send.
   - Portal all `FilterDropdown` menus to `document.body` (eliminating overflow-clipping inside scroll containers) and unify mobile filtering into a single **`48px` mobile filter bar + `MobileFilterSheet`**.
   - Wrap heavy tab switches in `useTransition` and preserve **warm WebGL reuse** for the 3D Globe so returning to the Map tab is instant.
   - Listen for Service Worker `controllerchange` to auto-refresh cleanly after deploys, and trigger conditional `ETag` resume revalidation when a backgrounded PWA returns to the foreground.
5. **Living-Person Privacy Guard Consistency:** Route every place-linking surface (biography scenes, maps, and galleries) through **one canonical `safeLinkedPlaces` filter** so living-person address/location exclusions can never drift between views.

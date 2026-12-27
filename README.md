# Family Genealogy Archive Kit

Open the tree at **Lucas van der Meer**, follow a branch to Haarlem, Delft or Zwolle, then open the record behind a story. This kit gives families a way to explore their history and researchers a way to show what supports each claim.

## What this kit gives you

- A museum-grade **NL / EN** genealogy web application with four tree views, a timeline, a reading room, a plate gallery, a map and documentary films.
- **Familie Van der Meer & De Vries**, a 100% synthetic demo with 12 fictional people in three generations. The default root is `demo-root`.
- A [six-file AI skill](skills/family-genealogy/SKILL.md) with five handbooks for research, preservation, validation, design and engineering.
- Reusable Python tools for confidence checks, Worker packaging and optional semantic indexing for **Archivaris / Archivist**.

Start with the demo. Keep original scans, interviews, private notes and credentials out of this public starter.

## Repository map

```text
family-genealogy-archive-kit/
|-- skills/family-genealogy/
|   |-- SKILL.md                 Seven-phase workflow
|   `-- references/              Five specialist handbooks
|-- docs/                        Architecture guide and research playbook
|-- src/                         React UI, types and synthetic master data
|-- worker/                      Authentication, tree filtering and Archivist
|   `-- migrations/              Search and conversation schemas
|-- migrations/                  D1 membership, audit and source catalog
|-- scripts/                     Validation, packaging and vector indexing
|-- public/                      Demo media and generated Worker data
|-- .env.example                 Variable names for a private installation
`-- wrangler.jsonc.example       Worker, assets, D1 and KV bindings
```

## 5-minute quickstart (local demo mode)

Use a recent Node.js LTS with npm and Git. Set `KIT_REPOSITORY_URL` to the clone URL of this repository or your fork. If you already have the checkout, start with the second command from its root.

```sh
git clone "$KIT_REPOSITORY_URL" family-genealogy-archive-kit && cd family-genealogy-archive-kit
npm install && npm run dev
```

Open the local URL printed by Vite. The synthetic archive should load immediately **without backend secrets**. Select Lucas, switch from NL to EN and try another tree layout. Explore the three towns on the map. Stop Vite with Ctrl+C when finished.

If Vite reports a missing entry or dataset, check that the checkout includes `src/main.tsx`, `src/types/genealogy.ts` and `src/data/familyArchive.json`. Restore missing files from the complete starter before continuing. Cloudflare credentials cannot fix an incomplete frontend checkout.

| Local demo | Private installation |
|---|---|
| Browse the bundled family, navigate relationships, inspect sample stories and plates, switch languages and play caption-timed scenes. | The Cloudflare Worker controls membership, per-tree JSON and private media. D1 stores the member roster, audit trail, source catalog, search chunks and conversations. KV supports sessions and email codes. |
| Map tiles require connectivity. The demo needs no AI provider account. | Email login requires Resend. Google login is optional. Grounded chat, semantic search and live voice require their respective providers and indexes. |

**Keep Vite on synthetic data.** Its static file server does not enforce the Worker's access checks. Never publish `dist/` or `public/` as an ordinary static site with private material.

Verify the TypeScript and production build from the repository root.

```sh
npx tsc --noEmit && npm run build
```

Check for the emitted `dist/assets/maplibre-gl-worker*.mjs` module. A successful build alone cannot verify access controls or the content of an archive.

## Running the AI skill on your own family

Copy the **entire** `skills/family-genealogy/` directory, keeping the five references beside `SKILL.md`. For a client that reads the shared skill directory, install it once with the following commands. Use an empty destination or review any existing installation before updating it.

```sh
mkdir -p "$HOME/.agents/skills"
cp -R skills/family-genealogy "$HOME/.agents/skills/"
```

For Claude Code, Codex or Antigravity you can also place the folder in the client's configured workspace skills directory. For example, use `.claude/skills/family-genealogy/` for a Claude Code project or `.agents/skills/family-genealogy/` for a workspace that discovers shared skills. Reopen the session and confirm the skill appears under its declared name, `family-genealogy`. You can also point the agent directly to the [entrypoint](skills/family-genealogy/SKILL.md).

Try a dry run with this instruction.

> Read the family-genealogy skill and the Phase 0 handbook. Use only the synthetic demo. Make a clue table for demo-root. Separate supported facts, open questions and vault-only material. Cite the source ID for every supported claim. Do not query external archives.

### The seven phases

| Phase | Work | Ready to advance when… |
|---|---|---|
| 0 · Intake | Hash and deduplicate private dossiers, OCR scans and transcribe oral history locally with Whisper. | Every item has a review state and page or timestamp references. |
| 1 · Seed | Extract civil acts, household cards and marriage enclosures deterministically. | Initial relationships have independent identifiers. |
| 2 · Research | Run focused waves of sibling, witness, regional and offline handwriting research. | Each wave leaves cited proposals, exclusions and a resumable cursor. |
| 3 · Preserve | Resolve discovery hits to the original holding institution, archive copies and inspect scans visually. | Every published scan passes four media gates and unresolved links are disclosed. |
| 4 · Compile | Normalize the graph, remove private content, check ancestry cycles and review qualitative confidence. | References resolve and no P0/P1 anomaly awaits review. |
| 5 · Present | Build bilingual views, verify portrait identities and compose person and branch films. | The same evidence and permissions hold across NL and EN, mobile and desktop. |
| 6 · Deliver | Sync the private OneDrive vault and deploy the tree-scoped Worker. | Hashes match and anonymous, restricted and revoked access tests pass. |

The [research marathon playbook](docs/RESEARCH_MARATHON_PLAYBOOK.md) gives the operating sequence. The skill describes a full research project. Its project-specific harvesters, master compiler, media review and vault automation are workflows to supply in your private workspace. The three reusable scripts below cover specific steps.

## Customizing for your own family

Work in a **private fork**. Keep the public demo reproducible. Use Python 3.10 or later for the scripts and run them from the repository root.

1. **Define access before importing people.** Align `src/types/genealogy.ts`, [Worker filtering](worker/treeFilter.ts) and the [scope emitter](scripts/emit_worker_data.py). The demo has four grantable tree scopes, `van-der-meer`, `de-vries`, `bakker` and `jansen`. The shared `core` branch has special handling. Review its records individually. Keep the default root and every perspective preset inside the viewer's grants.
2. **Replace the master.** Build a sanitized `src/data/familyArchive.json` with stable IDs, relationships, bilingual fields, sources and linked media. Normalize arrays and check every reference. Keep living-person notes out of biographies. Retain exact `birthDate` only for authorized dynamic age calculation. The [data handbook](skills/family-genealogy/references/data-architecture-and-storage.md) describes the schema gates.
3. **Validate and package.** Review the master before emission and the Worker payload after film and audio metadata have been attached.

```sh
python3 scripts/probabilistic_validator.py --archive src/data/familyArchive.json
python3 scripts/emit_worker_data.py
python3 scripts/probabilistic_validator.py --archive public/data/archive.json
```

The [validator](scripts/probabilistic_validator.py) reports evidence and chronology findings. Review them explicitly. The emitter produces `public/data/archive.json` and `public/data/asset-scopes.json`. To generate a D1 source catalog seed as well, run `python3 scripts/emit_worker_data.py --emit-d1-sql research/seed-sources.sql`. Keep that generated SQL private.

Keep the demo assets available in a clean clone. The starter's `data/` ignore rule can hide new files in both `src/data/` and `public/data/`. Verify the synthetic inputs are included in the release and regenerate private deployment outputs in a trusted build environment.

**Before using private data**, replace any all-scope fallback for unknown branches, filenames or unlinked assets with an explicit classification or a build error. Check every physical file under the protected prefixes, including files no longer referenced by JSON. Verify that neither the master nor private film scripts are embedded in the browser JavaScript bundle. Inspect ignored data paths when preparing a clean deployment checkout.

### Optional semantic search

The [index builder](scripts/build_chat_search_index.py) reads the emitted archive. Count candidate documents without calling a provider first.

```sh
python3 scripts/build_chat_search_index.py --dry-run
```

Review what would leave the private workspace. Only after approving that material for external embedding, supply `GEMINI_API_KEY` securely to the local process and run the build.

```sh
python3 scripts/build_chat_search_index.py
```

Keep the 256-dimensional int8 `public/data/chat-vectors.bin` and `public/data/chat-vectors-meta.json` together. Rebuild both after changing records or grants. They are private Worker inputs. D1 full-text search uses a separate import of approved text chunks. The vector builder does not populate that table.

## Private deployment (Cloudflare Workers + D1 + KV + OneDrive vault)

Use a fresh private environment with an authenticated Wrangler CLI. The commands below target **remote** resources. Replace the example hostname and mailbox with ones you control. Never commit credentials, private exports or a populated local configuration.

### 1. Configure the Worker and create storage

Start from the [Wrangler template](wrangler.jsonc.example) only when you have no existing configuration to preserve. Otherwise compare and merge the template into your private config.

```sh
cp wrangler.jsonc.example wrangler.jsonc
npx wrangler d1 create family-archive
npx wrangler kv namespace create AUTH_KV
```

Replace `REPLACE_WITH_YOUR_D1_ID` and `REPLACE_WITH_YOUR_KV_ID` in the matching bindings. Keep D1 bound as `DB`, KV as `AUTH_KV` and `./dist` as `ASSETS` with **`run_worker_first: true`**. Configure the custom domain in place of `stamboom.example.com`, the archive title, a verified Resend sender and reply-to. Check every enabled route and fallback membership before deployment.

### 2. Initialize D1

Review the [initial schema](migrations/0001_init.sql) first. Its `allowed_trees` column defaults to `'[]'` (least privilege — zero branch access until explicitly granted), so specify grants on every insert. Changing a creation script does not change an existing table.

**Run the following sequence on a fresh database.** Migration `0003` drops and recreates the chunk and FTS tables. Back up existing data and plan a reindex before any repeat. The two migration directories are applied explicitly.

```sh
npx wrangler d1 execute family-archive --remote --file=migrations/0001_init.sql
npx wrangler d1 execute family-archive --remote --file=worker/migrations/0003_archivist_fts_schema.sql
npx wrangler d1 execute family-archive --remote --file=worker/migrations/0004_archivist_chat_history.sql
```

If you generated and reviewed the optional source seed, apply it with `npx wrangler d1 execute family-archive --remote --file=research/seed-sources.sql`. For full-text search, load permitted excerpts into `archive_chunks` with one tree scope per row. Rebuild the external-content index with `INSERT INTO archive_chunks_fts(archive_chunks_fts) VALUES('rebuild')` after loading. Verify a known phrase under two different grants.

### 3. Seed the first administrator

Replace `archief@example.com` with your own verified sign-in mailbox before running this example. The example grants all four **demo** scopes to one administrator and chooses `demo-root`. Adapt both for a different dataset. A plain insert stops on a duplicate mailbox.

```sh
npx wrangler d1 execute family-archive --remote --command="$(cat <<'SQL'
INSERT INTO users
  (email, name, greeting, relation, role, allowed_trees, default_root_id, added_at, updated_at)
VALUES
  ('archief@example.com', 'Archivaris', 'Welkom', '', 'admin',
   '["van-der-meer","de-vries","bakker","jansen"]', 'demo-root',
   datetime('now'), datetime('now'));
SQL
)"
npx wrangler d1 execute family-archive --remote \
  --command="SELECT role, allowed_trees, default_root_id FROM users WHERE role='admin'"
```

Confirm the intended grants and root. Keep a second, restricted **member** for testing. Review Worker bootstrap and recovery settings so they cannot reintroduce an unintended account.

### 4. Set secrets and login options

Use the [environment template](.env.example) as a list of variable names. Supply values through the Wrangler prompts. Use a fresh high-entropy session secret. Keep provider credentials out of frontend variables and shell history.

```sh
npx wrangler secret put SESSION_SECRET
npx wrangler secret put RESEND_API_KEY
npx wrangler secret put ANTHROPIC_API_KEY
npx wrangler secret put GEMINI_API_KEY
```

The first two support session signing and email codes. Configure the AI providers you enable. For optional Google OAuth, register the callback `https://stamboom.example.com/api/auth/google/callback` on your own hostname. Remove the template's `GOOGLE_CLIENT_ID` entry from `vars` before using a secret of the same name. The Worker also requires the client secret for the code exchange.

```sh
npx wrangler secret put GOOGLE_CLIENT_ID
npx wrangler secret put GOOGLE_CLIENT_SECRET
```

### 5. Preserve, build and deploy

Keep raw scans, OCR sidecars, recordings, full transcripts, speeches, chats and private living-person notes in a private OneDrive or SharePoint vault. Calculate **decoded paths including tenant and library before writing** and keep them at or below **360 characters**. Verify SHA-256 after sync. Share only reviewed, scoped web derivatives.

Recheck the generated archive, asset inventory and browser bundle. Review the access code independently. Test the screens in both languages at 390 × 844 and 1440 × 900. With all required inputs present, build and deploy.

```sh
npx tsc --noEmit && npm run build && npx wrangler deploy
```

### 6. Probe the live boundary

Use the deployed hostname. The loop prints status codes without following redirects or displaying bodies.

```sh
base=https://stamboom.example.com
for path in /login / /api/archive /data/archive.json /data/asset-scopes.json \
  /data/chat-vectors.bin /data/chat-vectors-meta.json \
  /portraits/probe /photos/probe /artifacts/probe \
  /documents/probe /sources/probe /places/probe /audio/probe
do
  curl -sS --max-time 10 -o /dev/null -w "%{http_code} $path\\n" "$base$path"
done
```

- [ ] Anonymous `/login` returns **200** with neutral branding. `/` redirects **302** to `/login`. Anonymous `/api/archive` and protected assets return **401** or a login redirect for page navigation. Repeat with actual deployed asset paths.
- [ ] External `/data/*` returns **403** even after signing in. Check the archive, scope map and both vector files.
- [ ] A restricted member receives **200** and `Cache-Control: no-store` on `/api/archive`. Check the root, relationships, source list, shared cities, stories, films, search results and citations for unauthorized information.
- [ ] An authorized file opens. A disallowed, missing-scope or empty-scope file returns **403** for that member. Test all protected prefixes and any alternate deployment hostname.
- [ ] After revocation, the old session cannot recover data. A second account cannot see the previous viewer's Archivist conversations.

Keep access closed if any check fails. Fix the data, permissions or routing, rebuild and repeat the affected probes.

## Deep guides

- [Architecture and visual guide](docs/ARCHITECTURE_AND_VISUAL_GUIDE.md) covers tree geometry, evidence, films, AI and the Worker boundary.
- [Research marathon playbook](docs/RESEARCH_MARATHON_PLAYBOOK.md) takes a question from intake to a reviewed, locally archived source.
- [Family genealogy skill](skills/family-genealogy/SKILL.md) connects the seven phases to the five reference handbooks.

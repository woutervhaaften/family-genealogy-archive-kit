/**
 * Hybrid Retrieval Engine for the AI Family Archivist:
 *   1. Dense Semantic Vector Search (256-dim int8-quantized `gemini-embedding-001`)
 *   2. In-Memory BM25 Lexical Search (over `filterArchiveForTrees` entities)
 *   3. Cloudflare D1 FTS5 BM25 Search (over 428 transcribed PDFs, books & audio)
 *   4. Reciprocal Rank Fusion (RRF, k = 60)
 *
 * SECURITY INVARIANT:
 *   Every single retrieval path is strictly pre-filtered against `filteredArchive`
 *   (produced by `filterArchiveForTrees(master, viewer.allowedTrees)`) and
 *   `WHERE c.tree_scope IN (...)` on D1. Unauthorized branches are NEVER scored or returned.
 */

import type { TreeScope } from './treeFilter';
import type {
  ArchiveArtifact,
  ArchiveChapter,
  ArchivePdfDossier,
  ArchivePerson,
  ArchivePlace,
  ArchiveStory,
  ChatWorkerEnv,
  FilteredArchive,
  VectorEntityKind,
  VectorIndexLoaded,
  VectorIndexMeta,
} from './chatTypes';

// Cache ONLY resolved immutable bundle data (NEVER share an in-flight Promise across requests!)
let cachedVectorIndex: VectorIndexLoaded | null = null;
let vectorLoadFailedAt = 0;

const EMBED_MODEL = 'gemini-embedding-001';
const EMBED_DIMS = 256;
const RRF_K = 60;

const STOP_WORDS = new Set([
  'wat', 'wie', 'waar', 'hoe', 'wanneer', 'waarom', 'vertel', 'mij', 'ons', 'onze', 'over',
  'het', 'een', 'van', 'voor', 'met', 'naar', 'uit', 'zijn', 'was', 'waren', 'heeft', 'hebben',
  'alles', 'meer', 'kun', 'kan', 'archivaris', 'archivist', 'familie', 'stamboom', 'the', 'and',
  'about', 'tell', 'what', 'who', 'where', 'when', 'how', 'our', 'family', 'this', 'that',
  'there', 'staat', 'zitten', 'precies', 'gebeurde', 'ging', 'deze', 'mijn', 'haar', 'hem',
  'geschiedenis', 'verhaal', 'story', 'history', 'info', 'informatie', 'ook', 'maar', 'nog',
  'wel', 'niet', 'geen', 'bij', 'aan', 'tot', 'door', 'onder', 'tussen', 'from', 'with',
  'into', 'were', 'been', 'have', 'does', 'did',
]);

export function normalizeText(raw: string): string {
  return raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function tokenizeQuery(raw: string, maxTokens = 12): string[] {
  const norm = normalizeText(raw);
  if (!norm) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const w of norm.split(' ')) {
    if (w.length < 2) continue;
    if (STOP_WORDS.has(w)) continue;
    if (w.length === 2 && !/^(an|bo|ed|jo|pa|ma|de|te)$/.test(w)) continue;
    if (!seen.has(w)) {
      seen.add(w);
      out.push(w);
      if (out.length >= maxTokens) break;
    }
  }
  return out;
}

/**
 * Load the static quantized vector index from `env.ASSETS` (protected from direct
 * external access by the Worker's `/data/` 403 guard with `run_worker_first: true`).
 */
export async function loadVectorIndex(
  env: ChatWorkerEnv,
  origin: string,
): Promise<VectorIndexLoaded | null> {
  if (cachedVectorIndex) return cachedVectorIndex;
  // Brief negative cache (60s) if asset files are absent in a local dev setup
  if (vectorLoadFailedAt && Date.now() - vectorLoadFailedAt < 60_000) return null;

  try {
    const [metaRes, binRes] = await Promise.all([
      env.ASSETS.fetch(new Request(`${origin}/data/chat-vectors-meta.json`)),
      env.ASSETS.fetch(new Request(`${origin}/data/chat-vectors.bin`)),
    ]);
    if (!metaRes.ok || !binRes.ok) {
      vectorLoadFailedAt = Date.now();
      return null;
    }
    const meta = (await metaRes.json()) as VectorIndexMeta;
    const ab = await binRes.arrayBuffer();
    const matrix = new Int8Array(ab);

    if (
      !meta ||
      !Array.isArray(meta.items) ||
      meta.dims !== EMBED_DIMS ||
      meta.items.length !== meta.count ||
      matrix.byteLength !== meta.count * meta.dims
    ) {
      console.error('Vector index integrity check failed', {
        count: meta?.count,
        itemsLen: meta?.items?.length,
        dims: meta?.dims,
        bytes: matrix.byteLength,
      });
      vectorLoadFailedAt = Date.now();
      return null;
    }

    const loaded: VectorIndexLoaded = { meta, matrix };
    cachedVectorIndex = loaded;
    return loaded;
  } catch (err) {
    console.error('loadVectorIndex non-fatal warning:', err);
    vectorLoadFailedAt = Date.now();
    return null;
  }
}

/**
 * Embed a search query with `gemini-embedding-001` (256d MRL, `RETRIEVAL_QUERY`),
 * and L2-normalize to unit length so dot product with int8 vectors equals cosine similarity.
 */
export async function embedQuery(
  env: ChatWorkerEnv,
  query: string,
): Promise<Float32Array | null> {
  if (!env.GEMINI_API_KEY) return null;
  const trimmed = query.trim().slice(0, 800);
  if (!trimmed) return null;

  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${EMBED_MODEL}:embedContent`,
      {
        method: 'POST',
        headers: {
          'x-goog-api-key': env.GEMINI_API_KEY,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          model: `models/${EMBED_MODEL}`,
          content: { parts: [{ text: trimmed }] },
          taskType: 'RETRIEVAL_QUERY',
          outputDimensionality: EMBED_DIMS,
        }),
        signal: AbortSignal.timeout(3500),
      },
    );
    if (!res.ok) return null;
    const json = (await res.json()) as { embedding?: { values?: number[] } };
    const vals = json.embedding?.values;
    if (!Array.isArray(vals) || vals.length !== EMBED_DIMS) return null;

    let normSq = 0;
    for (let i = 0; i < EMBED_DIMS; i++) {
      const v = vals[i]!;
      normSq += v * v;
    }
    const invNorm = normSq > 0 ? 1 / Math.sqrt(normSq) : 1;
    const out = new Float32Array(EMBED_DIMS);
    for (let i = 0; i < EMBED_DIMS; i++) {
      // Scale by 1/127 so dot product with int8[-127..127] directly yields cosine in [-1, 1]
      out[i] = (vals[i]! * invNorm) / 127;
    }
    return out;
  } catch {
    return null;
  }
}

export interface AllowedEntitySets {
  p: Set<string>;
  s: Set<string>;
  l: Set<string>;
  a: Set<string>;
  c: Set<string>;
  d: Set<string>;
  peopleById: Map<string, ArchivePerson>;
  storiesById: Map<string, ArchiveStory>;
  placesById: Map<string, ArchivePlace>;
  artifactsById: Map<string, ArchiveArtifact>;
  chaptersById: Map<string, ArchiveChapter>;
  pdfsById: Map<string, ArchivePdfDossier>;
}

export function buildAllowedSets(filtered: FilteredArchive): AllowedEntitySets {
  const peopleById = new Map<string, ArchivePerson>();
  const p = new Set<string>();
  for (const item of filtered.people || []) {
    if (item?.id) {
      p.add(item.id);
      peopleById.set(item.id, item);
    }
  }

  const storiesById = new Map<string, ArchiveStory>();
  const s = new Set<string>();
  for (const item of filtered.stories || []) {
    if (item?.id) {
      s.add(item.id);
      storiesById.set(item.id, item);
    }
  }

  const placesById = new Map<string, ArchivePlace>();
  const l = new Set<string>();
  for (const item of filtered.places || []) {
    if (item?.id) {
      l.add(item.id);
      placesById.set(item.id, item);
    }
  }

  const artifactsById = new Map<string, ArchiveArtifact>();
  const a = new Set<string>();
  for (const item of filtered.artifacts || []) {
    if (item?.id) {
      a.add(item.id);
      artifactsById.set(item.id, item);
    }
  }

  const chaptersById = new Map<string, ArchiveChapter>();
  const c = new Set<string>();
  for (const item of filtered.chapters || []) {
    if (item?.id) {
      c.add(item.id);
      chaptersById.set(item.id, item);
    }
  }

  const pdfsById = new Map<string, ArchivePdfDossier>();
  const d = new Set<string>();
  for (const item of filtered.pdfDossiers || []) {
    if (item?.id) {
      d.add(item.id);
      pdfsById.set(item.id, item);
    }
  }

  return {
    p,
    s,
    l,
    a,
    c,
    d,
    peopleById,
    storiesById,
    placesById,
    artifactsById,
    chaptersById,
    pdfsById,
  };
}

export interface VectorHit {
  key: string; // `${kind}:${id}`
  kind: VectorEntityKind;
  id: string;
  score: number;
}

/**
 * Exact cosine scan over int8 matrix, strictly pre-filtered by `allowedSets`.
 */
export function vectorSearchAllowed(
  index: VectorIndexLoaded,
  queryVec: Float32Array,
  allowed: AllowedEntitySets,
  allowedKinds: Set<VectorEntityKind> | null,
  topK = 30,
): VectorHit[] {
  const { items } = index.meta;
  const matrix = index.matrix;
  const dims = index.meta.dims;
  const results: VectorHit[] = [];

  for (let i = 0; i < items.length; i++) {
    const item = items[i]!;
    if (allowedKinds && !allowedKinds.has(item.k)) continue;
    // STRICT BRANCH ISOLATION GATE: only score entities present in the user's filteredArchive!
    if (!allowed[item.k].has(item.id)) continue;

    const offset = i * dims;
    let dot = 0;
    for (let j = 0; j < dims; j++) {
      dot += queryVec[j]! * matrix[offset + j]!;
    }
    if (dot > 0.25) {
      results.push({
        key: `${item.k}:${item.id}`,
        kind: item.k,
        id: item.id,
        score: dot,
      });
    }
  }

  results.sort((a, b) => b.score - a.score);
  return results.slice(0, topK);
}

export interface Bm25Hit {
  key: string;
  kind: VectorEntityKind;
  id: string;
  score: number;
}

/**
 * In-memory BM25 lexical scorer over `filteredArchive` entities with title/name field boosting.
 */
export function bm25SearchArchive(
  filtered: FilteredArchive,
  query: string,
  allowedKinds: Set<VectorEntityKind> | null,
  topK = 30,
  activePersonId?: string | null,
): Bm25Hit[] {
  const normQ = normalizeText(query);
  const tokens = tokenizeQuery(query, 12);
  if (tokens.length === 0) return [];

  interface DocEntry {
    key: string;
    kind: VectorEntityKind;
    id: string;
    titleNorm: string;
    bodyNorm: string;
    len: number;
  }

  const docs: DocEntry[] = [];

  if (!allowedKinds || allowedKinds.has('p')) {
    for (const p of filtered.people || []) {
      const titleNorm = normalizeText(
        `${p.displayName || ''} ${p.firstName || ''} ${p.lastName || ''} ${p.nickname || ''}`,
      );
      const bodyNorm = normalizeText(
        `${p.birthDate || ''} ${p.birthYear || ''} ${p.deathDate || ''} ${p.deathYear || ''} ${p.birthPlace || ''} ${p.deathPlace || ''} ${p.occupationNl || ''} ${p.occupationEn || ''} ${p.bioNl || ''} ${p.bioEn || ''}`,
      );
      docs.push({
        key: `p:${p.id}`,
        kind: 'p',
        id: p.id,
        titleNorm,
        bodyNorm,
        len: Math.max(1, titleNorm.split(' ').length + bodyNorm.split(' ').length),
      });
    }
  }

  if (!allowedKinds || allowedKinds.has('s')) {
    for (const st of filtered.stories || []) {
      const titleNorm = normalizeText(`${st.titleNl || ''} ${st.title || ''} ${st.titleEn || ''} ${st.yearLabel || st.year || ''}`);
      const bodyNorm = normalizeText(
        `${st.place || ''} ${st.summaryNl || ''} ${st.summaryEn || ''} ${st.bodyNl || ''}`,
      );
      docs.push({
        key: `s:${st.id}`,
        kind: 's',
        id: st.id,
        titleNorm,
        bodyNorm,
        len: Math.max(1, titleNorm.split(' ').length + bodyNorm.split(' ').length),
      });
    }
  }

  if (!allowedKinds || allowedKinds.has('l')) {
    for (const pl of filtered.places || []) {
      const titleNorm = normalizeText(`${pl.nameNl || ''} ${pl.name || ''} ${pl.regionNl || ''} ${pl.countryNl || ''}`);
      const bodyNorm = normalizeText(`${pl.summaryNl || ''} ${pl.summaryEn || ''}`);
      docs.push({
        key: `l:${pl.id}`,
        kind: 'l',
        id: pl.id,
        titleNorm,
        bodyNorm,
        len: Math.max(1, titleNorm.split(' ').length + bodyNorm.split(' ').length),
      });
    }
  }

  if (!allowedKinds || allowedKinds.has('a')) {
    for (const art of filtered.artifacts || []) {
      const titleNorm = normalizeText(`${art.titleNl || ''} ${art.title || ''} ${art.titleEn || ''} ${art.date || art.year || ''}`);
      const bodyNorm = normalizeText(
        `${art.archiveSource || ''} ${art.summaryNl || ''} ${art.summaryEn || ''} ${art.parsedTextNl || ''}`,
      );
      docs.push({
        key: `a:${art.id}`,
        kind: 'a',
        id: art.id,
        titleNorm,
        bodyNorm,
        len: Math.max(1, titleNorm.split(' ').length + bodyNorm.split(' ').length),
      });
    }
  }

  if (!allowedKinds || allowedKinds.has('c')) {
    for (const ch of filtered.chapters || []) {
      const titleNorm = normalizeText(`${ch.titleNl || ''} ${ch.title || ''} ${ch.familyLabelNl || ''} ${ch.years || ''}`);
      const bodyNorm = normalizeText(`${ch.epigraphNl || ''} ${(ch.paragraphsNl || ch.paragraphs || []).slice(0, 3).join(' ')}`);
      docs.push({
        key: `c:${ch.id}`,
        kind: 'c',
        id: ch.id,
        titleNorm,
        bodyNorm,
        len: Math.max(1, titleNorm.split(' ').length + bodyNorm.split(' ').length),
      });
    }
  }

  if (!allowedKinds || allowedKinds.has('d')) {
    for (const pdf of filtered.pdfDossiers || []) {
      const titleNorm = normalizeText(`${pdf.titleNl || ''} ${pdf.title || ''} ${pdf.titleEn || ''} ${pdf.year || ''}`);
      const bodyNorm = normalizeText(`${pdf.archiveSource || ''} ${pdf.category || ''}`);
      docs.push({
        key: `d:${pdf.id}`,
        kind: 'd',
        id: pdf.id,
        titleNorm,
        bodyNorm,
        len: Math.max(1, titleNorm.split(' ').length + bodyNorm.split(' ').length),
      });
    }
  }

  if (docs.length === 0) return [];

  // Compute document frequency per token & average doc length
  const df = new Map<string, number>();
  let totalLen = 0;
  for (const doc of docs) {
    totalLen += doc.len;
    const hay = `${doc.titleNorm} ${doc.bodyNorm}`;
    for (const tok of tokens) {
      if (hay.includes(tok)) {
        df.set(tok, (df.get(tok) || 0) + 1);
      }
    }
  }
  const avgLen = totalLen / docs.length || 1;
  const N = docs.length;
  const k1 = 1.5;
  const b = 0.75;

  const hits: Bm25Hit[] = [];
  for (const doc of docs) {
    let score = 0;
    let matchedTokens = 0;
    for (const tok of tokens) {
      const inTitle = doc.titleNorm.includes(tok);
      const inBody = doc.bodyNorm.includes(tok);
      if (!inTitle && !inBody) continue;
      matchedTokens++;

      // Weighted term frequency (title/name hits count 3x)
      const tf = (inTitle ? 3 : 0) + (inBody ? 1 : 0);
      const docFreq = df.get(tok) || 1;
      const idf = Math.log(1 + (N - docFreq + 0.5) / (docFreq + 0.5));
      const denom = tf + k1 * (1 - b + b * (doc.len / avgLen));
      score += idf * ((tf * (k1 + 1)) / denom);
    }

    if (score <= 0) continue;

    // Exact phrase boost in title/name (huge win for full names like "Hendrik van der Meer")
    if (normQ.length >= 4 && doc.titleNorm.includes(normQ)) {
      score += 8;
    } else if (matchedTokens === tokens.length && tokens.length >= 2) {
      score += 3;
    }

    if (activePersonId && doc.kind === 'p' && doc.id === activePersonId) {
      score += 4;
    }

    hits.push({ key: doc.key, kind: doc.kind, id: doc.id, score });
  }

  hits.sort((a, b) => b.score - a.score);
  return hits.slice(0, topK);
}

export interface FtsChunkHit {
  chunk_id: string;
  doc_title: string;
  tree_scope: string;
  doc_url: string;
  content: string;
  rank: number;
}

/**
 * Strictly scoped D1 FTS5 BM25 search across the 428 transcribed PDFs, books & audio.
 * Filters `c.tree_scope IN (...)` BEFORE `LIMIT` so unauthorized branches can never enter.
 */
export async function fts5SearchChunks(
  env: ChatWorkerEnv,
  allowedTrees: TreeScope[],
  _isAdmin: boolean,
  query: string,
  limit = 8,
): Promise<FtsChunkHit[]> {
  const scopes: TreeScope[] = Array.from(new Set(allowedTrees));
  if (scopes.length === 0) return [];

  const tokens = tokenizeQuery(query, 8).filter(
    (t) => t.length >= 3 && !['opa', 'oma', 'vader', 'moeder'].includes(t),
  );
  if (tokens.length === 0) return [];

  // Safely sanitize each token to alphanumeric-only and quote for FTS5 MATCH
  const safeTerms = tokens
    .map((t) => t.replace(/[^a-z0-9]/g, ''))
    .filter((t) => t.length >= 3);
  if (safeTerms.length === 0) return [];

  const ftsQuery = safeTerms.map((t) => `"${t}"*`).join(' OR ');
  const placeholders = scopes.map(() => '?').join(',');

  try {
    const sql = `SELECT c.chunk_id, c.doc_title, c.tree_scope, c.doc_url, c.content,
                        bm25(archive_chunks_fts) AS rank
                 FROM archive_chunks_fts f
                 JOIN archive_chunks c ON c.id = f.rowid
                 WHERE archive_chunks_fts MATCH ?
                   AND c.tree_scope IN (${placeholders})
                 ORDER BY rank ASC
                 LIMIT ?`;
    const res = await env.DB.prepare(sql)
      .bind(ftsQuery, ...scopes, Math.min(20, Math.max(1, limit)))
      .all<FtsChunkHit>();
    return res.results || [];
  } catch (err) {
    console.error('fts5SearchChunks non-fatal error:', err);
    return [];
  }
}

export interface HybridEntityHit {
  key: string;
  kind: VectorEntityKind;
  id: string;
  rrfScore: number;
  vectorRank?: number;
  bm25Rank?: number;
  vectorScore?: number;
}

export interface HybridSearchOutput {
  entities: HybridEntityHit[];
  chunks: FtsChunkHit[];
  vectorUsed: boolean;
  bm25Count: number;
  vectorCount: number;
  ftsCount: number;
}

/**
 * Full Hybrid Retrieval: Dense Semantic Vector + In-Memory BM25 + D1 FTS5,
 * fused via Reciprocal Rank Fusion (RRF, k = 60).
 */
export async function hybridSearchArchive(
  env: ChatWorkerEnv,
  origin: string,
  filtered: FilteredArchive,
  allowed: AllowedEntitySets,
  allowedTrees: TreeScope[],
  isAdmin: boolean,
  query: string,
  options?: {
    kinds?: VectorEntityKind[] | null;
    limit?: number;
    includeChunks?: boolean;
    activePersonId?: string | null;
  },
): Promise<HybridSearchOutput> {
  const allowedKinds =
    options?.kinds && options.kinds.length > 0 ? new Set<VectorEntityKind>(options.kinds) : null;
  const limit = Math.min(20, Math.max(1, options?.limit ?? 10));
  const includeChunks = options?.includeChunks !== false;

  // Kick off async vector load + query embed + D1 FTS5 in parallel with sync BM25
  const [vecIndex, queryVec, ftsChunks] = await Promise.all([
    loadVectorIndex(env, origin),
    embedQuery(env, query),
    includeChunks ? fts5SearchChunks(env, allowedTrees, isAdmin, query, 6) : Promise.resolve([]),
  ]);

  const bm25Hits = bm25SearchArchive(filtered, query, allowedKinds, 35, options?.activePersonId);
  const vectorHits =
    vecIndex && queryVec
      ? vectorSearchAllowed(vecIndex, queryVec, allowed, allowedKinds, 35)
      : [];

  // Reciprocal Rank Fusion (RRF) across BM25 and Dense Vector lists
  const fused = new Map<string, HybridEntityHit>();

  bm25Hits.forEach((hit, idx) => {
    const rank = idx + 1;
    const score = 1.15 / (RRF_K + rank);
    fused.set(hit.key, {
      key: hit.key,
      kind: hit.kind,
      id: hit.id,
      rrfScore: score,
      bm25Rank: rank,
    });
  });

  vectorHits.forEach((hit, idx) => {
    const rank = idx + 1;
    const score = 1.0 / (RRF_K + rank);
    const existing = fused.get(hit.key);
    if (existing) {
      existing.rrfScore += score;
      existing.vectorRank = rank;
      existing.vectorScore = hit.score;
    } else {
      fused.set(hit.key, {
        key: hit.key,
        kind: hit.kind,
        id: hit.id,
        rrfScore: score,
        vectorRank: rank,
        vectorScore: hit.score,
      });
    }
  });

  const entities = Array.from(fused.values())
    .sort((a, b) => b.rrfScore - a.rrfScore)
    .slice(0, limit);

  return {
    entities,
    chunks: ftsChunks,
    vectorUsed: Boolean(vecIndex && queryVec),
    bm25Count: bm25Hits.length,
    vectorCount: vectorHits.length,
    ftsCount: ftsChunks.length,
  };
}

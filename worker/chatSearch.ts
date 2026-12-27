/**
 * Hybrid Retrieval Engine for the Archivist:
 *   1. Dense Semantic Vector Search (256-dim int8-quantized `gemini-embedding-001`)
 *   2. In-Memory BM25 Lexical Search (over `filterArchiveForTrees` entities)
 *   3. Cloudflare D1 FTS5 BM25 Search (over transcribed PDFs, books & audio)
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
const ENTITY_KINDS: readonly VectorEntityKind[] = ['p', 's', 'l', 'a', 'c', 'd'];

const STOP_WORDS = new Set([
  'wat', 'wie', 'waar', 'hoe', 'wanneer', 'waarom', 'vertel', 'mij', 'ons', 'onze', 'over',
  'het', 'een', 'van', 'voor', 'met', 'naar', 'uit', 'zijn', 'was', 'waren', 'heeft', 'hebben',
  'alles', 'meer', 'kun', 'kan', 'archivist', 'archivaris', 'familie', 'stamboom', 'the', 'and',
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
  return tokenizeNormalized(normalizeText(raw), maxTokens);
}

function tokenizeNormalized(norm: string, maxTokens: number): string[] {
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
  topK = Math.trunc(topK);
  if (!(topK > 0)) return results;

  const enabled: Partial<Record<VectorEntityKind, Set<string>>> = Object.create(null);
  let hasCandidates = false;
  for (const kind of ENTITY_KINDS) {
    const ids = allowed[kind];
    if (!ids?.size || (allowedKinds && !allowedKinds.has(kind))) continue;
    enabled[kind] = ids;
    hasCandidates = true;
  }
  if (!hasCandidates) return results;

  let minTopScore = 0.25;
  for (let i = 0; i < items.length; i++) {
    const item = items[i]!;
    // STRICT BRANCH ISOLATION GATE: only score entities present in the user's filteredArchive!
    if (!enabled[item.k]?.has(item.id)) continue;

    const offset = i * dims;
    let dot = 0;
    for (let j = 0; j < dims; j++) {
      dot += queryVec[j]! * matrix[offset + j]!;
    }
    if (!(dot > minTopScore)) continue;

    // Keep the small result list sorted. Earlier equal scores win, as in a stable sort.
    let pos = Math.min(results.length, topK - 1);
    while (pos > 0 && results[pos - 1]!.score < dot) {
      results[pos] = results[pos - 1]!;
      pos--;
    }
    results[pos] = { key: `${item.k}:${item.id}`, kind: item.k, id: item.id, score: dot };
    if (results.length === topK) minTopScore = results[topK - 1]!.score;
  }

  return results;
}

export interface Bm25Hit {
  key: string;
  kind: VectorEntityKind;
  id: string;
  score: number;
}

interface NormalizedDoc {
  key: string;
  kind: VectorEntityKind;
  id: string;
  titleNorm: string;
  bodyNorm: string;
  len: number;
}

// Each filtered snapshot owns its own lazily built documents. Query data and
// document frequencies stay local to a single search, even within a chat turn.
const normalizedDocs = new WeakMap<FilteredArchive, Partial<Record<VectorEntityKind, NormalizedDoc[]>>>();

function countWords(s: string): number {
  // Normalized fields have single spaces. Keep the old length of 1 for an empty field.
  let count = 1;
  for (let i = 0; i < s.length; i++) {
    if (s.charCodeAt(i) === 32) count++;
  }
  return count;
}

function buildNormalizedDocs(filtered: FilteredArchive, kind: VectorEntityKind): NormalizedDoc[] {
  const docs: NormalizedDoc[] = [];
  function add(id: string, titleNorm: string, bodyNorm: string) {
    docs.push({
      key: `${kind}:${id}`, kind, id, titleNorm, bodyNorm,
      len: countWords(titleNorm) + countWords(bodyNorm),
    });
  }

  if (kind === 'p') {
    for (const p of filtered.people || []) {
      const titleNorm = normalizeText(
        `${p.displayName || ''} ${p.firstName || ''} ${p.lastName || ''} ${p.nickname || ''}`,
      );
      const bodyNorm = normalizeText(
        `${p.birthDate || ''} ${p.birthYear || ''} ${p.deathDate || ''} ${p.deathYear || ''} ${p.birthPlace || ''} ${p.deathPlace || ''} ${p.occupationNl || ''} ${p.occupationEn || ''} ${p.bioNl || ''} ${p.bioEn || ''}`,
      );
      add(p.id, titleNorm, bodyNorm);
    }
  } else if (kind === 's') {
    for (const st of filtered.stories || []) {
      const titleNorm = normalizeText(`${st.titleNl || ''} ${st.title || ''} ${st.titleEn || ''} ${st.yearLabel || st.year || ''}`);
      const bodyNorm = normalizeText(
        `${st.place || ''} ${st.summaryNl || ''} ${st.summaryEn || ''} ${st.bodyNl || ''}`,
      );
      add(st.id, titleNorm, bodyNorm);
    }
  } else if (kind === 'l') {
    for (const pl of filtered.places || []) {
      const titleNorm = normalizeText(`${pl.nameNl || ''} ${pl.name || ''} ${pl.regionNl || ''} ${pl.countryNl || ''}`);
      const bodyNorm = normalizeText(`${pl.summaryNl || ''} ${pl.summaryEn || ''}`);
      add(pl.id, titleNorm, bodyNorm);
    }
  } else if (kind === 'a') {
    for (const art of filtered.artifacts || []) {
      const titleNorm = normalizeText(`${art.titleNl || ''} ${art.title || ''} ${art.titleEn || ''} ${art.date || art.year || ''}`);
      const bodyNorm = normalizeText(
        `${art.archiveSource || ''} ${art.summaryNl || ''} ${art.summaryEn || ''} ${art.parsedTextNl || ''}`,
      );
      add(art.id, titleNorm, bodyNorm);
    }
  } else if (kind === 'c') {
    for (const ch of filtered.chapters || []) {
      const titleNorm = normalizeText(`${ch.titleNl || ''} ${ch.title || ''} ${ch.familyLabelNl || ''} ${ch.years || ''}`);
      const paragraphs = ch.paragraphsNl || ch.paragraphs;
      const bodyNorm = normalizeText(
        `${ch.epigraphNl || ''} ${paragraphs?.[0] ?? ''} ${paragraphs?.[1] ?? ''} ${paragraphs?.[2] ?? ''}`,
      );
      add(ch.id, titleNorm, bodyNorm);
    }
  } else if (kind === 'd') {
    for (const pdf of filtered.pdfDossiers || []) {
      const titleNorm = normalizeText(`${pdf.titleNl || ''} ${pdf.title || ''} ${pdf.titleEn || ''} ${pdf.year || ''}`);
      const bodyNorm = normalizeText(`${pdf.archiveSource || ''} ${pdf.category || ''}`);
      add(pdf.id, titleNorm, bodyNorm);
    }
  }

  return docs;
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
  const tokens = tokenizeNormalized(normQ, 12);
  if (tokens.length === 0) return [];

  let cached = normalizedDocs.get(filtered);
  if (!cached) {
    cached = {};
    normalizedDocs.set(filtered, cached);
  }

  // Two bits per token (title, body) fit in one integer for up to 12 tokens.
  // Keep only matches for scoring, but include all selected docs in N and avgLen.
  const matches: NormalizedDoc[] = [];
  const matchBits: number[] = [];
  const df = new Uint32Array(tokens.length);
  let totalLen = 0;
  let N = 0;
  for (const kind of ENTITY_KINDS) {
    if (allowedKinds && !allowedKinds.has(kind)) continue;
    const docs = cached[kind] ??= buildNormalizedDocs(filtered, kind);
    N += docs.length;
    for (const doc of docs) {
      totalLen += doc.len;
      let bits = 0;
      for (let i = 0; i < tokens.length; i++) {
        const tok = tokens[i]!;
        const inTitle = doc.titleNorm.includes(tok);
        const inBody = doc.bodyNorm.includes(tok);
        if (!inTitle && !inBody) continue;
        df[i]++;
        if (inTitle) bits |= 1 << (2 * i);
        if (inBody) bits |= 2 << (2 * i);
      }
      if (bits) {
        matches.push(doc);
        matchBits.push(bits);
      }
    }
  }
  if (!matches.length) return [];

  const avgLen = totalLen / N;
  const k1 = 1.5;
  const b = 0.75;
  const idfs = Float64Array.from(df, freq => Math.log(1 + (N - freq + 0.5) / (freq + 0.5)));

  const hits: Bm25Hit[] = [];
  for (let m = 0; m < matches.length; m++) {
    const doc = matches[m]!;
    const bits = matchBits[m]!;
    let score = 0;
    let matchedTokens = 0;
    for (let i = 0; i < tokens.length; i++) {
      const flags = (bits >>> (2 * i)) & 3;
      if (!flags) continue;
      matchedTokens++;

      // Weighted term frequency (title/name hits count 3x)
      const tf = (flags & 1 ? 3 : 0) + (flags & 2 ? 1 : 0);
      const idf = idfs[i]!;
      const denom = tf + k1 * (1 - b + b * (doc.len / avgLen));
      score += idf * ((tf * (k1 + 1)) / denom);
    }

    if (score <= 0) continue;

    // Boost exact title and display-name matches.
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
 * Strictly scoped D1 FTS5 BM25 search across transcribed PDFs, books & audio.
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

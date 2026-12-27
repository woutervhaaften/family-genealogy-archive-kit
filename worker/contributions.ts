/**
 * Family Archive Contributions Inbox + Safe File Uploads (D1-backed)
 *
 * Allows authenticated family members (either directly via modal OR through Archivist's
 * `submit_archive_suggestion` tool) to propose corrections, memories, new relatives,
 * or upload photos/PDFs into the admin review inbox.
 *
 * SECURITY INVARIANTS:
 *   - Every upload & submission strictly enforces `treeScope IN viewer.allowedTrees` (fail-closed 403).
 *   - Attachments are capped at 15 MB in R2 or 1.8 MB in D1 and restricted to an explicit MIME allowlist.
 *   - Attachments are served with `X-Content-Type-Options: nosniff` + `Content-Security-Policy: sandbox`
 *     and accessible ONLY to admins or the original `uploaded_by_email`.
 */

import { etagMatches } from './mediaR2';
import type { TreeScope } from './treeFilter';
import { logActivity } from './telemetry';
import { applyContributionPatchToDb, type ContributionPatchResult } from './archiveDb';

export const ALLOWED_ATTACHMENT_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
  'text/plain',
  'text/markdown',
]);

export const MAX_ATTACHMENT_BYTES_D1 = 1_800_000;
export const MAX_ATTACHMENT_BYTES_R2 = 15_000_000;
export const MAX_ATTACHMENT_BYTES = MAX_ATTACHMENT_BYTES_R2;

const ALLOWED_CATEGORIES = new Set([
  'correction',
  'new_fact',
  'new_story',
  'new_person',
  'document',
  'photo',
  'other',
]);

const ALLOWED_STATUSES = new Set(['pending', 'approved', 'rejected', 'applied']);

function jsonResp(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex, nofollow',
    },
  });
}

function randomId(prefix: string): string {
  const buf = new Uint8Array(9);
  crypto.getRandomValues(buf);
  let bin = '';
  for (let i = 0; i < buf.length; i++) bin += String.fromCharCode(buf[i]!);
  const b64 = btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${prefix}_${Date.now().toString(36)}_${b64}`;
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(bin);
}

function base64ToBytes(b64: string): Uint8Array {
  const clean = b64.replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '');
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function sha256BytesHex(bytes: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>));
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
}

function sanitizeFilename(raw: string): string {
  return raw
    .replace(/[\x00-\x1f\x7f]/g, '_')
    .replace(/[/\\?%*:|"<>]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140)
    .replace(/^\.+$/, '_') || 'bijlage';
}

function inferAllowedMime(rawMime: string, filename: string): string {
  const clean = (rawMime || '').split(';')[0]!.trim().toLowerCase();
  if (clean && clean !== 'application/octet-stream') return clean;
  const low = filename.toLowerCase();
  if (low.endsWith('.jpg') || low.endsWith('.jpeg')) return 'image/jpeg';
  if (low.endsWith('.png')) return 'image/png';
  if (low.endsWith('.webp')) return 'image/webp';
  if (low.endsWith('.pdf')) return 'application/pdf';
  if (low.endsWith('.md') || low.endsWith('.markdown')) return 'text/markdown';
  if (low.endsWith('.txt')) return 'text/plain';
  return clean;
}

export async function handleContributionUpload(
  db: D1Database,
  request: Request,
  viewer: { email: string; allowedTrees: TreeScope[] },
  mediaBucket?: R2Bucket,
): Promise<Response> {
  const allowedSet = new Set<string>(viewer.allowedTrees);
  const ct = (request.headers.get('content-type') || '').toLowerCase();
  const maxAllowedBytes = mediaBucket ? MAX_ATTACHMENT_BYTES_R2 : MAX_ATTACHMENT_BYTES_D1;

  let filename = '';
  let mimeType = '';
  let treeScope = '';
  let bytes: Uint8Array;
  const tooLarge = () => jsonResp({
    error: `Bestand is te groot (maximaal ${mediaBucket ? '15 MB' : '1,8 MB'}).`,
  }, 413);
  // Reject oversized envelopes before buffering multipart or base64 JSON.
  const maxEnvelope = ct.includes('multipart/form-data') ? maxAllowedBytes : Math.ceil(maxAllowedBytes / 3) * 4;
  if (Number(request.headers.get('content-length')) > maxEnvelope + 65536) return tooLarge();

  try {
    if (ct.includes('multipart/form-data')) {
      const form = await request.formData();
      const file = form.get('file');
      treeScope = String(form.get('treeScope') || viewer.allowedTrees[0] || '').trim();
      if (!(file instanceof File)) {
        return jsonResp({ error: 'Geen bestand ontvangen.' }, 400);
      }
      filename = sanitizeFilename(file.name);
      mimeType = inferAllowedMime(file.type || '', filename);
      if (file.size > maxAllowedBytes) return tooLarge();
      bytes = new Uint8Array(await file.arrayBuffer());
    } else {
      const body = (await request.json()) as {
        filename?: string;
        mimeType?: string;
        dataBase64?: string;
        treeScope?: string;
      };
      filename = sanitizeFilename(String(body.filename || 'bijlage'));
      mimeType = inferAllowedMime(String(body.mimeType || ''), filename);
      treeScope = String(body.treeScope || viewer.allowedTrees[0] || '').trim();
      const rawB64 = String(body.dataBase64 || '').trim();
      if (!rawB64) {
        return jsonResp({ error: 'Lege bijlage ontvangen.' }, 400);
      }
      bytes = base64ToBytes(rawB64);
    }
  } catch {
    return jsonResp({ error: 'Kon het bestand niet verwerken.' }, 400);
  }

  // Strict fail-closed treeScope enforcement
  if (!treeScope || !allowedSet.has(treeScope)) {
    return jsonResp({ error: 'Forbidden tree scope' }, 403);
  }

  if (!ALLOWED_ATTACHMENT_MIMES.has(mimeType)) {
    return jsonResp(
      { error: 'Bestandstype niet ondersteund. Gebruik JPG, PNG, WebP, PDF of TXT/MD.' },
      400,
    );
  }

  if (bytes.byteLength === 0 || bytes.byteLength > maxAllowedBytes) {
    return tooLarge();
  }

  const attachmentId = randomId('att');
  const sha256 = await sha256BytesHex(bytes);
  const fields = [attachmentId, viewer.email.toLowerCase(), treeScope, filename, mimeType, bytes.byteLength, sha256];
  const insert = `INSERT INTO contribution_attachments
    (id, uploaded_by_email, tree_scope, filename, mime_type, byte_size, sha256, data_base64`;
  if (mediaBucket) {
    const r2Key = `contributions/${attachmentId}/${filename}`;
    const stored = await mediaBucket.put(r2Key, bytes, {
      httpMetadata: { contentType: mimeType },
      customMetadata: { attachmentId, sha256 },
    });
    if (stored === null) return jsonResp({ error: 'Upload failed' }, 503);
    try {
      const result = await db.prepare(`${insert}, r2_key) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(...fields, '', r2Key).run();
      if (!result.success) throw new Error('Failed to store attachment metadata');
    } catch (error) {
      await mediaBucket.delete(r2Key).catch((rollbackErr) => {
        console.error('Failed to roll back R2 attachment:', r2Key, rollbackErr);
      });
      throw error;
    }
  } else {
    // Also compatible with databases that have not yet applied migration 0007.
    const result = await db.prepare(`${insert}) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(...fields, bytesToBase64(bytes)).run();
    if (!result.success) return jsonResp({ error: 'Upload failed' }, 503);
  }

  return jsonResp({
    ok: true,
    attachmentId,
    filename,
    mimeType,
    byteSize: bytes.byteLength,
    storage: mediaBucket ? 'r2' : 'd1',
  });
}

export interface CreateContributionInput {
  category: string;
  treeScope: string;
  personId?: string;
  personName?: string;
  title: string;
  summary: string;
  proposedChanges?: Record<string, unknown>;
  sourceContext?: string;
  attachmentId?: string;
  via?: string;
  conversationId?: string;
}

export async function createContributionRecord(
  db: D1Database,
  viewer: { email: string; name: string; role: string; allowedTrees: TreeScope[] },
  input: CreateContributionInput,
): Promise<{ ok: true; contribution: Record<string, unknown> } | { ok: false; status: number; error: string }> {
  const allowedSet = new Set<string>(viewer.allowedTrees);
  const treeScope = (input.treeScope || viewer.allowedTrees[0] || '').trim();
  if (!treeScope || !allowedSet.has(treeScope)) {
    return { ok: false, status: 403, error: 'Forbidden tree scope' };
  }

  const category = ALLOWED_CATEGORIES.has(input.category) ? input.category : 'other';
  const title = String(input.title || '').trim().slice(0, 180);
  const summary = String(input.summary || '').trim().slice(0, 4000);
  if (!title || !summary) {
    return { ok: false, status: 400, error: 'Vul zowel een titel als een toelichting in.' };
  }

  let attachmentId = String(input.attachmentId || '').trim().slice(0, 80);
  if (attachmentId) {
    const att = await db
      .prepare('SELECT id, uploaded_by_email, tree_scope FROM contribution_attachments WHERE id = ? LIMIT 1')
      .bind(attachmentId)
      .first<{ id: string; uploaded_by_email: string; tree_scope: string }>();
    if (!att || att.uploaded_by_email.toLowerCase() !== viewer.email.toLowerCase() || att.tree_scope !== treeScope) {
      attachmentId = '';
    }
  }

  const id = randomId('cnt');
  const nowIso = new Date().toISOString();
  const personId = String(input.personId || '').trim().slice(0, 120);
  if (personId) {
    const personRow = await db
      .prepare('SELECT id, tree_scope FROM archive_people WHERE id = ? LIMIT 1')
      .bind(personId)
      .first<{ id: string; tree_scope: string }>();
    if (!personRow) {
      return { ok: false, status: 404, error: 'Persoon niet gevonden in dit archief.' };
    } else if (personRow.tree_scope !== treeScope && personRow.tree_scope !== 'core') {
      return { ok: false, status: 403, error: 'Persoon behoort niet tot de opgegeven familietak.' };
    }
  }
  const personName = String(input.personName || '').trim().slice(0, 140);
  const sourceContext = String(input.sourceContext || '').trim().slice(0, 1000);
  const conversationId = String(input.conversationId || '').trim().slice(0, 80);
  const via = input.via === 'form' ? 'form' : 'archivist';
  const proposedChangesJson = JSON.stringify(input.proposedChanges ?? {}).slice(0, 8000);

  await db
    .prepare(
      `INSERT INTO archive_contributions
       (id, submitted_by_email, submitted_by_name, via, category, tree_scope, person_id, person_name,
        title, summary, proposed_changes_json, source_context, conversation_id, attachment_id, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
    )
    .bind(
      id,
      viewer.email.toLowerCase(),
      viewer.name.slice(0, 120),
      via,
      category,
      treeScope,
      personId,
      personName,
      title,
      summary,
      proposedChangesJson,
      sourceContext,
      conversationId,
      attachmentId,
      nowIso,
    )
    .run();

  await logActivity(db, {
    userEmail: viewer.email,
    userName: viewer.name,
    userRole: viewer.role,
    eventType: 'contribution_submitted',
    targetType: personId ? 'person' : 'contribution',
    targetId: personId || id,
    targetLabel: title,
    metadata: { contributionId: id, category, via, treeScope, hasAttachment: Boolean(attachmentId) },
  });

  return {
    ok: true,
    contribution: {
      id,
      submittedByEmail: viewer.email.toLowerCase(),
      submittedByName: viewer.name,
      via,
      category,
      treeScope,
      personId,
      personName,
      title,
      summary,
      proposedChanges: input.proposedChanges ?? {},
      sourceContext,
      conversationId,
      attachmentId: attachmentId || null,
      status: 'pending',
      createdAt: nowIso,
    },
  };
}

export async function handleCreateContribution(
  db: D1Database,
  request: Request,
  viewer: { email: string; name: string; role: string; allowedTrees: TreeScope[] },
): Promise<Response> {
  let body: Partial<CreateContributionInput>;
  try {
    body = (await request.json()) as Partial<CreateContributionInput>;
  } catch {
    return jsonResp({ error: 'Ongeldig verzoek.' }, 400);
  }
  const result = await createContributionRecord(db, viewer, {
    category: String(body.category || 'other'),
    treeScope: String(body.treeScope || viewer.allowedTrees[0] || ''),
    personId: body.personId,
    personName: body.personName,
    title: String(body.title || ''),
    summary: String(body.summary || ''),
    proposedChanges: body.proposedChanges,
    sourceContext: body.sourceContext,
    attachmentId: body.attachmentId,
    via: body.via || 'form',
    conversationId: body.conversationId,
  });
  if (!result.ok) {
    return jsonResp({ error: result.error }, result.status);
  }
  return jsonResp({ ok: true, contribution: result.contribution });
}

interface ContributionJoinedRow {
  id: string;
  submitted_by_email: string;
  submitted_by_name: string;
  via: string;
  category: string;
  tree_scope: string;
  person_id: string;
  person_name: string;
  title: string;
  summary: string;
  proposed_changes_json: string;
  source_context: string;
  conversation_id: string;
  attachment_id: string;
  status: string;
  admin_note: string;
  reviewed_by: string;
  reviewed_at: string | null;
  created_at: string;
  att_filename?: string | null;
  att_mime_type?: string | null;
  att_byte_size?: number | null;
}

function formatContributionRow(r: ContributionJoinedRow) {
  let proposedChanges: Record<string, unknown> = {};
  try {
    proposedChanges = JSON.parse(r.proposed_changes_json || '{}') as Record<string, unknown>;
  } catch {
    proposedChanges = {};
  }
  return {
    id: r.id,
    submittedByEmail: r.submitted_by_email,
    submittedByName: r.submitted_by_name,
    via: r.via,
    category: r.category,
    treeScope: r.tree_scope,
    personId: r.person_id || null,
    personName: r.person_name || null,
    title: r.title,
    summary: r.summary,
    proposedChanges,
    sourceContext: r.source_context || '',
    conversationId: r.conversation_id || null,
    attachmentId: r.attachment_id || null,
    attachment: r.attachment_id
      ? {
          id: r.attachment_id,
          filename: r.att_filename || 'bijlage',
          mimeType: r.att_mime_type || 'application/octet-stream',
          byteSize: r.att_byte_size || 0,
          url: `/api/admin/contributions/attachment/${encodeURIComponent(r.attachment_id)}`,
        }
      : null,
    status: r.status,
    adminNote: r.admin_note || '',
    reviewedBy: r.reviewed_by || null,
    reviewedAt: r.reviewed_at || null,
    createdAt: r.created_at,
  };
}

export async function handleListMyContributions(db: D1Database, email: string): Promise<Response> {
  const res = await db
    .prepare(
      `SELECT c.*, a.filename AS att_filename, a.mime_type AS att_mime_type, a.byte_size AS att_byte_size
       FROM archive_contributions c
       LEFT JOIN contribution_attachments a ON a.id = c.attachment_id
       WHERE LOWER(c.submitted_by_email) = ?
       ORDER BY c.created_at DESC
       LIMIT 50`,
    )
    .bind(email.toLowerCase())
    .all<ContributionJoinedRow>();

  return jsonResp({ contributions: (res.results || []).map(formatContributionRow) });
}

export async function handleAdminListContributions(db: D1Database, url: URL): Promise<Response> {
  const statusFilter = (url.searchParams.get('status') || 'all').trim().toLowerCase();
  const hasFilter = statusFilter !== 'all' && ALLOWED_STATUSES.has(statusFilter);

  const [rowsRes, pendingRes] = await Promise.all([
    hasFilter
      ? db
          .prepare(
            `SELECT c.*, a.filename AS att_filename, a.mime_type AS att_mime_type, a.byte_size AS att_byte_size
             FROM archive_contributions c
             LEFT JOIN contribution_attachments a ON a.id = c.attachment_id
             WHERE c.status = ?
             ORDER BY c.created_at DESC
             LIMIT 120`,
          )
          .bind(statusFilter)
          .all<ContributionJoinedRow>()
      : db
          .prepare(
            `SELECT c.*, a.filename AS att_filename, a.mime_type AS att_mime_type, a.byte_size AS att_byte_size
             FROM archive_contributions c
             LEFT JOIN contribution_attachments a ON a.id = c.attachment_id
             ORDER BY CASE WHEN c.status = 'pending' THEN 0 ELSE 1 END, c.created_at DESC
             LIMIT 120`,
          )
          .all<ContributionJoinedRow>(),
    db
      .prepare(`SELECT COUNT(*) AS cnt FROM archive_contributions WHERE status = 'pending'`)
      .first<{ cnt: number }>(),
  ]);

  return jsonResp({
    contributions: (rowsRes.results || []).map(formatContributionRow),
    pendingCount: pendingRes?.cnt ?? 0,
  });
}

interface AttachmentRow {
  id: string;
  uploaded_by_email: string;
  tree_scope: string;
  filename: string;
  mime_type: string;
  byte_size: number;
  data_base64: string;
  r2_key?: string | null;
}

function readAttachment(db: D1Database, id: string) {
  // SELECT * keeps pre-0007 databases readable without retrying failed D1 operations.
  return db.prepare('SELECT * FROM contribution_attachments WHERE id = ? LIMIT 1')
    .bind(id).first<AttachmentRow>();
}

export async function handleGetContributionAttachment(
  db: D1Database,
  attachmentId: string,
  viewer: { email: string; role: string },
  mediaBucket?: R2Bucket,
  request?: Request,
): Promise<Response> {
  const row = await readAttachment(db, attachmentId);
  if (!row) return jsonResp({ error: 'Not found' }, 404);
  if (viewer.role !== 'admin' && row.uploaded_by_email.toLowerCase() !== viewer.email.toLowerCase()) {
    return jsonResp({ error: 'Forbidden' }, 403);
  }

  const filename = sanitizeFilename(row.filename).replace(/[^ -~]/g, '_');
  const headers = new Headers({
    'Content-Type': ALLOWED_ATTACHMENT_MIMES.has(row.mime_type) ? row.mime_type : 'application/octet-stream',
    'Content-Disposition': `inline; filename="${filename}"`,
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': 'sandbox',
    'Cache-Control': 'private, no-store',
    'X-Robots-Tag': 'noindex, nofollow',
    Vary: 'Cookie',
  });
  if (row.r2_key && mediaBucket) {
    try {
      const obj = await mediaBucket.get(row.r2_key);
      if (obj) {
        headers.set('ETag', obj.httpEtag);
        if (etagMatches(request?.headers.get('if-none-match') ?? null, obj.httpEtag)) {
          await obj.body?.cancel?.();
          return new Response(null, { status: 304, headers });
        }
        headers.set('Content-Length', String(obj.size));
        return new Response(obj.body, { headers });
      }
    } catch {
      if (!row.data_base64) return jsonResp({ error: 'Storage unavailable' }, 503);
    }
  }
  if (!row.data_base64) return jsonResp({ error: 'Not found' }, 404);
  return new Response(base64ToBytes(row.data_base64).buffer as ArrayBuffer, { headers });
}

export async function handleAdminReviewContribution(
  db: D1Database,
  contributionId: string,
  request: Request,
  adminActor: { email: string; name: string },
): Promise<Response> {
  let body: { status?: string; adminNote?: string; applyNow?: boolean };
  try {
    body = (await request.json()) as { status?: string; adminNote?: string; applyNow?: boolean };
  } catch {
    return jsonResp({ error: 'Ongeldig verzoek.' }, 400);
  }
  const requestedStatus = String(body.status || '').trim().toLowerCase();
  if (!ALLOWED_STATUSES.has(requestedStatus)) {
    return jsonResp({ error: 'Ongeldige status.' }, 400);
  }
  const adminNote = typeof body.adminNote === 'string' ? body.adminNote.trim().slice(0, 1000) : '';
  const nowIso = new Date().toISOString();

  const existing = await db
    .prepare(
      `SELECT id, category, tree_scope, person_id, title, summary, proposed_changes_json, status
       FROM archive_contributions WHERE id = ? LIMIT 1`,
    )
    .bind(contributionId)
    .first<{
      id: string;
      category: string;
      tree_scope: string;
      person_id: string;
      title: string;
      summary: string;
      proposed_changes_json: string;
      status: string;
    }>();

  if (!existing) {
    return jsonResp({ error: 'Not found' }, 404);
  }

  let appliedResult: ContributionPatchResult | null = null;
  const shouldApply = body.applyNow === true || requestedStatus === 'applied';
  if (shouldApply) {
    let proposedChanges: Record<string, unknown> = {};
    try {
      const parsed = JSON.parse(existing.proposed_changes_json || '{}');
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        proposedChanges = parsed as Record<string, unknown>;
      }
    } catch {
      proposedChanges = {};
    }
    appliedResult = await applyContributionPatchToDb(db, {
      personId: existing.person_id || undefined,
      treeScope: existing.tree_scope || undefined,
      category: existing.category,
      proposedChanges,
      summary: existing.summary,
      title: existing.title,
    }).catch(() => ({ applied: false, detail: 'Kon het archief niet bijwerken.' }));
    if (!appliedResult.applied && requestedStatus === 'applied') {
      return jsonResp(
        {
          ok: false,
          error: appliedResult.detail || 'Kon de voorgestelde wijziging niet automatisch toepassen.',
          appliedResult,
        },
        422,
      );
    }
  }

  const finalStatus = appliedResult?.applied
    ? 'applied'
    : requestedStatus === 'applied'
      ? 'approved'
      : requestedStatus;

  await db
    .prepare(
      `UPDATE archive_contributions
       SET status = ?, admin_note = ?, reviewed_by = ?, reviewed_at = ?
       WHERE id = ?`,
    )
    .bind(finalStatus, adminNote, adminActor.email.toLowerCase(), nowIso, contributionId)
    .run();

  await logActivity(db, {
    userEmail: adminActor.email,
    userName: adminActor.name,
    userRole: 'admin',
    eventType: appliedResult?.applied ? 'contribution_applied' : 'contribution_reviewed',
    targetType: existing.person_id ? 'person' : 'contribution',
    targetId: existing.person_id || contributionId,
    targetLabel: finalStatus,
    metadata: {
      contributionId,
      status: finalStatus,
      applyNow: shouldApply,
      applied: appliedResult?.applied ?? false,
      version: appliedResult?.version ?? null,
      detail: appliedResult?.detail?.slice(0, 200) ?? null,
      adminNote: adminNote.slice(0, 200),
    },
  });

  return jsonResp({
    ok: true,
    id: contributionId,
    status: finalStatus,
    adminNote,
    reviewedAt: nowIso,
    appliedResult,
  });
}

export interface VerifiedChatAttachment {
  attachmentId: string;
  filename: string;
  mimeType: string;
  byteSize: number;
  treeScope: string;
  dataBase64: string;
  isImage: boolean;
  textPreview?: string;
}

/**
 * Loads and strictly verifies user-uploaded attachments passed into Archivist chat.
 * Only attachments owned by `viewer.email` AND within `viewer.allowedTrees` are returned.
 */
export async function loadVerifiedChatAttachments(
  db: D1Database,
  viewer: { email: string; allowedTrees: TreeScope[] },
  rawAttachments: unknown,
  mediaBucket?: R2Bucket,
): Promise<VerifiedChatAttachment[]> {
  if (!Array.isArray(rawAttachments) || rawAttachments.length === 0) return [];
  const allowedSet = new Set<string>(viewer.allowedTrees);
  const out: VerifiedChatAttachment[] = [];

  // Bound total inline data across the four files. Extra files remain available by ID.
  let inlineRemaining = MAX_ATTACHMENT_BYTES_R2;
  for (const item of rawAttachments.slice(0, 4)) {
    if (!item || typeof item !== 'object') continue;
    const aid = String((item as { attachmentId?: unknown }).attachmentId || '').trim();
    if (!aid || aid.length > 80) continue;

    const row = await readAttachment(db, aid);
    if (!row || row.uploaded_by_email.toLowerCase() !== viewer.email.toLowerCase()) continue;
    if (!allowedSet.has(row.tree_scope) || !ALLOWED_ATTACHMENT_MIMES.has(row.mime_type)) continue;

    const isImage = row.mime_type.startsWith('image/');
    const isText = row.mime_type === 'text/plain' || row.mime_type === 'text/markdown';
    let dataBase64 = '';
    let textPreview: string | undefined;
    if (isText || row.byte_size <= inlineRemaining) {
      let bytes: Uint8Array | undefined;
      if (row.r2_key && mediaBucket) {
        try {
          const obj = await mediaBucket.get(row.r2_key, isText ? { range: { offset: 0, length: 24000 } } : {});
          if (obj && (isText || obj.size <= inlineRemaining)) bytes = new Uint8Array(await obj.arrayBuffer());
        } catch {
          // A legacy copy may still exist in D1.
        }
      }
      if (isText) {
        try {
          if (!bytes && row.data_base64) bytes = base64ToBytes(row.data_base64);
          if (bytes) textPreview = new TextDecoder().decode(bytes).slice(0, 6000);
        } catch {}
      } else {
        dataBase64 = bytes ? bytesToBase64(bytes) : row.data_base64 || '';
        if (dataBase64) inlineRemaining -= row.byte_size;
      }
    }

    out.push({
      attachmentId: row.id,
      filename: row.filename,
      mimeType: row.mime_type,
      byteSize: row.byte_size,
      treeScope: row.tree_scope,
      dataBase64,
      isImage,
      textPreview,
    });
  }

  return out;
}

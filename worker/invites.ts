/**
 * Personal WhatsApp Invite Links (No Email Required Upfront!)
 *
 * Admins pre-configure an invitee's name, relation, greeting, role, allowedTrees,
 * and defaultRootId, generating a 32-byte random token whose SHA-256 hash is stored
 * in D1 `invite_links`. The invitee opens `/uitnodiging/<token>`, signs in with
 * Google OR their own email OTP, atomically claims the invite (`meta.changes === 1`),
 * and is automatically granted the pre-configured tree permissions.
 *
 * SECURITY INVARIANT:
 *   Public previews (`GET /api/invites/preview` and `GET /api/invite/:token`) NEVER leak `allowedTrees`,
 *   `defaultRootId`, or any archive content.
 */

import { scopeIds, normalizeTreeScopes, type TreeScope } from './treeFilter';
import { getArchiveConfig, type ArchiveSiteConfig } from './archiveDb';
import { logActivity } from './telemetry';

export interface InviteRow {
  id: string;
  token_hash: string;
  invitee_name: string;
  relation: string;
  greeting: string;
  role: string;
  allowed_trees: string;
  default_root_id: string;
  created_by: string;
  created_at: string;
  expires_at: string;
  claimed_at: string | null;
  claimed_email: string | null;
  revoked_at: string | null;
}

export type InviteStatus = 'active' | 'claimed' | 'expired' | 'revoked';

export function computeInviteStatus(row: InviteRow, nowMs = Date.now()): InviteStatus {
  if (row.claimed_at) return 'claimed';
  if (row.revoked_at) return 'revoked';
  const expMs = Date.parse(row.expires_at.includes('T') ? row.expires_at : `${row.expires_at}Z`);
  if (Number.isFinite(expMs) && expMs <= nowMs) return 'expired';
  return 'active';
}

export function formatInviteForAdmin(row: InviteRow, config?: ArchiveSiteConfig) {
  let allowedTrees: TreeScope[] = [];
  try {
    allowedTrees = normalizeTreeScopes(JSON.parse(row.allowed_trees), config);
  } catch {
    allowedTrees = [];
  }
  return {
    id: row.id,
    inviteeName: row.invitee_name,
    relation: row.relation || '',
    greeting: row.greeting || '',
    role: row.role === 'admin' ? 'admin' : 'member',
    allowedTrees,
    defaultRootId: row.default_root_id || null,
    createdBy: row.created_by,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    claimedAt: row.claimed_at,
    claimedEmail: row.claimed_email,
    revokedAt: row.revoked_at,
    status: computeInviteStatus(row),
  };
}

const enc = new TextEncoder();

async function sha256Hex(input: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(input)));
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
}

function randomB64Url(len = 32): string {
  const buf = new Uint8Array(len);
  crypto.getRandomValues(buf);
  let bin = '';
  for (let i = 0; i < buf.length; i++) bin += String.fromCharCode(buf[i]!);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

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

export async function hashInviteToken(token: string): Promise<string> {
  return sha256Hex(`invite:${token.trim()}`);
}

export async function findInviteByTokenHash(db: D1Database, tokenHash: string): Promise<InviteRow | null> {
  if (!tokenHash || tokenHash.length !== 64) return null;
  const row = await db
    .prepare(
      `SELECT id, token_hash, invitee_name, relation, greeting, role, allowed_trees, default_root_id,
              created_by, created_at, expires_at, claimed_at, claimed_email, revoked_at
       FROM invite_links WHERE token_hash = ? LIMIT 1`,
    )
    .bind(tokenHash)
    .first<InviteRow>();
  return row ?? null;
}

/**
 * Atomically claim an active invite link (`meta.changes === 1`).
 * Prevents race conditions where two people try to claim the same link simultaneously.
 */
export async function claimInviteAtomically(
  db: D1Database,
  tokenHash: string,
  claimedEmail: string,
): Promise<{ ok: true; invite: InviteRow; allowedTrees: TreeScope[] } | { ok: false; reason: string }> {
  const normEmail = claimedEmail.trim().toLowerCase();
  const existing = await findInviteByTokenHash(db, tokenHash);
  if (!existing) return { ok: false, reason: 'not_found' };
  const status = computeInviteStatus(existing);
  if (status !== 'active') return { ok: false, reason: status };

  const config = await getArchiveConfig(db);
  const allowedTrees = formatInviteForAdmin(existing, config).allowedTrees;
  if (!allowedTrees.length) return { ok: false, reason: 'invalid_scopes' };

  const nowIso = new Date().toISOString();
  const res = await db
    .prepare(
      `UPDATE invite_links
       SET claimed_at = ?, claimed_email = ?
       WHERE token_hash = ?
         AND claimed_at IS NULL
         AND revoked_at IS NULL
         AND expires_at > ?`,
    )
    .bind(nowIso, normEmail, tokenHash, nowIso)
    .run();

  if ((res.meta?.changes ?? 0) !== 1) {
    return { ok: false, reason: 'already_claimed' };
  }

  return {
    ok: true,
    invite: { ...existing, claimed_at: nowIso, claimed_email: normEmail },
    allowedTrees,
  };
}

export async function handleAdminCreateInvite(
  db: D1Database,
  request: Request,
  url: URL,
  actorEmail: string,
  actorName: string,
  archiveTitle?: string,
): Promise<Response> {
  let body: {
    inviteeName?: string;
    lang?: string;
    relation?: string;
    greeting?: string;
    role?: string;
    allowedTrees?: unknown;
    defaultRootId?: string | null;
    expiresInDays?: number;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonResp({ error: 'Ongeldig verzoek.' }, 400);
  }

  const inviteeName = String(body.inviteeName || '').trim().slice(0, 120);
  if (!inviteeName) {
    return jsonResp({ error: 'Vul de naam van het familielid in.' }, 400);
  }
  const first = inviteeName.split(/\s+/)[0] || inviteeName;
  const relation = String(body.relation || 'Familie').trim().slice(0, 80);
  const greeting = String(body.greeting || `Hoi ${first}`).trim().slice(0, 80);
  const role: 'admin' | 'member' = body.role === 'admin' ? 'admin' : 'member';
  const config = await getArchiveConfig(db);
  const rawTrees = normalizeTreeScopes(body.allowedTrees, config);
  if (role === 'member' && rawTrees.length === 0) {
    return jsonResp({ error: 'Kies minstens één stamboom voor deze uitnodiging.' }, 400);
  }
  const allowedTrees: TreeScope[] = role === 'admin' && rawTrees.length === 0 ? scopeIds(config) : rawTrees;
  const defaultRootId = typeof body.defaultRootId === 'string' && body.defaultRootId.trim()
    ? body.defaultRootId.trim().slice(0, 120)
    : '';
  const expiresInDays = Math.max(1, Math.min(90, Math.round(Number(body.expiresInDays) || 30)));

  const id = `inv_${Date.now().toString(36)}_${randomB64Url(6)}`;
  const rawToken = randomB64Url(32);
  const tokenHash = await hashInviteToken(rawToken);
  const nowIso = new Date().toISOString();
  const expiresAt = new Date(Date.now() + expiresInDays * 86_400_000).toISOString();

  await db
    .prepare(
      `INSERT INTO invite_links
       (id, token_hash, invitee_name, relation, greeting, role, allowed_trees, default_root_id, created_by, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      id,
      tokenHash,
      inviteeName,
      relation,
      greeting,
      role,
      JSON.stringify(allowedTrees),
      defaultRootId,
      actorEmail.toLowerCase(),
      nowIso,
      expiresAt,
    )
    .run();

  await logActivity(db, {
    userEmail: actorEmail,
    userName: actorName,
    userRole: 'admin',
    eventType: 'invite_created',
    targetType: 'invite',
    targetId: id,
    targetLabel: inviteeName,
    metadata: { allowedTrees, role, expiresInDays },
  });

  const inviteUrl = `${url.origin}/uitnodiging/${rawToken}`;
  const title = archiveTitle?.trim() || (body.lang === 'en' ? 'The Family Archive' : 'Het Familiearchief');
  const waText = body.lang === 'en'
    ? `You’re invited to ${title} on ${url.host}. Use your personal link to explore family photos and stories. Please keep it private.\n${inviteUrl}`
    : `Je bent uitgenodigd voor ${title} op ${url.host}. Via deze persoonlijke link bekijk je familiefoto’s en verhalen. Houd de link voor jezelf.\n${inviteUrl}`;
  const whatsappUrl = `https://wa.me/?text=${encodeURIComponent(waText)}`;

  return jsonResp({
    ok: true,
    invite: {
      id,
      inviteeName,
      relation,
      greeting,
      role,
      allowedTrees,
      defaultRootId: defaultRootId || null,
      expiresAt,
      status: 'active' as InviteStatus,
      url: inviteUrl,
      whatsappUrl,
    },
  });
}

export async function handleAdminListInvites(db: D1Database): Promise<Response> {
  const res = await db
    .prepare(
      `SELECT id, token_hash, invitee_name, relation, greeting, role, allowed_trees, default_root_id,
              created_by, created_at, expires_at, claimed_at, claimed_email, revoked_at
       FROM invite_links
       ORDER BY created_at DESC
       LIMIT 100`,
    )
    .all<InviteRow>();

  const config = await getArchiveConfig(db);
  const invites = (res.results || []).map((row) => formatInviteForAdmin(row, config));
  return jsonResp({ invites, count: invites.length });
}

export async function handleAdminRevokeInvite(
  db: D1Database,
  inviteId: string,
): Promise<Response> {
  const nowIso = new Date().toISOString();
  const res = await db
    .prepare('UPDATE invite_links SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL')
    .bind(nowIso, inviteId)
    .run();
  if ((res.meta?.changes ?? 0) === 0) {
    return jsonResp({ error: 'Uitnodiging niet gevonden of al ingetrokken.' }, 404);
  }
  return jsonResp({ ok: true, id: inviteId, revokedAt: nowIso });
}

export async function handlePublicGetInvite(
  db: D1Database,
  token: string,
  googleEnabled: boolean,
): Promise<Response> {
  if (!token || token.length < 16 || token.length > 128) {
    return jsonResp({ valid: false, reason: 'not_found' }, 200);
  }
  const tokenHash = await hashInviteToken(token);
  const row = await findInviteByTokenHash(db, tokenHash);
  if (!row) {
    return jsonResp({ valid: false, reason: 'not_found' }, 200);
  }
  const status = computeInviteStatus(row);
  if (status !== 'active') {
    return jsonResp({ valid: false, reason: status }, 200);
  }
  // ZERO-LEAK: never return invitee PII (name, greeting, relation), allowedTrees, defaultRootId, or archive details before authentication!
  return jsonResp({
    valid: true,
    googleEnabled,
  });
}

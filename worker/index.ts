/**
 * First-party authentication, Cloudflare D1 permissions & strict multi-tree isolation
 *
 * - Neutral, zero-leak login page (never reveals which family tree before login)
 * - 1-click Google Sign-In (OAuth 2.0 + PKCE + verified email + avatar capture)
 * - Personalized Dutch email login (SafeLinks-safe magic link + 6-digit code via Resend)
 * - Cloudflare D1 stores users, admin roles, per-tree scopes,
 *   audit logs, and the centralized source_documents catalog
 * - Strict server-side branch filtering on GET /api/archive and per-asset scope checks
 *   on /documents/*, /portraits/*, /artifacts/*, and /sources/* (fail-closed)
 * - Dual-mode Admin API (/api/admin/*): in-app UI for admins with
 *   CSRF origin checks + Bearer token auth for the admin CLI & MCP
 */

import {
  scopeIds,
  treeScopeMeta,
  TreeScope,
  normalizeTreeScopes,
} from './treeFilter';
import {
  ArchiveStorageError,
  checkScopedArchiveEtag,
  computeArchiveScopeFingerprint,
  getArchiveConfig,
  getArchiveReadContext,
  getAssetScopesFromDb,
  getScopedArchiveDatasetFromDb,
  getScopedArchiveFromDb,
  getScopedArchiveResourceFromDb,
  getScopedArtifactDetailFromDb,
  getScopedStoryDetailFromDb,
  matchesArchiveEtag,
  type ArchiveReadContext,
  isAssetPathAllowed,
  updateArchiveConfigInDb,
  type UpdateArchiveConfigInput,
  type ArchiveSiteConfig,
} from './archiveDb';
import { getAvailableArchivistModels, runAgenticChat } from './chatEngine';
import { handleVoiceLiveWebSocket } from './voiceLive';
import { handleArchivistTts } from './tts';
import { handleAdminActivityGet, handleTelemetryPost, logActivity } from './telemetry';
import {
  claimInviteAtomically,
  computeInviteStatus,
  findInviteByTokenHash,
  handleAdminCreateInvite,
  handleAdminListInvites,
  handleAdminRevokeInvite,
  handlePublicGetInvite,
  hashInviteToken,
} from './invites';
import {
  handleAdminListContributions,
  handleAdminReviewContribution,
  handleContributionUpload,
  handleCreateContribution,
  handleGetContributionAttachment,
  handleListMyContributions,
} from './contributions';
import { servePrivateMediaR2First } from './mediaR2';
import type { ChatRequestBody } from './chatTypes';

export interface Env {
  ASSETS: Fetcher;
  MEDIA_BUCKET?: R2Bucket;
  AUTH_KV: KVNamespace;
  DB: D1Database;
  SESSION_SECRET: string;
  ADMIN_EMAILS?: string;
  ARCHIVE_TITLE?: string;
  ADMIN_API_SECRET: string;
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET: string;
  RESEND_API_KEY: string;
  MAIL_FROM: string;
  MAIL_REPLY_TO: string;
  ANTHROPIC_API_KEY?: string;
  GEMINI_API_KEY?: string;
  ARCHIVIST_MODEL?: string;
  POSTHOG_KEY?: string;
  POSTHOG_HOST?: string;
}

export type MemberRole = 'admin' | 'member';

export interface FamilyMember {
  email: string;
  name: string;
  greeting: string;
  relation: string;
  role: MemberRole;
  allowedTrees: TreeScope[];
  defaultRootId?: string | null;
  avatarUrl?: string | null;
  addedAt: string;
  updatedAt?: string;
  lastLoginAt?: string | null;
}

interface D1UserRow {
  email: string;
  name: string;
  greeting: string;
  relation: string | null;
  role: string;
  allowed_trees: string;
  default_root_id: string | null;
  avatar_url: string | null;
  added_at: string;
  updated_at: string;
  last_login_at: string | null;
}

interface SessionPayload {
  email: string;
  method: 'google' | 'email_code' | 'email_link';
  exp: number;
  jti: string;
}

interface OAuthStatePayload {
  state: string;
  verifier: string;
  exp: number;
  inviteTokenHash?: string;
}

interface OtpRecord {
  codeHash: string;
  magicHash: string;
  attempts: number;
  createdAt: number;
  expiresAt: number;
}

interface AuditEntry {
  at: string;
  email: string;
  name: string;
  method: string;
  detail?: string;
  ipCountry?: string;
}

const SESSION_COOKIE = '__Host-archive_session';
const OAUTH_STATE_COOKIE = '__Host-archive_oauth';
const INVITE_UI_COOKIE = '__Host-archive_invite_ui';
const SESSION_TTL_S = 30 * 24 * 60 * 60; // 30 days
const OTP_TTL_S = 15 * 60; // 15 minutes
const OAUTH_STATE_TTL_S = 10 * 60; // 10 minutes
const RESEND_COOLDOWN_MS = 30_000;
const MAX_OTP_ATTEMPTS = 5;

function getProtectedAdminEmails(env: Env): Set<string> {
  const emails = (env.ADMIN_EMAILS || '').split(',').map((email) => email.trim().toLowerCase());
  return new Set(emails.filter((email) => /^[^@\s]+@[^@\s]+$/.test(email)));
}

function bootstrapAdmin(email: string, scopes: TreeScope[]): FamilyMember {
  return {
    email, name: 'Beheerder', greeting: 'Hallo', relation: 'Beheerder',
    role: 'admin', allowedTrees: scopes, addedAt: new Date().toISOString(),
  };
}

const enc = new TextEncoder();
const dec = new TextDecoder();

// ---------------------------------------------------------------------------
// Crypto & Encoding Utilities
// ---------------------------------------------------------------------------
function toB64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromB64Url(s: string): Uint8Array<ArrayBuffer> {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function randomB64Url(len = 32): string {
  const buf = new Uint8Array(len);
  crypto.getRandomValues(buf);
  return toB64Url(buf);
}

function generateSixDigitCode(): string {
  const limit = Math.floor(0x100000000 / 1_000_000) * 1_000_000;
  const buf = new Uint32Array(1);
  while (true) {
    crypto.getRandomValues(buf);
    if (buf[0]! < limit) return String(buf[0]! % 1_000_000).padStart(6, '0');
  }
}

async function sha256Hex(input: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(input)));
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function sha256B64Url(input: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(input)));
  return toB64Url(digest);
}

async function hmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

async function signJson<T extends object>(secret: string, obj: T): Promise<string> {
  const payload = toB64Url(enc.encode(JSON.stringify(obj)));
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', await hmacKey(secret), enc.encode(payload)));
  return `${payload}.${toB64Url(sig)}`;
}

async function verifyJson<T>(secret: string, token: string): Promise<T | null> {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sigB64] = parts as [string, string];
  try {
    const sig = fromB64Url(sigB64);
    const ok = await crypto.subtle.verify('HMAC', await hmacKey(secret), sig, enc.encode(payload));
    if (!ok) return null;
    return JSON.parse(dec.decode(fromB64Url(payload))) as T;
  } catch {
    return null;
  }
}

function timingSafeStrEqual(a: string, b: string): boolean {
  const xa = enc.encode(a);
  const xb = enc.encode(b);
  if (xa.byteLength !== xb.byteLength) {
    crypto.subtle.timingSafeEqual(xa, xa);
    return false;
  }
  return crypto.subtle.timingSafeEqual(xa, xb);
}

function readCookie(req: Request, name: string): string | null {
  const raw = req.headers.get('cookie') ?? '';
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    if (part.slice(0, idx).trim() === name) return part.slice(idx + 1).trim();
  }
  return null;
}

function setCookieHeader(name: string, value: string, maxAge: number, path = '/'): string {
  return `${name}=${value}; HttpOnly; Secure; SameSite=Lax; Path=${path}; Max-Age=${maxAge}`;
}

function escapeHtml(s: string): string {
  return s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function isSafeGoogleAvatar(url: unknown): string | null {
  if (typeof url !== 'string') return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') return null;
    if (
      parsed.hostname.endsWith('.googleusercontent.com') ||
      parsed.hostname === 'lh3.googleusercontent.com'
    ) {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function isSameOriginMutation(req: Request, url: URL): boolean {
  const origin = req.headers.get('origin');
  if (origin) return origin === url.origin;
  const secFetchSite = req.headers.get('sec-fetch-site');
  if (secFetchSite) return secFetchSite === 'same-origin';
  return false;
}

// ---------------------------------------------------------------------------
// Cloudflare D1 Data Layer (Users, Permissions, Audit Logs, Source Catalog)
// ---------------------------------------------------------------------------
function rowToMember(row: D1UserRow, config: ArchiveSiteConfig): FamilyMember {
  let trees: TreeScope[] = [];
  try {
    trees = normalizeTreeScopes(JSON.parse(row.allowed_trees), config);
  } catch {
    trees = [];
  }
  const role: MemberRole = row.role === 'admin' ? 'admin' : 'member';
  return {
    email: row.email.toLowerCase(),
    name: row.name,
    greeting: row.greeting,
    relation: row.relation ?? '',
    role,
    allowedTrees: trees,
    defaultRootId: row.default_root_id,
    avatarUrl: row.avatar_url,
    addedAt: row.added_at,
    updatedAt: row.updated_at,
    lastLoginAt: row.last_login_at,
  };
}

const KV_OVERLAY_KEY = 'd1fallback:members_overlay';
const KV_AUDIT_KEY = 'd1fallback:audit_logs';

interface MemberOverlayStore {
  upserts: Record<string, FamilyMember>;
  deletes: string[];
}

class MembershipStorageError extends Error {}

async function readMemberOverlay(env: Env): Promise<MemberOverlayStore> {
  try {
    const raw = await env.AUTH_KV.get(KV_OVERLAY_KEY);
    if (raw === null) return { upserts: {}, deletes: [] };
    const parsed = JSON.parse(raw) as MemberOverlayStore;
    if (!parsed?.upserts || typeof parsed.upserts !== 'object' || Array.isArray(parsed.upserts) ||
        !Array.isArray(parsed.deletes) || parsed.deletes.some((email) => typeof email !== 'string')) {
      throw new Error('Invalid membership overlay');
    }
    parsed.deletes = parsed.deletes.map((email) => email.trim().toLowerCase());
    return parsed;
  } catch (cause) {
    throw new MembershipStorageError('Cannot read membership revocations', { cause });
  }
}

async function writeMemberOverlay(env: Env, store: MemberOverlayStore): Promise<void> {
  try {
    await env.AUTH_KV.put(KV_OVERLAY_KEY, JSON.stringify(store));
  } catch (cause) {
    throw new MembershipStorageError('Cannot persist membership changes', { cause });
  }
}

async function readLoginMetaOverlay(env: Env, email: string): Promise<{ avatarUrl?: string | null; lastLoginAt?: string | null } | null> {
  try {
    const raw = await env.AUTH_KV.get(`loginmeta:${email.toLowerCase()}`);
    if (!raw) return null;
    return JSON.parse(raw) as { avatarUrl?: string | null; lastLoginAt?: string | null };
  } catch {
    return null;
  }
}

function applyMemberScopes(m: FamilyMember, admins: Set<string>, config: ArchiveSiteConfig): FamilyMember {
  const email = m.email.toLowerCase();
  const role = admins.has(email) ? 'admin' : m.role;
  const allowedTrees = admins.has(email) || (role === 'admin' && m.allowedTrees?.length === 0)
    ? scopeIds(config) : normalizeTreeScopes(m.allowedTrees, config);
  return { ...m, email, role, allowedTrees };
}

async function getMembers(env: Env): Promise<FamilyMember[]> {
  const config = await getArchiveConfig(env.DB);
  const admins = getProtectedAdminEmails(env);
  const byEmail = new Map<string, FamilyMember>();
  try {
    const res = await env.DB.prepare(
      `SELECT email, name, greeting, relation, role, allowed_trees, default_root_id, avatar_url, added_at, updated_at, last_login_at
       FROM users
       ORDER BY CASE WHEN role = 'admin' THEN 0 ELSE 1 END, added_at ASC, email ASC`,
    ).all<D1UserRow>();
    for (const r of res.results ?? []) {
      const m = rowToMember(r, config);
      byEmail.set(m.email, m);
    }
  } catch (err) {
    console.error('getMembers D1 fallback:', err);
  }
  const overlay = await readMemberOverlay(env);
  for (const [email, m] of Object.entries(overlay.upserts)) {
    const norm = email.toLowerCase();
    byEmail.set(norm, { ...byEmail.get(norm), ...m, email: norm });
  }
  for (const email of overlay.deletes) byEmail.delete(email);
  for (const email of admins) {
    if (!byEmail.has(email)) byEmail.set(email, bootstrapAdmin(email, scopeIds(config)));
  }
  const list = Array.from(byEmail.values(), (m) => applyMemberScopes(m, admins, config));
  // Enrich with KV login metadata (Google avatars / lastLoginAt saved while D1 write quota was full)
  const enriched = await Promise.all(
    list.map(async (m) => {
      const lm = await readLoginMetaOverlay(env, m.email);
      if (!lm) return m;
      return {
        ...m,
        avatarUrl: lm.avatarUrl || m.avatarUrl || null,
        lastLoginAt: lm.lastLoginAt && (!m.lastLoginAt || lm.lastLoginAt > m.lastLoginAt) ? lm.lastLoginAt : m.lastLoginAt,
      };
    }),
  );
  return enriched.sort((a, b) => {
    if (a.role !== b.role) return a.role === 'admin' ? -1 : 1;
    return a.email.localeCompare(b.email);
  });
}

async function findMember(
  env: Env, email: unknown, knownOverlay?: MemberOverlayStore, knownConfig?: ArchiveSiteConfig,
): Promise<FamilyMember | null> {
  if (typeof email !== 'string') return null;
  const norm = email.trim().toLowerCase();
  if (!norm) return null;

  let member: FamilyMember | null = null;
  let overlay: MemberOverlayStore;
  try {
    overlay = knownOverlay ?? await readMemberOverlay(env);
  } catch {
    // A D1 row alone does not establish that the account is still active.
    return null;
  }
  const admins = getProtectedAdminEmails(env);
  if (overlay.deletes.includes(norm) && !admins.has(norm)) return null;
  const config = knownConfig ?? await getArchiveConfig(env.DB);
  try {
    const row = await env.DB.prepare(
      `SELECT email, name, greeting, relation, role, allowed_trees, default_root_id, avatar_url, added_at, updated_at, last_login_at
       FROM users WHERE LOWER(email) = ? LIMIT 1`,
    )
      .bind(norm)
      .first<D1UserRow>();
    if (row) member = rowToMember(row, config);
  } catch (err) {
    if (knownOverlay && !overlay.upserts[norm] && !admins.has(norm)) {
      throw new MembershipStorageError('Cannot verify current membership', { cause: err });
    }
    console.error('findMember D1 read failed, checking KV and bootstrap admins:', err);
  }
  if (overlay.upserts[norm]) member = { ...member, ...overlay.upserts[norm]!, email: norm };
  if (!member && admins.has(norm)) member = bootstrapAdmin(norm, scopeIds(config));
  if (!member) return null;
  member = applyMemberScopes(member, admins, config);

  const lm = await readLoginMetaOverlay(env, norm);
  if (lm) {
    if (lm.avatarUrl && !member.avatarUrl) member = { ...member, avatarUrl: lm.avatarUrl };
    if (lm.lastLoginAt && (!member.lastLoginAt || lm.lastLoginAt > member.lastLoginAt)) {
      member = { ...member, lastLoginAt: lm.lastLoginAt };
    }
  }
  return member;
}

async function upsertMember(
  env: Env,
  input: {
    email: string;
    name: string;
    greeting: string;
    relation: string;
    role: MemberRole;
    allowedTrees: TreeScope[];
    defaultRootId?: string | null;
  },
): Promise<{ member: FamilyMember; updated: boolean }> {
  const email = input.email.trim().toLowerCase();
  const overlay = await readMemberOverlay(env);
  const existing = await findMember(env, email, overlay);
  const now = new Date().toISOString();
  const { role: effectiveRole, allowedTrees: effectiveTrees } = applyMemberScopes(
    { ...input, email, addedAt: now }, getProtectedAdminEmails(env), await getArchiveConfig(env.DB),
  );

  const built: FamilyMember = {
    email,
    name: input.name,
    greeting: input.greeting,
    relation: input.relation,
    role: effectiveRole,
    allowedTrees: effectiveTrees,
    defaultRootId: input.defaultRootId ?? null,
    avatarUrl: existing?.avatarUrl ?? null,
    addedAt: existing?.addedAt ?? now,
    updatedAt: now,
    lastLoginAt: existing?.lastLoginAt ?? null,
  };

  let d1Ok = false;
  try {
    const result = await env.DB.prepare(
      `INSERT INTO users (email, name, greeting, relation, role, allowed_trees, default_root_id, avatar_url, added_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)
       ON CONFLICT(email) DO UPDATE SET
         name = excluded.name,
         greeting = excluded.greeting,
         relation = excluded.relation,
         role = excluded.role,
         allowed_trees = excluded.allowed_trees,
         default_root_id = excluded.default_root_id,
         updated_at = excluded.updated_at`,
    )
      .bind(
        email,
        input.name,
        input.greeting,
        input.relation,
        effectiveRole,
        JSON.stringify(effectiveTrees),
        input.defaultRootId ?? null,
        existing?.addedAt ?? now,
        now,
      )
      .run();
    d1Ok = result.success;
  } catch (err) {
    console.error('upsertMember D1 write failed, saving to KV fallback:', err);
  }

  // A stale KV upsert or tombstone would supersede a successful D1 write.
  if (d1Ok && !overlay.upserts[email] && !overlay.deletes.includes(email)) {
    return { member: built, updated: !!existing };
  }
  overlay.deletes = overlay.deletes.filter((e) => e !== email);
  if (d1Ok) {
    delete overlay.upserts[email];
  } else {
    overlay.upserts[email] = built;
  }
  await writeMemberOverlay(env, overlay);

  return { member: built, updated: !!existing };
}

async function deleteMember(env: Env, email: string): Promise<boolean> {
  const norm = email.trim().toLowerCase();
  const overlay = await readMemberOverlay(env);
  const existing = await findMember(env, norm, overlay);
  if (!existing) return false;
  let d1Ok = false;
  try {
    const result = await env.DB.prepare('DELETE FROM users WHERE LOWER(email) = ?').bind(norm).run();
    d1Ok = result.success;
  } catch (err) {
    console.error('deleteMember D1 write failed, recording in KV fallback:', err);
  }
  if (d1Ok && !overlay.upserts[norm]) return true;
  delete overlay.upserts[norm];
  if (!d1Ok && !overlay.deletes.includes(norm)) {
    overlay.deletes.push(norm);
  }
  await writeMemberOverlay(env, overlay);
  return true;
}

async function recordLoginMeta(env: Env, email: string, avatarUrl?: string | null): Promise<void> {
  const norm = email.toLowerCase();
  const now = new Date().toISOString();
  try {
    const prev = (await readLoginMetaOverlay(env, norm)) ?? {};
    await env.AUTH_KV.put(
      `loginmeta:${norm}`,
      JSON.stringify({ avatarUrl: avatarUrl || prev.avatarUrl || null, lastLoginAt: now }),
    );
  } catch (err) {
    console.error('recordLoginMeta KV warning:', err);
  }
  try {
    if (avatarUrl) {
      await env.DB.prepare('UPDATE users SET last_login_at = ?, avatar_url = ?, updated_at = ? WHERE LOWER(email) = ?')
        .bind(now, avatarUrl, now, norm)
        .run();
    } else {
      await env.DB.prepare('UPDATE users SET last_login_at = ? WHERE LOWER(email) = ?')
        .bind(now, norm)
        .run();
    }
  } catch (err) {
    console.error('recordLoginMeta D1 non-fatal warning:', err);
  }
}

async function recordAudit(env: Env, entry: AuditEntry): Promise<void> {
  try {
    await env.DB.prepare(
      'INSERT INTO audit_logs (at, email, name, method, detail, ip_country) VALUES (?, ?, ?, ?, ?, ?)',
    )
      .bind(entry.at, entry.email, entry.name, entry.method, entry.detail ?? null, entry.ipCountry ?? null)
      .run();
    return;
  } catch (err) {
    console.error('recordAudit D1 fallback to KV:', err);
  }
  try {
    const raw = await env.AUTH_KV.get(KV_AUDIT_KEY);
    const list = raw ? (JSON.parse(raw) as AuditEntry[]) : [];
    list.unshift(entry);
    await env.AUTH_KV.put(KV_AUDIT_KEY, JSON.stringify(list.slice(0, 100)));
  } catch (err) {
    console.error('recordAudit KV warning:', err);
  }
}

async function checkIpRateLimit(env: Env, req: Request, bucket: string, maxPerWindow: number): Promise<boolean> {
  const ip = req.headers.get('cf-connecting-ip') ?? 'unknown';
  const ipHash = (await sha256Hex(`${bucket}:${ip}`)).slice(0, 24);
  const key = `rl:${bucket}:${ipHash}`;
  const raw = await env.AUTH_KV.get(key);
  const count = raw ? Number(raw) : 0;
  if (count >= maxPerWindow) return false;
  await env.AUTH_KV.put(key, String(count + 1), { expirationTtl: 900 });
  return true;
}

// ---------------------------------------------------------------------------
// Session Authentication
// ---------------------------------------------------------------------------
async function createSessionCookie(env: Env, email: string, method: SessionPayload['method']): Promise<string> {
  const payload: SessionPayload = {
    email: email.toLowerCase(),
    method,
    exp: Math.floor(Date.now() / 1000) + SESSION_TTL_S,
    jti: randomB64Url(12),
  };
  const token = await signJson(env.SESSION_SECRET, payload);
  return setCookieHeader(SESSION_COOKIE, token, SESSION_TTL_S, '/');
}

async function authenticateRequest(
  env: Env,
  req: Request,
  archiveRead = false,
): Promise<{ session: SessionPayload; member: FamilyMember; archiveContext?: ArchiveReadContext } | null> {
  if (!env.SESSION_SECRET) return null;
  const token = readCookie(req, SESSION_COOKIE);
  if (!token) return null;
  const payload = await verifyJson<SessionPayload & { sub?: unknown }>(env.SESSION_SECRET, token);
  if (!payload || typeof payload !== 'object') return null;
  if (typeof payload.exp !== 'number' || payload.exp <= Math.floor(Date.now() / 1000)) return null;
  const rawEmail = typeof payload.email === 'string' ? payload.email : typeof payload.sub === 'string' ? payload.sub : null;
  if (!rawEmail) return null;
  const archiveContext = archiveRead ? await getArchiveReadContext(env.DB) : undefined;
  const member = await findMember(env, rawEmail, undefined, archiveContext?.config);
  if (!member) return null;
  return {
    archiveContext,
    session: {
      email: member.email,
      method: payload.method === 'google' || payload.method === 'email_code' || payload.method === 'email_link' ? payload.method : 'google',
      exp: payload.exp,
      jti: typeof payload.jti === 'string' ? payload.jti : '',
    },
    member,
  };
}

// ---------------------------------------------------------------------------
// Personalized Dutch Email Login via Resend
// ---------------------------------------------------------------------------
function formatCodeDisplay(code: string): string {
  return `${code.slice(0, 3)} ${code.slice(3)}`;
}

async function sendFamilyLoginEmail(
  env: Env,
  member: FamilyMember,
  code: string,
  magicUrl: string,
  mode: 'login' | 'invite' = 'login',
): Promise<void> {
  const url = new URL(magicUrl);
  const title = env.ARCHIVE_TITLE?.trim() || 'Het Familiearchief';
  const spacedCode = formatCodeDisplay(code);
  const greeting = member.greeting?.trim() || `Hoi ${member.name.split(' ')[0] || 'daar'}`;
  const scopes = treeScopeMeta(await getArchiveConfig(env.DB));
  const treeNames = member.allowedTrees
    .map((t) => scopes.find((s) => s.id === t)?.label)
    .filter(Boolean);
  const treeLineHtml =
    treeNames.length > 0
      ? `Je hebt toegang tot: <strong>${escapeHtml(treeNames.join(' · '))}</strong>.`
      : '';
  const treeLineText = treeNames.length > 0 ? `Je hebt toegang tot: ${treeNames.join(' · ')}.` : '';

  const subject =
    mode === 'invite'
      ? `Uitnodiging voor ${title}`
      : `Je inlogcode voor ${title}: ${spacedCode}`;

  const introHtml =
    mode === 'invite'
      ? `We hebben de afgelopen tijd onze familiegeschiedenis uitgezocht en gebundeld in een besloten online stamboom — met geverifieerde archiefakten, familiefoto's, brieven en verhalen. ${treeLineHtml}`
      : `Wat leuk dat je even binnenkijkt in de stamboom. Met de knop hieronder open je direct jouw gedeelde overzicht. ${treeLineHtml}`;

  const html = `<!doctype html>
<html lang="nl">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#F9F8F4;color:#1C1A17;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#F9F8F4;padding:36px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:540px;background-color:#FFFFFF;border:1px solid #E8E4DA;border-radius:18px;overflow:hidden;box-shadow:0 12px 36px rgba(28,26,23,0.06);">
          <tr>
            <td style="padding:34px 36px 22px 36px;border-bottom:1px solid #F1EEE6;text-align:center;">
              <div style="font-size:11px;letter-spacing:0.16em;text-transform:uppercase;color:#8C867B;font-weight:600;margin-bottom:8px;">
                Besloten familiearchief
              </div>
              <h1 style="margin:0;font-family:Georgia,'Times New Roman',serif;font-weight:400;font-style:italic;font-size:28px;line-height:1.2;color:#1C1A17;">
                ${escapeHtml(title)}
              </h1>
            </td>
          </tr>
          <tr>
            <td style="padding:32px 36px 28px 36px;">
              <p style="margin:0 0 16px 0;font-size:16px;line-height:1.6;color:#1C1A17;font-weight:500;">
                ${escapeHtml(greeting)},
              </p>
              <p style="margin:0 0 24px 0;font-size:15px;line-height:1.68;color:#3D3A34;">
                ${introHtml}
              </p>

              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:0 0 24px 0;">
                <tr>
                  <td align="center">
                    <a href="${escapeHtml(magicUrl)}" style="display:inline-block;background-color:#1C1A17;color:#FAF9F5;text-decoration:none;font-size:15px;font-weight:600;padding:14px 28px;border-radius:999px;letter-spacing:0.01em;">
                      Open de stamboom &rarr;
                    </a>
                  </td>
                </tr>
              </table>

              <div style="background-color:#FAF9F5;border:1px solid #ECE8DF;border-radius:14px;padding:18px 20px;text-align:center;margin:0 0 24px 0;">
                <div style="font-size:11px;letter-spacing:0.1em;text-transform:uppercase;color:#7B756A;margin-bottom:8px;">
                  Of vul deze eenmalige code in
                </div>
                <div style="font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:28px;font-weight:700;letter-spacing:0.22em;color:#1C1A17;padding-left:0.22em;">
                  ${escapeHtml(spacedCode)}
                </div>
                <div style="font-size:12px;color:#8C867B;margin-top:8px;">
                  15 minuten geldig &middot; daarna blijf je 30 dagen ingelogd
                </div>
              </div>

              <p style="margin:0 0 16px 0;font-size:14px;line-height:1.65;color:#5C5850;">
                Tip: heb je een Gmail- of Google-account? Dan kun je op de inlogpagina ook direct met één klik via <strong>Doorgaan met Google</strong> naar binnen.
              </p>
              <p style="margin:0;font-size:14px;line-height:1.65;color:#3D3A34;">
                Heb je mooie verhalen, oude foto's of aanvullingen? Beantwoord gerust deze e-mail!
                <br /><br />
                Hartelijke groet,<br />
                <strong>${escapeHtml(title)}</strong>
              </p>
            </td>
          </tr>
          <tr>
            <td style="padding:18px 36px;background-color:#FAF9F5;border-top:1px solid #F1EEE6;text-align:center;">
              <div style="font-size:12px;color:#8C867B;">
                ${escapeHtml(url.host)} &middot; Alleen toegankelijk op uitnodiging
              </div>
              <div style="font-size:11px;color:#ABA599;margin-top:4px;">
                Heb je deze aanvraag niet zelf gedaan? Dan kun je deze e-mail rustig negeren.
              </div>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  const text = [
    `${greeting},`,
    '',
    mode === 'invite'
      ? `We hebben onze familiegeschiedenis gebundeld in een besloten online stamboom. ${treeLineText}`
      : `Wat leuk dat je een kijkje neemt in de stamboom. ${treeLineText}`,
    '',
    'Open de stamboom direct via deze persoonlijke link:',
    magicUrl,
    '',
    `Of vul deze eenmalige code in op ${url.host}: ${spacedCode}`,
    '(15 minuten geldig · daarna blijf je 30 dagen ingelogd)',
    '',
    'Heb je aanvullingen, foto\'s of verhalen? Beantwoord gerust deze e-mail.',
    '',
    'Hartelijke groet,',
    title,
  ].join('\n');

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: env.MAIL_FROM,
      to: [member.email],
      reply_to: env.MAIL_REPLY_TO,
      subject,
      html,
      text,
    }),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Resend failed (${res.status}): ${errText.slice(0, 240)}`);
  }
}

// ---------------------------------------------------------------------------
// Neutral Museum-Grade Login Page (ZERO family names revealed before login)
// ---------------------------------------------------------------------------
function renderLoginPage(errorCode: string | null, prefillEmail = ''): Response {
  const errorMessages: Record<string, string> = {
    not_allowed:
      'Dit e-mailadres heeft nog geen toegang. Neem contact op met de beheerder om toegang te krijgen.',
    oauth_failed:
      'Inloggen met Google is even niet gelukt. Probeer het opnieuw of kies voor een persoonlijke e-mailcode.',
    invalid_state: 'De inlogsessie is verlopen. Probeer nog een keer in te loggen.',
    cancelled: 'Inloggen met Google is geannuleerd.',
    magic_expired:
      'Deze inloglink is verlopen of al gebruikt. Vul hieronder je e-mailadres in voor een nieuwe link.',
    provider_unavailable: 'Inloggen met Google is tijdelijk niet beschikbaar. Gebruik je e-mailadres.',
  };
  const errMsg = errorCode ? errorMessages[errorCode] ?? 'Inloggen is niet gelukt. Probeer het opnieuw.' : '';

  const html = `<!doctype html>
<html lang="nl">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <meta name="robots" content="noindex, nofollow, noarchive" />
  <title>Stamboom — Inloggen</title>
  <link rel="icon" type="image/svg+xml" href="/favicon.svg?v=2" />
  <link rel="icon" href="/favicon.ico?v=2" sizes="16x16 32x32 48x48" />
  <link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png?v=2" />
  <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png?v=2" />
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=Playfair+Display:ital,wght@0,400;0,500;1,400&display=swap" rel="stylesheet" />
  <style>
    *, *::before, *::after { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      min-height: 100vh;
      background: #F9F8F4;
      color: #1C1A17;
      font-family: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif;
      -webkit-font-smoothing: antialiased;
    }
    body {
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px 16px;
      background-image:
        radial-gradient(circle at 20% 15%, rgba(212, 198, 173, 0.22), transparent 46%),
        radial-gradient(circle at 82% 85%, rgba(169, 196, 187, 0.20), transparent 48%);
      background-attachment: fixed;
    }
    .card {
      width: 100%;
      max-width: 430px;
      background: #FFFFFF;
      border: 1px solid #EAE6DC;
      border-radius: 24px;
      box-shadow: 0 22px 60px rgba(28, 26, 23, 0.08), 0 2px 10px rgba(28, 26, 23, 0.03);
      padding: 38px 34px 32px;
    }
    .crest {
      width: 44px;
      height: 44px;
      margin: 0 auto 14px;
      border-radius: 999px;
      background: #F4F1EA;
      border: 1px solid #E6E1D6;
      display: flex;
      align-items: center;
      justify-content: center;
      color: #5C564C;
    }
    .eyebrow {
      text-align: center;
      font-size: 10.5px;
      font-weight: 600;
      letter-spacing: 0.16em;
      text-transform: uppercase;
      color: #8C867B;
      margin-bottom: 8px;
    }
    h1 {
      margin: 0;
      text-align: center;
      font-family: 'Playfair Display', Georgia, serif;
      font-style: italic;
      font-weight: 400;
      font-size: 31px;
      line-height: 1.18;
      color: #1C1A17;
    }
    .subtitle {
      margin: 10px 0 26px;
      text-align: center;
      font-size: 13.5px;
      line-height: 1.55;
      color: #6B665D;
    }
    .alert {
      margin-bottom: 18px;
      padding: 12px 14px;
      border-radius: 12px;
      font-size: 13px;
      line-height: 1.48;
      background: #FDF3F1;
      border: 1px solid #F0D2CB;
      color: #8A3A2B;
    }
    .alert.success {
      background: #EFF7F4;
      border-color: #CCE5DC;
      color: #245748;
    }
    .btn-google {
      width: 100%;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 10px;
      padding: 12px 16px;
      border-radius: 999px;
      border: 1px solid #DFDAD0;
      background: #FFFFFF;
      color: #1C1A17;
      font-family: inherit;
      font-size: 14px;
      font-weight: 500;
      text-decoration: none;
      cursor: pointer;
      transition: background 0.15s ease, border-color 0.15s ease, box-shadow 0.15s ease;
    }
    .btn-google:hover {
      background: #FAF9F5;
      border-color: #CFC8BA;
      box-shadow: 0 2px 8px rgba(28, 26, 23, 0.05);
    }
    .divider {
      display: flex;
      align-items: center;
      gap: 12px;
      margin: 22px 0;
      font-size: 11.5px;
      color: #9A9488;
    }
    .divider::before, .divider::after {
      content: '';
      flex: 1;
      height: 1px;
      background: #ECE8DF;
    }
    label {
      display: block;
      font-size: 12px;
      font-weight: 500;
      color: #4C4840;
      margin-bottom: 7px;
    }
    input[type="email"], input[type="text"] {
      width: 100%;
      padding: 12px 14px;
      border-radius: 12px;
      border: 1px solid #DDD8CE;
      background: #FAF9F5;
      color: #1C1A17;
      font-family: inherit;
      font-size: 14.5px;
      outline: none;
      transition: border-color 0.15s ease, background 0.15s ease, box-shadow 0.15s ease;
    }
    input:focus {
      background: #FFFFFF;
      border-color: #1C1A17;
      box-shadow: 0 0 0 3px rgba(28, 26, 23, 0.08);
    }
    .code-input {
      text-align: center;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace !important;
      font-size: 24px !important;
      font-weight: 600;
      letter-spacing: 0.28em;
      padding-left: 0.35em !important;
    }
    .btn-primary {
      margin-top: 12px;
      width: 100%;
      padding: 12.5px 16px;
      border-radius: 999px;
      border: none;
      background: #1C1A17;
      color: #FAF9F5;
      font-family: inherit;
      font-size: 14px;
      font-weight: 500;
      cursor: pointer;
      transition: background 0.15s ease, opacity 0.15s ease;
    }
    .btn-primary:hover { background: #332F2A; }
    .btn-primary:disabled { opacity: 0.55; cursor: default; }
    .link-row {
      margin-top: 14px;
      display: flex;
      justify-content: space-between;
      font-size: 12px;
    }
    .link-btn {
      background: none;
      border: none;
      padding: 0;
      color: #6B665D;
      font-family: inherit;
      font-size: 12px;
      cursor: pointer;
      text-decoration: underline;
      text-underline-offset: 2px;
    }
    .link-btn:hover { color: #1C1A17; }
    .footer {
      margin-top: 26px;
      padding-top: 18px;
      border-top: 1px solid #F0ECE3;
      text-align: center;
      font-size: 11.5px;
      line-height: 1.5;
      color: #8C867B;
    }
    .hidden { display: none; }
  </style>
</head>
<body>
  <main class="card">
    <div class="crest" aria-hidden="true">
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
        <path d="M12 22V8" />
        <path d="M12 8C12 4.5 9.5 2 6 2c0 3.5 2.5 6 6 6Z" />
        <path d="M12 8c0-3.5 2.5-6 6-6 0 3.5-2.5 6-6 6Z" />
        <path d="M12 14c-3.5 0-6-2-6-5 3.5 0 6 2 6 5Z" />
        <path d="M12 14c3.5 0 6-2 6-5-3.5 0-6 2-6 5Z" />
        <path d="M8 22h8" />
      </svg>
    </div>
    <div class="eyebrow">Besloten familiearchief</div>
    <h1>Stamboom</h1>
    <p class="subtitle">Log in met je persoonlijke account om de stambomen en archiefstukken te bekijken die met jou zijn gedeeld.</p>

    <div id="alert-box" class="alert${errMsg ? '' : ' hidden'}">${escapeHtml(errMsg)}</div>

    <div id="step-email">
      <a class="btn-google" href="/api/auth/google">
        <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
          <path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.3h6.46a5.52 5.52 0 0 1-2.4 3.62v3h3.88c2.27-2.09 3.55-5.17 3.55-8.65z"/>
          <path fill="#34A853" d="M12 24c3.24 0 5.95-1.07 7.94-2.9l-3.88-3c-1.07.72-2.45 1.15-4.06 1.15-3.12 0-5.77-2.11-6.72-4.95H1.27v3.1A12 12 0 0 0 12 24z"/>
          <path fill="#FBBC05" d="M5.28 14.3a7.2 7.2 0 0 1 0-4.6V6.6H1.27a12 12 0 0 0 0 10.8l4.01-3.1z"/>
          <path fill="#EA4335" d="M12 4.75c1.76 0 3.34.61 4.59 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.27 6.6l4.01 3.1C6.23 6.86 8.88 4.75 12 4.75z"/>
        </svg>
        Doorgaan met Google
      </a>

      <div class="divider">of log in met je e-mailadres</div>

      <form id="email-form" novalidate>
        <label for="email-input">E-mailadres</label>
        <input id="email-input" name="email" type="email" autocomplete="email" placeholder="Je e-mailadres" value="${escapeHtml(prefillEmail)}" required />
        <button id="send-btn" class="btn-primary" type="submit">Stuur persoonlijke inloglink &amp; code</button>
      </form>
    </div>

    <div id="step-code" class="hidden">
      <div class="alert success" id="sent-banner">
        Als dit e-mailadres toegang heeft, ontvang je binnen enkele seconden een persoonlijke e-mail op <strong id="sent-email"></strong>. Klik op de knop in de e-mail of vul de 6-cijferige code hieronder in.
      </div>
      <form id="code-form" novalidate>
        <label for="code-input">6-cijferige inlogcode</label>
        <input id="code-input" class="code-input" name="code" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="7" placeholder="000 000" required />
        <button id="verify-btn" class="btn-primary" type="submit">Open de stamboom</button>
      </form>
      <div class="link-row">
        <button type="button" class="link-btn" id="change-email-btn">&larr; Ander e-mailadres</button>
        <button type="button" class="link-btn" id="resend-btn">Code opnieuw sturen</button>
      </div>
    </div>

    <div class="footer">
      Alleen toegankelijk op uitnodiging.<br />
      Geen toegang? Vraag de beheerder om je e-mailadres toe te voegen.
    </div>
  </main>

  <script>
    const alertBox = document.getElementById('alert-box');
    const stepEmail = document.getElementById('step-email');
    const stepCode = document.getElementById('step-code');
    const emailInput = document.getElementById('email-input');
    const codeInput = document.getElementById('code-input');
    const sentEmail = document.getElementById('sent-email');
    const sendBtn = document.getElementById('send-btn');
    const verifyBtn = document.getElementById('verify-btn');
    const resendBtn = document.getElementById('resend-btn');
    let activeEmail = '';

    function showError(msg) {
      alertBox.className = 'alert';
      alertBox.textContent = msg;
    }
    function clearAlert() {
      alertBox.className = 'alert hidden';
      alertBox.textContent = '';
    }

    async function requestCode(email) {
      clearAlert();
      sendBtn.disabled = true;
      resendBtn.disabled = true;
      sendBtn.textContent = 'Persoonlijke mail versturen...';
      try {
        const res = await fetch('/api/auth/email/request', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email }),
        });
        const data = await res.json();
        if (!res.ok) {
          showError(data.error || 'Er ging iets mis. Probeer het opnieuw.');
          return;
        }
        activeEmail = email;
        sentEmail.textContent = email;
        stepEmail.classList.add('hidden');
        stepCode.classList.remove('hidden');
        codeInput.value = '';
        codeInput.focus();
      } catch {
        showError('Geen verbinding. Controleer je internet en probeer opnieuw.');
      } finally {
        sendBtn.disabled = false;
        resendBtn.disabled = false;
        sendBtn.textContent = 'Stuur persoonlijke inloglink & code';
      }
    }

    document.getElementById('email-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const email = emailInput.value.trim().toLowerCase();
      if (!email || !email.includes('@')) {
        showError('Vul een geldig e-mailadres in.');
        return;
      }
      requestCode(email);
    });

    document.getElementById('change-email-btn').addEventListener('click', () => {
      clearAlert();
      stepCode.classList.add('hidden');
      stepEmail.classList.remove('hidden');
      emailInput.focus();
    });

    resendBtn.addEventListener('click', () => {
      if (activeEmail) requestCode(activeEmail);
    });

    codeInput.addEventListener('input', () => {
      const digits = codeInput.value.replace(/\\D/g, '').slice(0, 6);
      codeInput.value = digits.length > 3 ? digits.slice(0, 3) + ' ' + digits.slice(3) : digits;
    });

    document.getElementById('code-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      clearAlert();
      const code = codeInput.value.replace(/\\D/g, '');
      if (code.length !== 6) {
        showError('Vul alle 6 cijfers uit je e-mail in.');
        return;
      }
      verifyBtn.disabled = true;
      verifyBtn.textContent = 'Controleren...';
      try {
        const res = await fetch('/api/auth/email/verify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: activeEmail, code }),
        });
        const data = await res.json();
        if (!res.ok) {
          showError(data.error || 'Deze code klopt niet of is verlopen.');
          verifyBtn.disabled = false;
          verifyBtn.textContent = 'Open de stamboom';
          return;
        }
        window.location.href = data.redirect || '/';
      } catch {
        showError('Geen verbinding. Probeer het opnieuw.');
        verifyBtn.disabled = false;
        verifyBtn.textContent = 'Open de stamboom';
      }
    });
  </script>
</body>
</html>`;

  return new Response(html, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex, nofollow, noarchive',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'no-referrer',
    },
  });
}

function renderMagicConfirmPage(email: string, token: string, greeting: string): Response {
  const html = `<!doctype html>
<html lang="nl">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <meta name="robots" content="noindex, nofollow, noarchive" />
  <title>Welkom — Stamboom</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=Playfair+Display:ital,wght@0,400;1,400&display=swap" rel="stylesheet" />
  <style>
    html, body { margin:0; padding:0; min-height:100vh; background:#F9F8F4; color:#1C1A17; font-family:'Inter',-apple-system,sans-serif; }
    body { min-height:100vh; display:flex; align-items:center; justify-content:center; padding:24px 16px; }
    .card { width:100%; max-width:420px; background:#FFFFFF; border:1px solid #EAE6DC; border-radius:24px; padding:38px 34px; text-align:center; box-shadow:0 22px 60px rgba(28,26,23,0.08); }
    .eyebrow { font-size:10.5px; font-weight:600; letter-spacing:0.16em; text-transform:uppercase; color:#8C867B; margin-bottom:10px; }
    h1 { margin:0 0 12px; font-family:'Playfair Display',Georgia,serif; font-style:italic; font-weight:400; font-size:28px; color:#1C1A17; }
    p { margin:0 0 24px; font-size:14px; line-height:1.6; color:#5C5850; }
    button { width:100%; padding:13px 20px; border-radius:999px; border:none; background:#1C1A17; color:#FAF9F5; font-family:inherit; font-size:14.5px; font-weight:500; cursor:pointer; }
    button:hover { background:#332F2A; }
  </style>
</head>
<body>
  <main class="card">
    <div class="eyebrow">Besloten familiearchief</div>
    <h1>${escapeHtml(greeting)}!</h1>
    <p>Klik hieronder om je persoonlijke toegang te bevestigen en de stamboom direct te openen.</p>
    <form method="POST" action="/api/auth/email/magic">
      <input type="hidden" name="email" value="${escapeHtml(email)}" />
      <input type="hidden" name="token" value="${escapeHtml(token)}" />
      <button type="submit">Open de stamboom &rarr;</button>
    </form>
  </main>
</body>
</html>`;

  return new Response(html, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex, nofollow, noarchive',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'no-referrer',
    },
  });
}

// ---------------------------------------------------------------------------
// Google OAuth 2.0 + PKCE Handlers (with avatar capture)
// ---------------------------------------------------------------------------
async function handleGoogleStart(env: Env, req: Request, inviteTokenHash?: string): Promise<Response> {
  const url = new URL(req.url);
  if (!env.SESSION_SECRET || !env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
    return Response.redirect(`${url.origin}/login?error=provider_unavailable`, 302);
  }
  const state = randomB64Url(24);
  const verifier = randomB64Url(32);
  const challenge = await sha256B64Url(verifier);
  const signedState = await signJson<OAuthStatePayload>(env.SESSION_SECRET, {
    state,
    verifier,
    exp: Math.floor(Date.now() / 1000) + OAUTH_STATE_TTL_S,
    ...(inviteTokenHash ? { inviteTokenHash } : {}),
  });

  const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  authUrl.searchParams.set('client_id', env.GOOGLE_CLIENT_ID.trim());
  authUrl.searchParams.set('redirect_uri', `${url.origin}/api/auth/google/callback`);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('scope', 'openid email profile');
  authUrl.searchParams.set('state', state);
  authUrl.searchParams.set('code_challenge', challenge);
  authUrl.searchParams.set('code_challenge_method', 'S256');
  authUrl.searchParams.set('prompt', 'select_account');

  const headers = new Headers({ Location: authUrl.toString(), 'Cache-Control': 'no-store' });
  headers.append('Set-Cookie', setCookieHeader(OAUTH_STATE_COOKIE, signedState, OAUTH_STATE_TTL_S, '/'));
  return new Response(null, { status: 302, headers });
}

async function handleGoogleCallback(env: Env, req: Request): Promise<Response> {
  const url = new URL(req.url);
  const clearState = setCookieHeader(OAUTH_STATE_COOKIE, '', 0, '/');
  const fail = (errCode: string) => {
    const h = new Headers({ Location: `${url.origin}/login?error=${encodeURIComponent(errCode)}`, 'Cache-Control': 'no-store' });
    h.append('Set-Cookie', clearState);
    return new Response(null, { status: 302, headers: h });
  };

  if (url.searchParams.get('error')) return fail('cancelled');
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const rawStateCookie = readCookie(req, OAUTH_STATE_COOKIE);
  if (!code || !state || !rawStateCookie) return fail('invalid_state');

  const saved = await verifyJson<OAuthStatePayload>(env.SESSION_SECRET, rawStateCookie);
  if (!saved || saved.exp <= Math.floor(Date.now() / 1000) || !timingSafeStrEqual(saved.state, state)) {
    return fail('invalid_state');
  }

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID.trim(),
      client_secret: env.GOOGLE_CLIENT_SECRET.trim(),
      code,
      code_verifier: saved.verifier,
      grant_type: 'authorization_code',
      redirect_uri: `${url.origin}/api/auth/google/callback`,
    }),
  });
  if (!tokenRes.ok) return fail('oauth_failed');
  const tokenJson = (await tokenRes.json()) as { access_token?: string };
  if (!tokenJson.access_token) return fail('oauth_failed');

  const userRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
    headers: { Authorization: `Bearer ${tokenJson.access_token}` },
  });
  if (!userRes.ok) return fail('oauth_failed');
  const userInfo = (await userRes.json()) as {
    email?: string;
    email_verified?: boolean;
    picture?: string;
  };
  if (userInfo.email_verified !== true || typeof userInfo.email !== 'string') return fail('oauth_failed');

  let member = await findMember(env, userInfo.email);
  if (saved.inviteTokenHash) {
    const claimed = await claimInviteAtomically(env.DB, saved.inviteTokenHash, userInfo.email);
    if (!claimed.ok) {
      if (!member) return fail('invite_invalid');
    } else {
      const upserted = await upsertMember(env, {
        email: userInfo.email,
        name: claimed.invite.invitee_name,
        greeting: claimed.invite.greeting || `Hoi ${claimed.invite.invitee_name.split(/\s+/)[0] || claimed.invite.invitee_name}`,
        relation: claimed.invite.relation || 'Familie',
        role: claimed.invite.role === 'admin' ? 'admin' : 'member',
        allowedTrees: claimed.allowedTrees,
        defaultRootId: claimed.invite.default_root_id || null,
      });
      member = upserted.member;
      await logActivity(env.DB, {
        userEmail: member.email,
        userName: member.name,
        userRole: member.role,
        eventType: 'invite_claimed',
        targetType: 'invite',
        targetId: claimed.invite.id,
        targetLabel: member.name,
        metadata: { method: 'google', allowedTrees: member.allowedTrees },
        country: req.headers.get('cf-ipcountry') ?? '',
        userAgent: req.headers.get('user-agent') ?? '',
      });
    }
  }
  if (!member) return fail('not_allowed');

  const safeAvatar = isSafeGoogleAvatar(userInfo.picture);
  await recordLoginMeta(env, member.email, safeAvatar);
  const sessionCookie = await createSessionCookie(env, member.email, 'google');
  await recordAudit(env, {
    at: new Date().toISOString(),
    email: member.email,
    name: member.name,
    method: 'google',
    ipCountry: req.headers.get('cf-ipcountry') ?? undefined,
  });
  await logActivity(env.DB, {
    userEmail: member.email,
    userName: member.name,
    userRole: member.role,
    eventType: 'login',
    metadata: { method: 'google' },
    country: req.headers.get('cf-ipcountry') ?? '',
    userAgent: req.headers.get('user-agent') ?? '',
  });

  const nextPath = consumeNextPath(req);
  const headers = new Headers({ Location: `${url.origin}${nextPath}`, 'Cache-Control': 'no-store' });
  headers.append('Set-Cookie', clearState);
  headers.append('Set-Cookie', sessionCookie);
  headers.append('Set-Cookie', setCookieHeader(NEXT_COOKIE, '', 0, '/'));
  return new Response(null, { status: 302, headers });
}

// ---------------------------------------------------------------------------
// Safe same-origin deep-link preservation across login (/persoon/<id>)
// ---------------------------------------------------------------------------
const NEXT_COOKIE = '__Host-archive_next';
function sanitizeNextPath(raw: string | null | undefined): string {
  if (!raw) return '/';
  const s = raw.trim();
  if (
    !s.startsWith('/') ||
    s.startsWith('//') ||
    s.includes('\\') ||
    /[\r\n\0]/.test(s) ||
    s.startsWith('/api/') ||
    s.startsWith('/login')
  ) {
    return '/';
  }
  return s.slice(0, 260);
}
function consumeNextPath(req: Request): string {
  const c = readCookie(req, NEXT_COOKIE);
  if (!c) return '/';
  try {
    return sanitizeNextPath(decodeURIComponent(c));
  } catch {
    return '/';
  }
}

// ---------------------------------------------------------------------------
// Email Login (Magic Link + 6-Digit Code) Handlers
// ---------------------------------------------------------------------------
function jsonResponse(body: unknown, status = 200, extraHeaders?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex, nofollow',
      ...extraHeaders,
    },
  });
}

async function issueAndSendOtp(
  env: Env,
  origin: string,
  member: FamilyMember,
  mode: 'login' | 'invite' = 'login',
  enforceCooldown = true,
): Promise<void> {
  const otpKey = `otp:${member.email.toLowerCase()}`;
  const now = Date.now();
  if (enforceCooldown) {
    const existing = await env.AUTH_KV.get<OtpRecord>(otpKey, 'json');
    if (existing && now - existing.createdAt < RESEND_COOLDOWN_MS) {
      const waitS = Math.ceil((RESEND_COOLDOWN_MS - (now - existing.createdAt)) / 1000);
      throw Object.assign(new Error(`Wacht nog ${waitS} seconden voordat je een nieuwe code aanvraagt.`), { status: 429 });
    }
  }

  const code = generateSixDigitCode();
  const magicToken = randomB64Url(32);
  const codeHash = await sha256Hex(`code:${member.email.toLowerCase()}:${code}:${env.SESSION_SECRET}`);
  const magicHash = await sha256Hex(`magic:${member.email.toLowerCase()}:${magicToken}:${env.SESSION_SECRET}`);

  const rec: OtpRecord = {
    codeHash,
    magicHash,
    attempts: 0,
    createdAt: now,
    expiresAt: now + OTP_TTL_S * 1000,
  };
  await env.AUTH_KV.put(otpKey, JSON.stringify(rec), { expirationTtl: OTP_TTL_S });

  const magicUrl = `${origin}/api/auth/email/magic?email=${encodeURIComponent(member.email.toLowerCase())}&token=${encodeURIComponent(magicToken)}`;
  try {
    await sendFamilyLoginEmail(env, member, code, magicUrl, mode);
  } catch (err) {
    await env.AUTH_KV.delete(otpKey);
    throw err;
  }
}

async function handleEmailRequest(env: Env, req: Request): Promise<Response> {
  if (!(await checkIpRateLimit(env, req, 'req', 15))) {
    return jsonResponse({ error: 'Te veel aanvragen vanaf dit netwerk. Probeer het over een kwartier opnieuw.' }, 429);
  }
  let body: { email?: string };
  try {
    body = (await req.json()) as { email?: string };
  } catch {
    return jsonResponse({ error: 'Ongeldig verzoek.' }, 400);
  }
  const email = (body.email ?? '').trim().toLowerCase();
  if (!email || !email.includes('@')) {
    return jsonResponse({ error: 'Vul een geldig e-mailadres in.' }, 400);
  }

  const member = await findMember(env, email);
  if (!member) {
    return jsonResponse({ ok: true, expiresInSeconds: OTP_TTL_S });
  }

  try {
    const origin = new URL(req.url).origin;
    await issueAndSendOtp(env, origin, member, 'login', true);
    return jsonResponse({ ok: true, expiresInSeconds: OTP_TTL_S });
  } catch {
    // Return uniform neutral response (no cooldown/delivery side-channel leaking allowlist membership)
    return jsonResponse({ ok: true, expiresInSeconds: OTP_TTL_S });
  }
}

async function handleEmailVerify(env: Env, req: Request): Promise<Response> {
  if (!(await checkIpRateLimit(env, req, 'ver', 25))) {
    return jsonResponse({ error: 'Te veel inlogpogingen vanaf dit netwerk. Probeer het over een kwartier opnieuw.' }, 429);
  }
  let body: { email?: string; code?: string };
  try {
    body = (await req.json()) as { email?: string; code?: string };
  } catch {
    return jsonResponse({ error: 'Ongeldig verzoek.' }, 400);
  }
  const email = (body.email ?? '').trim().toLowerCase();
  const code = (body.code ?? '').replace(/\D/g, '');
  if (!email || code.length !== 6) {
    return jsonResponse({ error: 'Vul een geldige 6-cijferige code in.' }, 400);
  }

  const member = await findMember(env, email);
  if (!member) {
    return jsonResponse({ error: 'Deze code klopt niet of is verlopen.' }, 401);
  }

  const otpKey = `otp:${email}`;
  const rec = await env.AUTH_KV.get<OtpRecord>(otpKey, 'json');
  if (!rec || Date.now() > rec.expiresAt) {
    await env.AUTH_KV.delete(otpKey);
    return jsonResponse({ error: 'Deze code is verlopen. Vraag een nieuwe code aan.' }, 401);
  }
  if (rec.attempts >= MAX_OTP_ATTEMPTS) {
    await env.AUTH_KV.delete(otpKey);
    return jsonResponse({ error: 'Te veel onjuiste pogingen. Vraag een nieuwe code aan.' }, 401);
  }

  const expected = await sha256Hex(`code:${email}:${code}:${env.SESSION_SECRET}`);
  if (!timingSafeStrEqual(expected, rec.codeHash)) {
    rec.attempts += 1;
    if (rec.attempts >= MAX_OTP_ATTEMPTS) {
      await env.AUTH_KV.delete(otpKey);
    } else {
      const remTtl = Math.max(60, Math.ceil((rec.expiresAt - Date.now()) / 1000));
      await env.AUTH_KV.put(otpKey, JSON.stringify(rec), { expirationTtl: remTtl });
    }
    return jsonResponse({ error: 'Deze code klopt niet. Controleer de 6 cijfers uit je e-mail.' }, 401);
  }

  await env.AUTH_KV.delete(otpKey);
  await recordLoginMeta(env, member.email, null);
  const cookie = await createSessionCookie(env, member.email, 'email_code');
  await recordAudit(env, {
    at: new Date().toISOString(),
    email: member.email,
    name: member.name,
    method: 'email_code',
    ipCountry: req.headers.get('cf-ipcountry') ?? undefined,
  });
  await logActivity(env.DB, {
    userEmail: member.email,
    userName: member.name,
    userRole: member.role,
    eventType: 'login',
    metadata: { method: 'email_code' },
    country: req.headers.get('cf-ipcountry') ?? '',
    userAgent: req.headers.get('user-agent') ?? '',
  });

  const nextPath = consumeNextPath(req);
  const res = jsonResponse({ ok: true, redirect: nextPath }, 200);
  res.headers.append('Set-Cookie', cookie);
  res.headers.append('Set-Cookie', setCookieHeader(NEXT_COOKIE, '', 0, '/'));
  return res;
}

async function handleMagicGet(env: Env, req: Request): Promise<Response> {
  const url = new URL(req.url);
  const email = (url.searchParams.get('email') ?? '').trim().toLowerCase();
  const token = (url.searchParams.get('token') ?? '').trim();
  if (!email || !token) return Response.redirect(`${url.origin}/login?error=magic_expired`, 302);
  const member = await findMember(env, email);
  if (!member) return Response.redirect(`${url.origin}/login?error=not_allowed`, 302);
  const rec = await env.AUTH_KV.get<OtpRecord>(`otp:${email}`, 'json');
  if (!rec || Date.now() > rec.expiresAt) {
    return Response.redirect(`${url.origin}/login?error=magic_expired`, 302);
  }
  const expected = await sha256Hex(`magic:${email}:${token}:${env.SESSION_SECRET}`);
  if (!timingSafeStrEqual(expected, rec.magicHash)) {
    return Response.redirect(`${url.origin}/login?error=magic_expired`, 302);
  }
  return renderMagicConfirmPage(email, token, member.greeting || `Welkom, ${member.name}`);
}

async function handleMagicPost(env: Env, req: Request): Promise<Response> {
  const url = new URL(req.url);
  const form = await req.formData();
  const email = String(form.get('email') ?? '').trim().toLowerCase();
  const token = String(form.get('token') ?? '').trim();
  if (!email || !token) return Response.redirect(`${url.origin}/login?error=magic_expired`, 302);

  const member = await findMember(env, email);
  if (!member) return Response.redirect(`${url.origin}/login?error=not_allowed`, 302);

  const otpKey = `otp:${email}`;
  const rec = await env.AUTH_KV.get<OtpRecord>(otpKey, 'json');
  if (!rec || Date.now() > rec.expiresAt) {
    await env.AUTH_KV.delete(otpKey);
    return Response.redirect(`${url.origin}/login?error=magic_expired`, 302);
  }
  const expected = await sha256Hex(`magic:${email}:${token}:${env.SESSION_SECRET}`);
  if (!timingSafeStrEqual(expected, rec.magicHash)) {
    return Response.redirect(`${url.origin}/login?error=magic_expired`, 302);
  }

  await env.AUTH_KV.delete(otpKey);
  await recordLoginMeta(env, member.email, null);
  const cookie = await createSessionCookie(env, member.email, 'email_link');
  await recordAudit(env, {
    at: new Date().toISOString(),
    email: member.email,
    name: member.name,
    method: 'email_link',
    ipCountry: req.headers.get('cf-ipcountry') ?? undefined,
  });
  await logActivity(env.DB, {
    userEmail: member.email,
    userName: member.name,
    userRole: member.role,
    eventType: 'login',
    metadata: { method: 'email_link' },
    country: req.headers.get('cf-ipcountry') ?? '',
    userAgent: req.headers.get('user-agent') ?? '',
  });

  const nextPath = consumeNextPath(req);
  const headers = new Headers({ Location: `${url.origin}${nextPath}`, 'Cache-Control': 'no-store' });
  headers.append('Set-Cookie', cookie);
  headers.append('Set-Cookie', setCookieHeader(NEXT_COOKIE, '', 0, '/'));
  return new Response(null, { status: 302, headers });
}

// ---------------------------------------------------------------------------
// Dual-Mode Admin API (/api/admin/*) — Bearer CLI/MCP + In-App Admin Session
// ---------------------------------------------------------------------------
function hasBearerAdminAuth(env: Env, req: Request): boolean {
  const secret = env.ADMIN_API_SECRET?.trim();
  if (!secret) return false;
  const authz = req.headers.get('authorization') ?? '';
  const m = /^Bearer\s+(.+)$/i.exec(authz.trim());
  if (!m) return false;
  return timingSafeStrEqual(m[1]!.trim(), secret);
}

async function authorizeAdmin(
  env: Env,
  req: Request,
  url: URL,
): Promise<{ actor: string; via: 'bearer' | 'session'; member?: FamilyMember } | null> {
  if (hasBearerAdminAuth(env, req)) {
    return { actor: 'cli-admin', via: 'bearer' };
  }
  const auth = await authenticateRequest(env, req);
  if (!auth || auth.member.role !== 'admin') return null;
  if (req.method !== 'GET' && req.method !== 'HEAD' && !isSameOriginMutation(req, url)) {
    return null;
  }
  return { actor: auth.member.email, via: 'session', member: auth.member };
}

async function handleAdmin(env: Env, req: Request, url: URL): Promise<Response> {
  const admin = await authorizeAdmin(env, req, url);
  if (!admin) {
    return jsonResponse({ error: 'Unauthorized' }, 401);
  }

  const subPath = url.pathname.replace(/^\/api\/admin\/?/, '');

  // GET /api/admin/members
  if (req.method === 'GET' && subPath === 'members') {
    const members = await getMembers(env);
    return jsonResponse({
      members,
      count: members.length,
      treeScopes: treeScopeMeta(await getArchiveConfig(env.DB)),
      protectedAdmins: Array.from(getProtectedAdminEmails(env)),
    });
  }

  // POST /api/admin/members — add or update a family member & their tree scopes
  if (req.method === 'POST' && subPath === 'members') {
    let body: Partial<FamilyMember>;
    try {
      body = (await req.json()) as Partial<FamilyMember>;
    } catch {
      return jsonResponse({ error: 'Invalid JSON body' }, 400);
    }
    const email = (body.email ?? '').trim().toLowerCase();
    if (!email || !email.includes('@') || email.length > 180) {
      return jsonResponse({ error: 'Ongeldig e-mailadres' }, 400);
    }

    const existing = await findMember(env, email);
    const defaultName = email
      .split('@')[0]!
      .replace(/[._-]+/g, ' ')
      .replace(/\b\w/g, (c) => c.toUpperCase());
    const name = (body.name ?? existing?.name ?? defaultName).trim().slice(0, 120);
    const first = name.split(/\s+/)[0] || name;
    const greeting = (body.greeting ?? existing?.greeting ?? `Hoi ${first}`).trim().slice(0, 80);
    const relation = (body.relation ?? existing?.relation ?? 'Familie').trim().slice(0, 80);
    const requestedRole: MemberRole = body.role === 'admin' ? 'admin' : body.role === 'member' ? 'member' : (existing?.role ?? 'member');
    const role: MemberRole = getProtectedAdminEmails(env).has(email) ? 'admin' : requestedRole;

    const config = await getArchiveConfig(env.DB);
    const rawTrees = body.allowedTrees !== undefined
      ? normalizeTreeScopes(body.allowedTrees, config) : (existing?.allowedTrees ?? []);
    if (role === 'member' && rawTrees.length === 0) {
      return jsonResponse({ error: 'Kies minstens één stamboom voor dit familielid.' }, 400);
    }
    const allowedTrees = role === 'admin' && rawTrees.length === 0 ? scopeIds(config) : rawTrees;
    const defaultRootId = body.defaultRootId !== undefined ? (body.defaultRootId || null) : (existing?.defaultRootId ?? null);

    const { member, updated } = await upsertMember(env, {
      email,
      name,
      greeting,
      relation,
      role,
      allowedTrees,
      defaultRootId,
    });
    await recordAudit(env, {
      at: new Date().toISOString(),
      email: admin.actor,
      name: admin.member?.name ?? 'Admin CLI',
      method: updated ? 'member_updated' : 'member_added',
      detail: `${member.email} (${member.role}) [${member.allowedTrees.join(',')}]`,
      ipCountry: req.headers.get('cf-ipcountry') ?? undefined,
    });
    const all = await getMembers(env);
    return jsonResponse({ ok: true, member, count: all.length, updated });
  }

  // DELETE /api/admin/members/:email
  if (req.method === 'DELETE' && subPath.startsWith('members/')) {
    const email = decodeURIComponent(subPath.slice('members/'.length)).trim().toLowerCase();
    if (getProtectedAdminEmails(env).has(email)) {
      return jsonResponse({ error: `Beheerder kan niet worden verwijderd: ${email}` }, 403);
    }
    if (admin.member && admin.member.email.toLowerCase() === email) {
      return jsonResponse({ error: 'Je kunt jezelf niet verwijderen.' }, 403);
    }
    const removed = await deleteMember(env, email);
    if (!removed) return jsonResponse({ error: 'Not found', email }, 404);
    await env.AUTH_KV.delete(`otp:${email}`);
    await recordAudit(env, {
      at: new Date().toISOString(),
      email: admin.actor,
      name: admin.member?.name ?? 'Admin CLI',
      method: 'member_removed',
      detail: email,
      ipCountry: req.headers.get('cf-ipcountry') ?? undefined,
    });
    const all = await getMembers(env);
    return jsonResponse({ ok: true, removed: email, count: all.length });
  }

  // GET /api/admin/logs (and alias /api/admin/audit)
  if (req.method === 'GET' && (subPath === 'logs' || subPath === 'audit')) {
    const limit = Math.max(1, Math.min(200, Number(url.searchParams.get('limit') ?? '30') || 30));
    let d1Logs: AuditEntry[] = [];
    try {
      const res = await env.DB.prepare(
        'SELECT at, email, name, method, detail, ip_country AS ipCountry FROM audit_logs ORDER BY id DESC LIMIT ?',
      )
        .bind(limit)
        .all<AuditEntry>();
      d1Logs = res.results ?? [];
    } catch (err) {
      console.error('logs D1 read warning:', err);
    }
    let kvLogs: AuditEntry[] = [];
    try {
      const raw = await env.AUTH_KV.get(KV_AUDIT_KEY);
      if (raw) kvLogs = JSON.parse(raw) as AuditEntry[];
    } catch {}
    const logs = [...kvLogs, ...d1Logs]
      .sort((a, b) => (b.at || '').localeCompare(a.at || ''))
      .slice(0, limit);
    return jsonResponse({ logs, count: logs.length });
  }

  // POST /api/admin/invite — explicitly send a personalized welcome/login email
  if (req.method === 'POST' && subPath === 'invite') {
    const body = (await req.json()) as { email?: string; mode?: 'login' | 'invite' };
    const email = (body.email ?? '').trim().toLowerCase();
    const member = await findMember(env, email);
    if (!member) return jsonResponse({ error: `Email not in allowlist: ${email}` }, 404);
    await issueAndSendOtp(env, url.origin, member, body.mode === 'login' ? 'login' : 'invite', false);
    await recordAudit(env, {
      at: new Date().toISOString(),
      email: member.email,
      name: member.name,
      method: 'invite_sent',
      detail: `by ${admin.actor}`,
    });
    return jsonResponse({ ok: true, sentTo: member.email, greeting: member.greeting });
  }

  // GET /api/admin/telemetry — aggregated D1 activity telemetry & feed
  if (req.method === 'GET' && (subPath === 'telemetry' || subPath === 'activity')) {
    return handleAdminActivityGet(env.DB, url);
  }

  // POST /api/admin/invites — create a personal WhatsApp invite link
  if (req.method === 'POST' && subPath === 'invites') {
    return handleAdminCreateInvite(env.DB, req, url, admin.actor, admin.member?.name ?? 'Beheerder', env.ARCHIVE_TITLE);
  }

  // GET /api/admin/invites — list invite links with computed status
  if (req.method === 'GET' && subPath === 'invites') {
    return handleAdminListInvites(env.DB);
  }

  // DELETE /api/admin/invites/:id — revoke invite link
  if (req.method === 'DELETE' && subPath.startsWith('invites/')) {
    const inviteId = decodeURIComponent(subPath.slice('invites/'.length)).trim();
    if (!inviteId) return jsonResponse({ error: 'Invalid invite id' }, 400);
    return handleAdminRevokeInvite(env.DB, inviteId);
  }

  // GET /api/admin/contributions — list family contributions & pending count
  if (req.method === 'GET' && subPath === 'contributions') {
    return handleAdminListContributions(env.DB, url);
  }

  // PATCH /api/admin/contributions/:id — approve / reject / mark applied (with optional live D1 applyNow)
  if (req.method === 'PATCH' && subPath.startsWith('contributions/')) {
    const contribId = decodeURIComponent(subPath.slice('contributions/'.length)).trim();
    if (!contribId || contribId.includes('/')) return jsonResponse({ error: 'Invalid contribution id' }, 400);
    return handleAdminReviewContribution(env.DB, contribId, req, {
      email: admin.actor,
      name: admin.member?.name ?? 'Beheerder',
    });
  }

  // GET /api/admin/config — read full declarative archive_config from D1
  if (req.method === 'GET' && subPath === 'config') {
    const config = await getArchiveConfig(env.DB);
    return jsonResponse({ ok: true, config, ...config });
  }

  // PUT /api/admin/config — update declarative archive_config keys in D1 & bump archive_version
  if (req.method === 'PUT' && subPath === 'config') {
    let body: UpdateArchiveConfigInput;
    try {
      body = (await req.json()) as UpdateArchiveConfigInput;
    } catch {
      return jsonResponse({ error: 'Ongeldige JSON-payload.' }, 400);
    }
    try {
      const updated = await updateArchiveConfigInDb(env.DB, body);
      await logActivity(env.DB, {
        userEmail: admin.actor,
        userName: admin.member?.name ?? 'Beheerder',
        userRole: 'admin',
        eventType: 'admin_config_updated',
        targetType: 'config',
        targetId: updated.version,
        targetLabel: updated.updatedKeys.join(', '),
        metadata: { updatedKeys: updated.updatedKeys, version: updated.version },
      });
      return jsonResponse({ ok: true, ...updated });
    } catch (err) {
      return jsonResponse(
        { error: err instanceof Error ? err.message : 'Kon configuratie niet bijwerken.' },
        400,
      );
    }
  }

  return jsonResponse({ error: 'Not found' }, 404);
}

// ---------------------------------------------------------------------------
// Main Worker Entrypoint
// ---------------------------------------------------------------------------
export default {
  async fetch(request: Request, env: Env, ctx?: ExecutionContext): Promise<Response> {
    try {
      const response = await handleRequest(request, env, ctx);
      if (response.status !== 101 && response.headers.has('X-Robots-Tag')) {
        response.headers.set('X-Content-Type-Options', 'nosniff');
        if (!response.headers.has('Referrer-Policy')) response.headers.set('Referrer-Policy', 'no-referrer');
        if (!response.headers.has('X-Frame-Options')) response.headers.set('X-Frame-Options', 'SAMEORIGIN');
      }
      return response;
    } catch (error) {
      if (error instanceof ArchiveStorageError) {
        return jsonResponse({ error: 'Het archief is tijdelijk niet beschikbaar.' }, 503);
      }
      if (error instanceof MembershipStorageError) {
        return jsonResponse({ error: 'Ledenbeheer is tijdelijk niet beschikbaar.' }, 503);
      }
      throw error;
    }
  },
};

const PUBLIC_PWA_ASSET_MIMES: Record<string, string> = {
  '/manifest.webmanifest': 'application/manifest+json; charset=utf-8',
  '/sw.js': 'application/javascript; charset=utf-8',
  '/archivist-avatar.svg': 'image/svg+xml',
  '/favicon.svg': 'image/svg+xml',
  '/icons/icon-192.png': 'image/png',
  '/icons/icon-512.png': 'image/png',
  '/icons/icon-maskable-512.png': 'image/png',
  '/icons/apple-touch-icon-180.png': 'image/png',
};

async function serveShellAsset(request: Request, assets: Fetcher, mime?: string): Promise<Response> {
  const asset = await assets.fetch(request);
  // Never label the SPA fallback as a script/icon or cache it as an immutable bundle.
  if ((!asset.ok && asset.status !== 304) || /text\/html|application\/xhtml/i.test(asset.headers.get('content-type') || '')) {
    return jsonResponse({ error: 'Not Found' }, 404);
  }
  const path = new URL(request.url).pathname;
  const out = new Response(request.method === 'HEAD' ? null : asset.body, asset);
  if (mime) out.headers.set('Content-Type', mime);
  if (path === '/sw.js') out.headers.set('Service-Worker-Allowed', '/');
  out.headers.set('Cache-Control', path === '/sw.js' ? 'no-cache, must-revalidate'
    : path === '/manifest.webmanifest' ? 'public, max-age=3600'
    : mime ? 'public, max-age=86400' : 'public, max-age=31536000, immutable');
  out.headers.set('X-Robots-Tag', 'noindex, nofollow, noarchive');
  return out;
}

function archiveResponse(json: string | null, etag: string | null, version: string, scopeFingerprint?: string): Response {
  return new Response(json, {
    status: json === null ? 304 : 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...(etag ? { ETag: etag } : {}),
      'Cache-Control': etag ? 'private, no-cache, must-revalidate' : 'private, no-store',
      Vary: 'Cookie',
      'X-Robots-Tag': 'noindex, nofollow',
      'X-Archive-Version': version,
      ...(scopeFingerprint ? { 'X-Archive-Scope': scopeFingerprint } : {}),
    },
  });
}

async function handleRequest(request: Request, env: Env, ctx?: ExecutionContext): Promise<Response> {
  const url = new URL(request.url);
  const { pathname } = url;

  // Reject ambiguous encoded separators before routing public or private assets.
  let decodedPath: string;
  try {
    decodedPath = decodeURIComponent(pathname);
  } catch {
    return jsonResponse({ error: 'Bad Request' }, 400);
  }
  const detailRoute = request.method === 'GET' && /^\/api\/archive\/(story|artifact)(?:\/(.*))?$/s.exec(decodedPath);
  if (detailRoute) {
    const id = detailRoute[2] ?? '';
    if (!/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,159}$/.test(id) || id.includes('..')) {
      return jsonResponse({ error: 'Invalid id' }, 400);
    }
  }
  if (decodedPath.includes('//') || decodedPath.startsWith('/data/') || /%2f|%5c/i.test(pathname) || decodedPath.split('/').includes('..')) {
    return jsonResponse({ error: 'Forbidden' }, 403);
  }

  // 1. Public robots.txt, neutral favicons, and PWA shell routes (zero private family data)
  if (pathname === '/robots.txt') {
    return new Response('User-agent: *\nDisallow: /\n', {
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'X-Robots-Tag': 'noindex, nofollow' },
    });
  }
  const publicMime = PUBLIC_PWA_ASSET_MIMES[pathname];
  if (publicMime && (request.method === 'GET' || request.method === 'HEAD')) {
    return serveShellAsset(request, env.ASSETS, publicMime);
  }
  if (decodedPath.startsWith('/icons/')) return jsonResponse({ error: 'Not Found' }, 404);

  // 2b. Contribution attachment download (accessible to admins OR original uploader)
  if (pathname.startsWith('/api/admin/contributions/attachment/') && request.method === 'GET') {
    const authAtt = await authenticateRequest(env, request);
    if (!authAtt) return jsonResponse({ error: 'Authentication required' }, 401);
    const attId = decodeURIComponent(pathname.slice('/api/admin/contributions/attachment/'.length)).trim();
    if (!attId || attId.length > 80) return jsonResponse({ error: 'Invalid attachment id' }, 400);
    return handleGetContributionAttachment(env.DB, attId, authAtt.member, env.MEDIA_BUCKET, request);
  }

  // 3. Admin API (Bearer token OR authenticated admin session + CSRF check)
  if (pathname.startsWith('/api/admin/')) {
    return handleAdmin(env, request, url);
  }

  // 3b. Public Personal Invite Claim Page & Public Invite Claim API (zero archive leak!)
  if ((request.method === 'GET' || request.method === 'HEAD') && pathname.startsWith('/uitnodiging/')) {
    const idxRes = await env.ASSETS.fetch(new Request(`${url.origin}/index.html`, { method: request.method, headers: request.headers }));
    const outIdx = new Response(idxRes.body, idxRes);
    outIdx.headers.set('X-Robots-Tag', 'noindex, nofollow, noarchive');
    outIdx.headers.set('Referrer-Policy', 'same-origin');
    outIdx.headers.set('X-Frame-Options', 'SAMEORIGIN');
    outIdx.headers.set('Cache-Control', 'private, no-cache');
    outIdx.headers.append('Set-Cookie', setCookieHeader(INVITE_UI_COOKIE, '1', 1800, '/'));
    return outIdx;
  }
  const preview = pathname === '/api/invites/preview';
  const claim = pathname === '/api/invites/claim';
  if (preview || claim || pathname.startsWith('/api/invite/')) {
    // Both URL forms share the same token, origin, OTP and single-use checks.
    const parts = pathname.slice('/api/invite/'.length).split('/').filter(Boolean);
    let inviteBody: { token?: string; email?: string; code?: string } | undefined;
    if ((preview || claim) && request.method === 'POST') {
      if (!isSameOriginMutation(request, url)) return jsonResponse({ error: 'Forbidden' }, 403);
      try {
        inviteBody = (await request.json()) as typeof inviteBody;
      } catch {
        return jsonResponse({ error: 'Ongeldig verzoek.' }, 400);
      }
    }
    const rawToken = preview || claim
      ? String(inviteBody?.token || url.searchParams.get('token') || '').trim()
      : decodeURIComponent(parts[0] || '').trim();
    const action = claim
      ? (inviteBody?.code === undefined ? 'start-email' : 'verify-email')
      : preview ? '' : parts[1] || '';

    if ((preview && (request.method === 'GET' || request.method === 'POST')) ||
        (!claim && request.method === 'GET' && parts.length === 1)) {
      return handlePublicGetInvite(
        env.DB,
        rawToken,
        Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET),
      );
    }

    if (request.method === 'GET' && parts.length === 2 && action === 'google') {
      const tokenHash = await hashInviteToken(rawToken);
      const inv = await findInviteByTokenHash(env.DB, tokenHash);
      if (!inv || computeInviteStatus(inv) !== 'active') {
        return Response.redirect(`${url.origin}/uitnodiging/${encodeURIComponent(rawToken)}`, 302);
      }
      return handleGoogleStart(env, request, tokenHash);
    }

    if (request.method === 'POST' && (claim || parts.length === 2) && action === 'start-email') {
      if (!isSameOriginMutation(request, url)) return jsonResponse({ error: 'Forbidden' }, 403);
      if (!(await checkIpRateLimit(env, request, 'invreq', 15))) {
        return jsonResponse({ error: 'Te veel aanvragen vanaf dit netwerk. Probeer het straks opnieuw.' }, 429);
      }
      const tokenHash = await hashInviteToken(rawToken);
      const inv = await findInviteByTokenHash(env.DB, tokenHash);
      if (!inv || computeInviteStatus(inv) !== 'active') {
        return jsonResponse({ error: 'Deze uitnodigingslink is niet meer geldig.' }, 400);
      }
      let body: { email?: string };
      try {
        body = inviteBody ?? (await request.json()) as { email?: string };
      } catch {
        return jsonResponse({ error: 'Ongeldig verzoek.' }, 400);
      }
      const email = (body.email ?? '').trim().toLowerCase();
      if (!email || !email.includes('@') || email.length > 180) {
        return jsonResponse({ error: 'Vul een geldig e-mailadres in.' }, 400);
      }
      const code = generateSixDigitCode();
      const codeHash = await sha256Hex(`invcode:${tokenHash}:${email}:${code}:${env.SESSION_SECRET}`);
      const otpKey = `invotp:${tokenHash}:${email}`;
      const now = Date.now();
      await env.AUTH_KV.put(
        otpKey,
        JSON.stringify({ codeHash, attempts: 0, createdAt: now, expiresAt: now + OTP_TTL_S * 1000 }),
        { expirationTtl: OTP_TTL_S },
      );
      const tempMember: FamilyMember = {
        email,
        name: inv.invitee_name,
        greeting: inv.greeting || `Hoi ${inv.invitee_name.split(/\s+/)[0] || inv.invitee_name}`,
        relation: inv.relation || 'Familie',
        role: inv.role === 'admin' ? 'admin' : 'member',
        allowedTrees: [],
        addedAt: new Date().toISOString(),
      };
      try {
        await sendFamilyLoginEmail(
          env,
          tempMember,
          code,
          `${url.origin}/uitnodiging/${encodeURIComponent(rawToken)}`,
          'login',
        );
      } catch (err) {
        await env.AUTH_KV.delete(otpKey);
        console.error('/api/invite/start-email Resend error:', err);
        return jsonResponse({ error: 'Kon de verificatiecode even niet versturen.' }, 502);
      }
      return jsonResponse({ ok: true, expiresInSeconds: OTP_TTL_S });
    }

    if (request.method === 'POST' && (claim || parts.length === 2) && action === 'verify-email') {
      if (!isSameOriginMutation(request, url)) return jsonResponse({ error: 'Forbidden' }, 403);
      if (!(await checkIpRateLimit(env, request, 'invver', 25))) {
        return jsonResponse({ error: 'Te veel pogingen. Probeer het over een kwartier opnieuw.' }, 429);
      }
      let body: { email?: string; code?: string };
      try {
        body = inviteBody ?? (await request.json()) as { email?: string; code?: string };
      } catch {
        return jsonResponse({ error: 'Ongeldig verzoek.' }, 400);
      }
      const email = (body.email ?? '').trim().toLowerCase();
      const code = (body.code ?? '').replace(/\D/g, '');
      if (!email || code.length !== 6) {
        return jsonResponse({ error: 'Vul een geldige 6-cijferige code in.' }, 400);
      }
      const tokenHash = await hashInviteToken(rawToken);
      const otpKey = `invotp:${tokenHash}:${email}`;
      const rec = await env.AUTH_KV.get<{ codeHash: string; attempts: number; expiresAt: number }>(otpKey, 'json');
      if (!rec || Date.now() > rec.expiresAt) {
        await env.AUTH_KV.delete(otpKey);
        return jsonResponse({ error: 'Deze code is verlopen. Vraag een nieuwe code aan.' }, 401);
      }
      if (rec.attempts >= MAX_OTP_ATTEMPTS) {
        await env.AUTH_KV.delete(otpKey);
        return jsonResponse({ error: 'Te veel onjuiste pogingen. Vraag een nieuwe code aan.' }, 401);
      }
      const expected = await sha256Hex(`invcode:${tokenHash}:${email}:${code}:${env.SESSION_SECRET}`);
      if (!timingSafeStrEqual(expected, rec.codeHash)) {
        rec.attempts += 1;
        await env.AUTH_KV.put(otpKey, JSON.stringify(rec), { expirationTtl: 600 });
        return jsonResponse({ error: 'Deze code klopt niet. Controleer de 6 cijfers uit je e-mail.' }, 401);
      }
      const claimed = await claimInviteAtomically(env.DB, tokenHash, email);
      if (!claimed.ok) {
        await env.AUTH_KV.delete(otpKey);
        return jsonResponse({ error: 'Deze uitnodiging is al gebruikt of verlopen.' }, 410);
      }
      await env.AUTH_KV.delete(otpKey);
      const { member } = await upsertMember(env, {
        email,
        name: claimed.invite.invitee_name,
        greeting: claimed.invite.greeting || `Hoi ${claimed.invite.invitee_name.split(/\s+/)[0] || claimed.invite.invitee_name}`,
        relation: claimed.invite.relation || 'Familie',
        role: claimed.invite.role === 'admin' ? 'admin' : 'member',
        allowedTrees: claimed.allowedTrees,
        defaultRootId: claimed.invite.default_root_id || null,
      });
      await recordLoginMeta(env, member.email, null);
      const cookie = await createSessionCookie(env, member.email, 'email_code');
      await recordAudit(env, {
        at: new Date().toISOString(),
        email: member.email,
        name: member.name,
        method: 'invite_claimed',
        detail: claimed.invite.id,
        ipCountry: request.headers.get('cf-ipcountry') ?? undefined,
      });
      await logActivity(env.DB, {
        userEmail: member.email,
        userName: member.name,
        userRole: member.role,
        eventType: 'invite_claimed',
        targetType: 'invite',
        targetId: claimed.invite.id,
        targetLabel: member.name,
        metadata: { method: 'email_code', allowedTrees: member.allowedTrees },
        country: request.headers.get('cf-ipcountry') ?? '',
        userAgent: request.headers.get('user-agent') ?? '',
      });
      const res = jsonResponse({ ok: true, redirect: '/' }, 200);
      res.headers.append('Set-Cookie', cookie);
      return res;
    }

    return jsonResponse({ error: 'Not found' }, 404);
  }

  // 4. Public Auth Endpoints
  if (pathname === '/login') {
    const auth = await authenticateRequest(env, request);
    if (auth) return Response.redirect(`${url.origin}/`, 302);
    return renderLoginPage(url.searchParams.get('error'), url.searchParams.get('email') ?? '');
  }
  if (pathname === '/api/auth/google' && request.method === 'GET') {
    return handleGoogleStart(env, request);
  }
  if (pathname === '/api/auth/google/callback' && request.method === 'GET') {
    return handleGoogleCallback(env, request);
  }
  if (pathname === '/api/auth/email/request' && request.method === 'POST') {
    if (!isSameOriginMutation(request, url)) return jsonResponse({ error: 'Forbidden' }, 403);
    return handleEmailRequest(env, request);
  }
  if (pathname === '/api/auth/email/verify' && request.method === 'POST') {
    if (!isSameOriginMutation(request, url)) return jsonResponse({ error: 'Forbidden' }, 403);
    return handleEmailVerify(env, request);
  }
  if (pathname === '/api/auth/email/magic' && request.method === 'GET') {
    return handleMagicGet(env, request);
  }
  if (pathname === '/api/auth/email/magic' && request.method === 'POST') {
    if (!isSameOriginMutation(request, url)) return jsonResponse({ error: 'Forbidden' }, 403);
    return handleMagicPost(env, request);
  }
  if (pathname === '/api/auth/logout' && request.method === 'POST') {
    if (!isSameOriginMutation(request, url)) {
      return jsonResponse({ error: 'Forbidden' }, 403);
    }
    const curAuth = await authenticateRequest(env, request);
    if (curAuth) {
      await logActivity(env.DB, {
        userEmail: curAuth.member.email,
        userName: curAuth.member.name,
        userRole: curAuth.member.role,
        eventType: 'logout',
        country: request.headers.get('cf-ipcountry') ?? '',
        userAgent: request.headers.get('user-agent') ?? '',
      });
    }
    return jsonResponse({ ok: true }, 200, { 'Set-Cookie': setCookieHeader(SESSION_COOKIE, '', 0, '/') });
  }

  // 4b. Allow SPA JS/CSS bundle assets specifically for the public `/uitnodiging/:token` claim page
  // Accepts EITHER the short-lived __Host-archive_invite_ui cookie (for WhatsApp/Safari in-app browsers that strip Referer) OR the /uitnodiging/ referer
  if (
    (request.method === 'GET' || request.method === 'HEAD') &&
    pathname.startsWith('/assets/') &&
    (readCookie(request, INVITE_UI_COOKIE) === '1' ||
      (request.headers.get('referer') || '').startsWith(`${url.origin}/uitnodiging/`))
  ) {
    return serveShellAsset(request, env.ASSETS);
  }

  if (pathname === '/api/archivist/voice-live' && request.headers.get('Origin') !== url.origin) {
    return jsonResponse({ error: 'Forbidden' }, 403);
  }

  // 5. STRICT AUTH GATE for every remaining route
  const archiveRead = pathname === '/api/archive' && request.method === 'GET';
  const auth = await authenticateRequest(env, request, archiveRead);
  if (!auth) {
    if (
      pathname.startsWith('/api/') ||
      pathname.startsWith('/assets/') ||
      pathname.startsWith('/artifacts/') ||
      pathname.startsWith('/portraits/') ||
      pathname.startsWith('/photos/') ||
      pathname.startsWith('/documents/') ||
      pathname.startsWith('/places/') ||
      pathname.startsWith('/sources/') ||
      pathname.startsWith('/audio/')
    ) {
      return jsonResponse({ error: 'Authentication required' }, 401);
    }
    const headers = new Headers({
      Location: `${url.origin}/login`,
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex, nofollow, noarchive',
    });
    const wanted = sanitizeNextPath(`${pathname}${url.search}`);
    if (wanted !== '/') {
      headers.append('Set-Cookie', setCookieHeader(NEXT_COOKIE, encodeURIComponent(wanted), 900, '/'));
    }
    if (readCookie(request, SESSION_COOKIE)) {
      headers.append('Set-Cookie', setCookieHeader(SESSION_COOKIE, '', 0, '/'));
    }
    return new Response(null, { status: 302, headers });
  }

  const staticArchive = async () => {
    const response = await env.ASSETS.fetch(new Request(`${url.origin}/data/archive.json`));
    if (!response.ok) throw new ArchiveStorageError('Static archive unavailable');
    return response.json();
  };
  const loadArchiveDataset = () => getScopedArchiveDatasetFromDb(
    env.DB, auth.member.allowedTrees, auth.member.role, auth.member.defaultRootId, staticArchive,
  );

  // 6. Authenticated viewer identity endpoint (with role, allowedTrees, avatarUrl, analytics)
  if (pathname === '/api/auth/me' && request.method === 'GET') {
    const dbConfig = await getArchiveConfig(env.DB);
    const scopeFingerprint = await computeArchiveScopeFingerprint(
      dbConfig, auth.member.allowedTrees, auth.member.role, auth.member.defaultRootId,
    );
    const allowedSet = new Set<string>(auth.member.allowedTrees);
    const dynamicScopes = treeScopeMeta(dbConfig)
      .filter((s) => auth.member.role === 'admin' || allowedSet.has(s.id));

    return jsonResponse({
      scopeFingerprint,
      email: auth.member.email,
      name: auth.member.name,
      greeting: auth.member.greeting,
      relation: auth.member.relation,
      role: auth.member.role,
      allowedTrees: auth.member.allowedTrees,
      defaultRootId: auth.member.defaultRootId ?? null,
      avatarUrl: auth.member.avatarUrl ?? null,
      method: auth.session.method,
      treeScopesMeta: dynamicScopes,
      analytics: {
        posthogKey: env.POSTHOG_KEY || null,
        posthogHost: env.POSTHOG_HOST || null,
      },
    });
  }

  // 6b. Authenticated Telemetry Event Logging (single or batched up to 25)
  if (pathname === '/api/telemetry/event' && request.method === 'POST') {
    if (!isSameOriginMutation(request, url)) return jsonResponse({ error: 'Forbidden' }, 403);
    return handleTelemetryPost(env.DB, request, auth.member);
  }

  // 6c. Family Contributions Inbox & File Uploads (strictly scoped to allowedTrees)
  if (pathname === '/api/contributions/upload' && request.method === 'POST') {
    if (!isSameOriginMutation(request, url)) return jsonResponse({ error: 'Forbidden' }, 403);
    return handleContributionUpload(env.DB, request, auth.member, env.MEDIA_BUCKET);
  }
  if (pathname === '/api/contributions' && request.method === 'POST') {
    if (!isSameOriginMutation(request, url)) return jsonResponse({ error: 'Forbidden' }, 403);
    return handleCreateContribution(env.DB, request, auth.member);
  }
  if (pathname === '/api/contributions/mine' && request.method === 'GET') {
    return handleListMyContributions(env.DB, auth.member.email);
  }

  // Each wire representation and scoped subresource has a distinct strong validator.
  if (archiveRead) {
    const mode = url.searchParams.get('mode') ?? 'full';
    if (mode !== 'full' && mode !== 'core' && mode !== 'boot') return jsonResponse({ error: 'Invalid archive mode' }, 400);
    const rawLang = mode !== 'full' ? url.searchParams.get('lang') : null;
    if (rawLang !== null && rawLang !== 'nl' && rawLang !== 'en') {
      return jsonResponse({ error: 'Invalid archive lang' }, 400);
    }
    const lang = rawLang ?? 'both';
    const condition = request.headers.get('if-none-match');
    const { allowedTrees, role, defaultRootId } = auth.member;
    if (condition && !auth.archiveContext?.noStore) {
      const check = await checkScopedArchiveEtag(
        env.DB, allowedTrees, role, condition, defaultRootId, mode, lang, auth.archiveContext,
      );
      if (check.matched) return archiveResponse(null, check.etag, check.version, check.scopeFingerprint);
    }
    const { json, etag, version, scopeFingerprint } = await getScopedArchiveFromDb(
      env.DB, allowedTrees, role, defaultRootId, mode, lang, staticArchive, auth.archiveContext,
    );
    const matched = etag !== null && matchesArchiveEtag(condition, etag);
    return archiveResponse(matched ? null : json, etag, version, scopeFingerprint);
  }

  if (detailRoute) {
    const kind = detailRoute[1]!;
    const loadDetail = kind === 'story' ? getScopedStoryDetailFromDb : getScopedArtifactDetailFromDb;
    const result = await loadDetail(env.DB, auth.member.allowedTrees, detailRoute[2]!, staticArchive, auth.member.role);
    // Uniform 404 keeps missing and out-of-scope IDs indistinguishable without wiping valid sessions.
    if (!result) return jsonResponse({ error: 'Not found' }, 404);
    const { detail, etag, version } = result;
    const matched = matchesArchiveEtag(request.headers.get('if-none-match'), etag);
    return archiveResponse(matched ? null : JSON.stringify({ [kind]: detail, version }), etag, version);
  }

  if (request.method === 'GET' && (pathname === '/api/archive/sources' || pathname === '/api/archive/films')) {
    const resource = pathname === '/api/archive/sources' ? 'sources' : 'films';
    const personId = resource === 'sources' ? (url.searchParams.get('personId') || '').trim() : '';
    if (personId.length > 120) return jsonResponse({ error: 'Invalid personId' }, 400);
    const condition = request.headers.get('if-none-match');
    const result = await getScopedArchiveResourceFromDb(
      env.DB, resource, auth.member.allowedTrees, auth.member.role, personId, condition, staticArchive,
    );
    if (!result) return jsonResponse({ error: 'Not found' }, 404);
    const { json, etag, version } = result;
    return archiveResponse(matchesArchiveEtag(condition, etag) ? null : json, etag, version);
  }

  // URL parsing can remove a detail segment followed by "..". Never serve the SPA for a malformed archive URL.
  if (request.method === 'GET' && pathname.startsWith('/api/archive/')) {
    return jsonResponse({ error: 'Invalid archive path' }, 400);
  }

  // 8. Centralized D1 source_documents query (scoped to user's allowedTrees, with archive_sources fallback)
  if (pathname === '/api/sources' && request.method === 'GET') {
    try {
      const res = await env.DB.prepare(
        'SELECT source_id, title, tree_scope, original_url, app_path, onedrive_rel_path, mime_type, byte_size, status, downloaded_at FROM source_documents ORDER BY source_id ASC',
      ).all<{
        source_id: string;
        title: string;
        tree_scope: string;
        original_url: string | null;
        app_path: string | null;
        onedrive_rel_path: string | null;
        mime_type: string | null;
        byte_size: number;
        status: string;
        downloaded_at: string | null;
      }>();
      const allowedSet = new Set<string>(auth.member.allowedTrees);
      const rows = (res.results ?? []).filter((r) => {
        if (auth.member.role === 'admin') return true;
        return r.tree_scope.split(',').some((s) => allowedSet.has(s.trim()));
      });
      return jsonResponse({ count: rows.length, sources: rows });
    } catch (err) {
      console.error('/api/sources D1 read fallback:', err);
      const { dataset } = await loadArchiveDataset();
      return jsonResponse({ count: (dataset.sources ?? []).length, sources: dataset.sources ?? [] });
    }
  }

  // 8b. Archivist models, voice, conversation history and chat
  if (pathname === '/api/archivist/models' && request.method === 'GET') {
    return jsonResponse(getAvailableArchivistModels(env));
  }

  if (pathname === '/api/archivist/tts' && request.method === 'POST') {
    if (!isSameOriginMutation(request, url)) return jsonResponse({ error: 'Forbidden' }, 403);
    return handleArchivistTts({ request, env, viewer: auth.member });
  }

  if (pathname === '/api/archivist/voice-live' && request.method === 'GET') {
    await logActivity(env.DB, {
      userEmail: auth.member.email,
      userName: auth.member.name,
      userRole: auth.member.role,
      eventType: 'archivist_voice',
      targetType: 'voice_session',
      targetLabel: url.searchParams.get('lang') || 'nl',
      country: request.headers.get('cf-ipcountry') ?? '',
      userAgent: request.headers.get('user-agent') ?? '',
    });
    const { dataset: filtered } = await loadArchiveDataset();
    return handleVoiceLiveWebSocket({
      request,
      url,
      env,
      viewer: {
        email: auth.member.email,
        name: auth.member.name,
        relation: auth.member.relation,
        role: auth.member.role,
        allowedTrees: auth.member.allowedTrees,
        defaultRootId: auth.member.defaultRootId,
      },
      filtered,
    });
  }

  if (pathname === '/api/archivist/conversations' && request.method === 'GET') {
    try {
      const res = await env.DB.prepare(
        'SELECT id, title, message_count, preview, updated_at, created_at FROM archivist_conversations WHERE user_email = ? ORDER BY updated_at DESC LIMIT 30',
      )
        .bind(auth.member.email)
        .all<{
          id: string;
          title: string;
          message_count: number;
          preview: string;
          updated_at: string;
          created_at: string;
        }>();
      return jsonResponse({ conversations: res.results ?? [] });
    } catch (err) {
      console.error('/api/archivist/conversations list error:', err);
      return jsonResponse({ conversations: [] });
    }
  }

  // Chat history is shared by the streaming run, autosaves and session polling.
  type Message = Record<string, unknown> & {
    id?: string; role?: string; text?: string; blocks?: import('./chatTypes').ChatBlock[];
    status?: string; runId?: string | null; createdAt?: string; updatedAt?: string;
  };
  type Conversation = {
    id: string; title: string; messages_json: string; message_count: number;
    preview: string; updated_at: string; created_at: string;
  };
  const owner = auth.member.email;
  const notFound = () => jsonResponse({ error: 'Not found' }, 404);
  const loadConversation = (id: string) => env.DB.prepare(
    'SELECT id, title, messages_json, message_count, preview, updated_at, created_at FROM archivist_conversations WHERE id = ? AND user_email = ?',
  ).bind(id, owner).first<Conversation>();
  const parseMessages = (raw: string): Message[] => {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) throw new Error('Invalid conversation history');
    return parsed.filter(m => m && typeof m === 'object');
  };

  // Compare the exact snapshot, not a millisecond timestamp. Retry on races with
  // PUT, another turn, or a progress write; never recreate a deleted run.
  const saveConversation = async (
    id: string,
    change: (messages: Message[]) => Message[] | null,
    options?: { initialTitle: string; rename?: boolean },
  ) => {
    for (let attempt = 0; attempt < 5; attempt++) {
      const row = await loadConversation(id);
      if (!row) {
        if (!options) return null;
        const existing = await env.DB.prepare('SELECT user_email FROM archivist_conversations WHERE id = ?')
          .bind(id).first<{ user_email: string }>();
        if (existing && existing.user_email !== owner) return null;
        if (existing) continue;
      }
      const messages = change(row ? parseMessages(row.messages_json) : []);
      if (!messages) return null;
      const raw = JSON.stringify(messages);
      const last = messages[messages.length - 1];
      const text = last?.text || (Array.isArray(last?.blocks)
        ? last.blocks.filter(b => b?.type === 'text').map(b => b.text).join(' ') : '');
      const preview = String(text || (last?.status === 'running' && messages.at(-2)?.text) || '')
        .replace(/\[\[[^\]]+\]\]/g, '').replace(/\s+/g, ' ').trim().slice(0, 120);
      const now = new Date().toISOString();
      const result = row
        ? await env.DB.prepare(
            `UPDATE archivist_conversations SET title = COALESCE(?, title), messages_json = ?, message_count = ?, preview = ?, updated_at = ?
             WHERE id = ? AND user_email = ? AND messages_json = ?`,
          ).bind(options?.rename ? options.initialTitle : null, raw, messages.length, preview, now, id, owner, row.messages_json).run()
        : await env.DB.prepare(
            `INSERT INTO archivist_conversations (id, user_email, title, messages_json, message_count, preview, updated_at, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`,
          ).bind(id, owner, options!.initialTitle, raw, messages.length, preview, now, now).run();
      if (result.meta.changes) return now;
    }
    throw new Error('Concurrent conversation updates');
  };

  const STALE_RUN_TIMEOUT_MS = 50_000;
  const RUN_HEARTBEAT_INTERVAL_MS = 10_000;
  const STALE_RUN_ERROR =
    'Het antwoord werd onderbroken voordat het klaar was. Probeer het gerust opnieuw.';

  const isStaleRunningMessage = (m: Message, fallbackUpdatedAt: string, nowMs: number): boolean => {
    if (m.role !== 'assistant' || m.status !== 'running') return false;
    const ts = Date.parse(String(m.updatedAt || m.createdAt || fallbackUpdatedAt || ''));
    return !Number.isFinite(ts) || nowMs - ts > STALE_RUN_TIMEOUT_MS;
  };

  const expireStaleRunsInList = (messages: Message[], fallbackUpdatedAt: string, nowMs: number): boolean => {
    let changed = false;
    const nowIso = new Date(nowMs).toISOString();
    for (const m of messages) {
      if (isStaleRunningMessage(m, fallbackUpdatedAt, nowMs)) {
        m.status = 'error';
        m.streaming = false;
        m.error = true;
        if (!String(m.text || '').trim()) m.text = STALE_RUN_ERROR;
        m.updatedAt = nowIso;
        changed = true;
      }
    }
    return changed;
  };

  const loadConversationWithStaleExpiry = async (convId: string): Promise<{ row: Conversation; messages: Message[] } | null> => {
    const row = await loadConversation(convId);
    if (!row) return null;
    const messages = parseMessages(row.messages_json);
    const nowMs = Date.now();
    if (messages.some(m => isStaleRunningMessage(m, row.updated_at, nowMs))) {
      try {
        const updatedAt = await saveConversation(convId, stored => {
          const mutated = expireStaleRunsInList(stored, row.updated_at, Date.now());
          return mutated ? stored : null;
        });
        if (updatedAt) {
          const fresh = await loadConversation(convId);
          if (fresh) {
            return { row: fresh, messages: parseMessages(fresh.messages_json) };
          }
        }
      } catch (err) {
        console.warn('Stale chat run expiry CAS failed:', err);
        expireStaleRunsInList(messages, row.updated_at, nowMs);
      }
    }
    return { row, messages };
  };

  const sessionPath = pathname.match(/^\/api\/archivist\/(conversations|sessions)\/([^/]+)(\/status)?$/);
  if (sessionPath) {
    const convId = sessionPath[2];
    const statusOnly = Boolean(sessionPath[3]);
    if ((statusOnly || sessionPath[1] === 'sessions') && request.method !== 'GET') {
      return jsonResponse({ error: 'Method not allowed' }, 405);
    }
    if (!convId || convId.length > 80 || !/^[a-zA-Z0-9_-]+$/.test(convId)) {
      return jsonResponse({ error: 'Invalid conversation id' }, 400);
    }
    if (request.method === 'GET') {
      try {
        const loaded = await loadConversationWithStaleExpiry(convId);
        if (!loaded) return notFound();
        const { row } = loaded;
        const messages = loaded.messages.map(m => ({
          ...m,
          status: m.status === 'running' || m.status === 'error' || m.status === 'completed'
            ? m.status : m.error ? 'error' : 'completed',
          runId: m.runId || null,
        }));
        let activeRun = null;
        let latestRun = null;
        for (const m of messages) {
          if (m.role !== 'assistant') continue;
          const run = { runId: m.runId, messageId: m.id, status: m.status, updatedAt: m.updatedAt || m.createdAt || row.updated_at };
          if (m.runId) latestRun = run;
          if (m.status === 'running') activeRun = run;
        }
        if (statusOnly) return jsonResponse({
          id: row.id, activeRun, lastMessageStatus: messages.at(-1)?.status ?? null, updated_at: row.updated_at,
        });
        return jsonResponse({
          id: row.id,
          title: row.title,
          messages, activeRun, latestRun,
          message_count: row.message_count,
          preview: row.preview,
          updated_at: row.updated_at,
          created_at: row.created_at,
        });
      } catch (err) {
        console.error('/api/archivist/conversations get error:', err);
        return jsonResponse({ error: 'Could not load conversation' }, 500);
      }
    }
    if (request.method === 'PUT') {
      if (!isSameOriginMutation(request, url)) return jsonResponse({ error: 'Forbidden' }, 403);
      const body = (await request.json().catch(() => ({}))) as {
        title?: string;
        messages?: unknown[];
      };
      const title = String(body.title || 'Gesprek met de archivaris').trim().slice(0, 120) || 'Gesprek met de archivaris';
      const incoming = Array.isArray(body.messages) ? body.messages.slice(-60) as Message[] : [];
      if (JSON.stringify(incoming).length > 512_000) return jsonResponse({ error: 'Conversation too large' }, 413);
      try {
        const now = await saveConversation(convId, stored => {
          expireStaleRunsInList(stored, '', Date.now());
          const messages = incoming.filter(m => m && typeof m === 'object');
          // Legacy widgets generate their own user/assistant ids and omit runId.
          // Match those turns by the preceding question, in conversation order.
          let cursor = 0;
          for (const [i, saved] of stored.entries()) {
            if (saved.role !== 'assistant' || !saved.runId) continue;
            const question = stored[i - 1]?.role === 'user' ? stored[i - 1] : null;
            let index = messages.findIndex(m => m.role === 'assistant' &&
              ((saved.id && m.id === saved.id) || m.runId === saved.runId));
            if (index < 0 && question) {
              const user = messages.findIndex((m, j) => j >= cursor && m.role === 'user' &&
                ((question.id && m.id === question.id) || String(m.text ?? '').trim().slice(0, 1200) === question.text));
              if (user >= 0) {
                index = user + 1;
                const next = messages[index];
                if (next?.role !== 'assistant' || next.runId) messages.splice(index, 0, saved);
              }
            }
            if (index < 0) {
              // Restore an omitted pair at the question's position, not between
              // the following question and its answer.
              index = Math.min(question ? i - 1 : i, messages.length);
              if (question) messages.splice(index++, 0, question);
              messages.splice(index, 0, saved);
            } else {
              if (question && messages[index - 1]?.role !== 'user') messages.splice(index++, 0, question);
              messages[index] = saved;
            }
            cursor = index + 1;
          }
          return messages;
        }, { initialTitle: title, rename: Boolean(body.title) });
        if (!now) return notFound();
        return jsonResponse({ ok: true, id: convId, updated_at: now });
      } catch (err) {
        console.error('/api/archivist/conversations save error:', err);
        return jsonResponse({ error: 'Could not save conversation' }, 500);
      }
    }
    if (request.method === 'PATCH') {
      if (!isSameOriginMutation(request, url)) return jsonResponse({ error: 'Forbidden' }, 403);
      const body = (await request.json().catch(() => ({}))) as { title?: string };
      const title = String(body.title || '').trim().slice(0, 120);
      if (!title) return jsonResponse({ error: 'Title is required' }, 400);
      const now = new Date().toISOString();
      try {
        const res = await env.DB.prepare(
          'UPDATE archivist_conversations SET title = ?, updated_at = ? WHERE id = ? AND user_email = ?',
        )
          .bind(title, now, convId, auth.member.email)
          .run();
        if ((res.meta?.changes ?? 0) === 0) {
          return jsonResponse({ error: 'Not found' }, 404);
        }
        return jsonResponse({ ok: true, id: convId, title, updated_at: now });
      } catch (err) {
        console.error('/api/archivist/conversations rename error:', err);
        return jsonResponse({ error: 'Could not rename conversation' }, 500);
      }
    }
    if (request.method === 'DELETE') {
      if (!isSameOriginMutation(request, url)) return jsonResponse({ error: 'Forbidden' }, 403);
      try {
        const deleted = await env.DB.prepare('DELETE FROM archivist_conversations WHERE id = ? AND user_email = ?')
          .bind(convId, auth.member.email)
          .run();
        if (!deleted.meta.changes) return notFound();
        return jsonResponse({ ok: true });
      } catch (err) {
        console.error('/api/archivist/conversations delete error:', err);
        return jsonResponse({ error: 'Could not delete conversation' }, 500);
      }
    }
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  // Safari / iOS fallback voice-to-text using Gemini audio understanding
  if (pathname === '/api/archivist/transcribe' && request.method === 'POST') {
    if (!isSameOriginMutation(request, url)) return jsonResponse({ error: 'Forbidden' }, 403);
    if (!env.GEMINI_API_KEY) {
      return jsonResponse({ error: 'Spraaktranscriptie niet geconfigureerd.' }, 503);
    }
    const rlHour = Math.floor(Date.now() / 3_600_000);
    const rlKey = `archivist:stt:${auth.member.email}:${rlHour}`;
    const rlCurr = Number((await env.AUTH_KV.get(rlKey)) || '0');
    if (rlCurr >= 60) {
      return jsonResponse({ error: 'Uurslimiet voor spraaktranscriptie bereikt.' }, 429);
    }
    await env.AUTH_KV.put(rlKey, String(rlCurr + 1), { expirationTtl: 3900 });

    const body = (await request.json().catch(() => ({}))) as {
      audioBase64?: string;
      mimeType?: string;
      lang?: string;
    };
    const audioBase64 = String(body.audioBase64 || '').trim();
    const mimeType = String(body.mimeType || 'audio/webm').split(';')[0].trim();
    if (!audioBase64 || audioBase64.length > 5_500_000) {
      return jsonResponse({ error: 'Geen geldige audio ontvangen (max 4 MB).' }, 400);
    }
    const allowedMimes = new Set(['audio/webm', 'audio/mp4', 'audio/m4a', 'audio/ogg', 'audio/wav', 'audio/mpeg']);
    const safeMime = allowedMimes.has(mimeType) ? mimeType : 'audio/webm';
    const reqLang = body.lang === 'en' ? 'English' : 'Dutch';

    for (const gModel of ['gemini-flash-lite-latest', 'gemini-flash-latest']) {
      const gRes = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${gModel}:generateContent`,
        {
          method: 'POST',
          headers: {
            'x-goog-api-key': env.GEMINI_API_KEY,
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            contents: [
              {
                role: 'user',
                parts: [
                  {
                    text: `Transcribe this short spoken genealogy question in ${reqLang}. Return ONLY the clean verbatim transcript with no quotes or commentary.`,
                  },
                  { inlineData: { mimeType: safeMime, data: audioBase64 } },
                ],
              },
            ],
            generationConfig: { temperature: 0.0, maxOutputTokens: 256 },
          }),
        },
      );
      if (gRes.ok) {
        const gJson = (await gRes.json()) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        };
        const transcript = (gJson.candidates?.[0]?.content?.parts || [])
          .map((p) => p.text || '')
          .join(' ')
          .trim();
        return jsonResponse({ transcript });
      }
    }
    return jsonResponse({ error: 'Kon spraak niet omzetten naar tekst.' }, 502);
  }

  if ((pathname === '/api/chat' || pathname === '/api/archivist/chat') && request.method === 'POST') {
    if (!isSameOriginMutation(request, url)) {
      return jsonResponse({ error: 'Forbidden' }, 403);
    }
    const rlHour = Math.floor(Date.now() / 3_600_000);
    const rlKey = `archivist:rl:${auth.member.email}:${rlHour}`;
    const rlCurr = Number((await env.AUTH_KV.get(rlKey)) || '0');
    if (rlCurr >= 60) {
      return jsonResponse(
        { error: 'De archivaris neemt even pauze (uurslimiet bereikt). Probeer het over een uurtje opnieuw.' },
        429,
      );
    }
    await env.AUTH_KV.put(rlKey, String(rlCurr + 1), { expirationTtl: 3900 });

    const body = (await request.json().catch(() => ({}))) as ChatRequestBody;
    const question = String(body.question || '').trim().slice(0, 1200);
    if (!question) {
      return jsonResponse({ error: 'Stel eerst een vraag aan de archivaris.' }, 400);
    }
    const reqLang = body.lang === 'en' ? 'en' : 'nl';
    const wantStream =
      body.stream === true || (request.headers.get('Accept') || '').includes('text/event-stream');
    const voiceMode = body.voiceMode === true;

    const rawConvId = typeof body.conversationId === 'string' ? body.conversationId.trim() : '';
    const conversationId =
      rawConvId && rawConvId.length <= 80 && /^[a-zA-Z0-9_-]+$/.test(rawConvId)
        ? rawConvId
        : `archivist_${Date.now().toString(36)}_${randomB64Url(4)}`;
    const messageId = `msg_${Date.now().toString(36)}_${randomB64Url(4)}`;

    const runId = `run_${Date.now().toString(36)}_${randomB64Url(4)}`;
    const userMessageId = `msg_${Date.now().toString(36)}_${randomB64Url(4)}`;
    const now = new Date().toISOString();
    try {
      const started = await saveConversation(conversationId, messages => {
        const last = messages.at(-1);
        if (last?.role !== 'user' || last.text !== question) {
          messages.push({ id: userMessageId, role: 'user', text: question, createdAt: now, attachments: body.attachments });
        }
        messages.push({
          id: messageId, role: 'assistant', text: '', blocks: [], status: 'running',
          runId, streaming: true, updatedAt: now, createdAt: now,
        });
        return messages;
      }, { initialTitle: question.replace(/\s+/g, ' ').slice(0, 120) });
      if (!started) return notFound();
    } catch (err) {
      console.error('Could not start chat run:', err);
      return jsonResponse({ error: 'Could not save conversation' }, 500);
    }

    const updateRun = (patch: Message) => saveConversation(conversationId, messages => {
      const target = messages.find(m => m.id === messageId && m.runId === runId && m.status === 'running');
      if (!target) return null;
      Object.assign(target, patch, { updatedAt: new Date().toISOString() });
      return messages;
    });
    // Queue snapshots off the tool path. Drain the queue before the terminal
    // write, so even slow progress saves can never rewind the final answer.
    let progress = Promise.resolve();
    const onProgress = (blocks: import('./chatTypes').ChatBlock[]) => {
      progress = progress.then(async () => { await updateRun({ blocks }); })
        .catch(err => console.warn('Chat progress save failed:', err));
    };
    type Emit = (eventName: string, data: Record<string, unknown>) => Promise<void>;
    const runEngine = async (emit: Emit) => {
      await logActivity(env.DB, {
        userEmail: auth.member.email,
        userName: auth.member.name,
        userRole: auth.member.role,
        eventType: voiceMode ? 'archivist_voice' : 'archivist_chat',
        targetType: body.activePersonId ? 'person' : 'chat',
        targetId: body.activePersonId || conversationId,
        targetLabel: question.slice(0, 140),
        metadata: {
          question: question.slice(0, 220),
          model: body.model || 'default',
          reasoningEffort: body.reasoningEffort || 'default',
          attachmentCount: Array.isArray(body.attachments) ? body.attachments.length : 0,
        },
        country: request.headers.get('cf-ipcountry') ?? '',
        userAgent: request.headers.get('user-agent') ?? '',
      });

      // Strictly load the D1 archive scoped to the signed-in viewer's allowedTrees ONCE before any tool runs
      const { dataset: filtered } = await loadArchiveDataset();

      return runAgenticChat({
        env,
        origin: url.origin,
        viewer: {
          email: auth.member.email,
          name: auth.member.name,
          relation: auth.member.relation,
          role: auth.member.role,
          allowedTrees: auth.member.allowedTrees,
          defaultRootId: auth.member.defaultRootId,
        },
        filtered,
        body,
        question,
        lang: reqLang,
        voiceMode,
        conversationId,
        messageId,
        emit,
        onProgress,
      });
    };

    const runInfo = { conversationId, messageId, runId };
    const execute = async (emit: Emit) => {
      let error = reqLang === 'nl'
        ? 'De archivaris kon even geen volledig antwoord genereren. Probeer het zo opnieuw.'
        : 'Archivist could not complete the answer right now. Please try again.';
      const heartbeat = setInterval(() => {
        progress = progress
          .then(async () => {
            await updateRun({});
          })
          .catch(err => console.warn('Chat heartbeat save failed:', err));
      }, RUN_HEARTBEAT_INTERVAL_MS);
      try {
        const result = await runEngine(emit);
        clearInterval(heartbeat);
        await progress;
        if (result.providerLabel && result.reply) {
          const saved = await updateRun({
            status: 'completed', streaming: false, error: false, text: result.reply,
            blocks: result.blocks, citations: result.citations, sources: result.sources,
            people: result.people, artifacts: result.artifacts, providerLabel: result.providerLabel,
          });
          if (!saved) throw new Error('Chat run no longer exists');
          const done = { ...result, runId, status: 'completed' };
          await emit('done', done);
          return done;
        }
      } catch (err) {
        console.error('/api/archivist/chat run failed:', err);
        error = reqLang === 'nl' ? 'Er ging iets mis bij het doorzoeken van het archief.'
          : 'Something went wrong while searching the archive.';
      } finally {
        clearInterval(heartbeat);
      }
      await progress;
      try {
        await updateRun({ status: 'error', streaming: false, error: true, text: error });
      } catch (err) {
        console.error('Could not save failed chat run:', err);
      }
      const failed = { ...runInfo, status: 'error', error };
      await emit('error', failed);
      return failed;
    };

    if (wantStream) {
      const { readable, writable } = new TransformStream();
      const writer = writable.getWriter();
      const sseEnc = new TextEncoder();
      let clientDisconnected = false;
      const disconnect = () => { clientDisconnected = true; };
      writer.closed.catch(disconnect);
      const sendSse: Emit = async (eventName, data) => {
        if (clientDisconnected) return;
        try {
          // The writer serializes events. A backgrounded (not yet cancelled)
          // reader must not apply backpressure to the engine or D1 saves.
          void writer.write(sseEnc.encode(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`)).catch(disconnect);
        } catch {
          disconnect();
        }
      };
      const backgroundPromise = (async () => {
        try {
          await sendSse('run_started', { ...runInfo, status: 'running', updatedAt: now });
          await execute(sendSse);
        } finally {
          if (!clientDisconnected) await writer.close().catch(disconnect);
        }
      })();
      ctx?.waitUntil(backgroundPromise);

      return new Response(readable, {
        status: 200,
        headers: {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-store',
          'X-Robots-Tag': 'noindex, nofollow',
        },
      });
    }

    const result = await execute(async () => {});
    return jsonResponse(result, result.status === 'completed' ? 200 : 503);
  }

  // 9. Fail-closed D1 tree-scope check on private branch assets (/documents/*, /portraits/*, /photos/*, /artifacts/*, /places/*, /sources/*, /audio/*)
  const isPrivateMediaPath =
    decodedPath.startsWith('/documents/') ||
    decodedPath.startsWith('/portraits/') ||
    decodedPath.startsWith('/photos/') ||
    decodedPath.startsWith('/artifacts/') ||
    decodedPath.startsWith('/places/') ||
    decodedPath.startsWith('/sources/') ||
    decodedPath.startsWith('/audio/');

  if (isPrivateMediaPath) {
    // A static demo ACL may authorize static assets only. A bound bucket requires D1.
    const scopesMap = await getAssetScopesFromDb(env.DB, undefined, env.MEDIA_BUCKET ? undefined : async () => {
      const response = await env.ASSETS.fetch(new Request(`${url.origin}/data/asset-scopes.json`));
      return {
        scopes: response.ok ? await response.json() as Record<string, unknown> : {},
        archive: await staticArchive(),
      };
    });
    if (!isAssetPathAllowed(scopesMap, pathname, auth.member.allowedTrees, auth.member.role)) {
      return jsonResponse({ error: 'Forbidden' }, 403);
    }
    return servePrivateMediaR2First(request, pathname, env.MEDIA_BUCKET, env.ASSETS);
  }

  if (decodedPath.startsWith('/assets/')) return serveShellAsset(request, env.ASSETS);

  // 10. Serve the authenticated SPA including /persoon/:id deep links.
  const isPersonDeepLink =
    (request.method === 'GET' || request.method === 'HEAD') &&
    (pathname.startsWith('/persoon/') || pathname.startsWith('/person/'));
  const assetReq = isPersonDeepLink
    ? new Request(`${url.origin}/index.html`, { method: request.method, headers: request.headers })
    : request;
  const assetRes = await env.ASSETS.fetch(assetReq);
  const out = new Response(assetRes.body, assetRes);
  out.headers.set('X-Robots-Tag', 'noindex, nofollow, noarchive');
  out.headers.set('Referrer-Policy', 'no-referrer');
  out.headers.set('X-Frame-Options', 'SAMEORIGIN');

  if ((out.headers.get('content-type') ?? '').includes('text/html')) {
    out.headers.set('Cache-Control', 'private, no-cache');
    out.headers.set('Vary', 'Cookie');
  }
  return out;
}

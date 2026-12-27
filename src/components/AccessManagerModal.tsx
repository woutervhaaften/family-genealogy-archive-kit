import { BRANCH_LABELS, TREE_SCOPES, useLanguage } from '../utils/i18n';
import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  X,
  Shield,
  UserPlus,
  Trash2,
  Mail,
  Check,
  Users,
  AlertCircle,
  Loader2,
  Link2,
  Copy,
  MessageCircle,
  Inbox,
  Activity,
  FileText,
  ExternalLink,
  CheckCircle2,
  XCircle,
  Sparkles,
  Search,
  RefreshCw,
  Code2,
  Eye,
  MessageSquare,
  Ban,
} from 'lucide-react';
import { Lang, Person } from '../types/genealogy';
import { getArchivistName, useArchiveConfig } from '../utils/archiveConfig';

export type TreeScopeId = string;

export interface TreeScopeInfo {
  id: TreeScopeId;
  label: string;
  shortLabel: string;
  description: string;
}

export interface ManagedMember {
  email: string;
  name: string;
  greeting: string;
  relation: string;
  role: 'admin' | 'member';
  allowedTrees: TreeScopeId[];
  defaultRootId?: string | null;
  avatarUrl?: string | null;
  addedAt: string;
  lastLoginAt?: string | null;
}

export type AdminTabKey = 'members' | 'invites' | 'contributions' | 'activity';

interface InviteRecord {
  id: string;
  inviteeName: string;
  relation: string;
  greeting: string;
  role: 'admin' | 'member';
  allowedTrees: TreeScopeId[];
  defaultRootId?: string;
  createdBy: string;
  createdAt: string;
  expiresAt: string;
  claimedAt?: string | null;
  claimedEmail?: string | null;
  revokedAt?: string | null;
  status: 'active' | 'claimed' | 'expired' | 'revoked';
}

interface CreatedInviteBanner {
  id: string;
  inviteeName: string;
  url: string;
  whatsappUrl: string;
  expiresAt: string;
}

interface ContributionRecord {
  id: string;
  submittedByEmail: string;
  submittedByName: string;
  via: string;
  category: string;
  treeScope: string;
  personId?: string;
  personName?: string;
  title: string;
  summary: string;
  proposedChanges: Record<string, unknown>;
  sourceContext?: string;
  conversationId?: string;
  attachmentId?: string;
  attachmentUrl?: string;
  attachmentFilename?: string;
  attachmentMimeType?: string;
  attachmentByteSize?: number;
  status: 'pending' | 'approved' | 'rejected' | 'applied';
  adminNote: string;
  reviewedBy?: string;
  reviewedAt?: string | null;
  createdAt: string;
}

interface ActivityEventRecord {
  id: number | string;
  userEmail: string;
  userName: string;
  userRole: string;
  eventType: string;
  targetType: string;
  targetId: string;
  targetLabel: string;
  metadata: Record<string, unknown>;
  path: string;
  country: string;
  createdAt: string;
}

interface ActivitySummary {
  totalEvents: number;
  uniqueUsers: number;
  byUser: { email: string; name: string; count: number; lastSeen?: string; archivistCount?: number }[];
  byEventType: { eventType: string; count: number }[];
  topPeople: { id: string; label: string; count: number }[];
  topStories: { id: string; label: string; count: number }[];
  recentQuestions: { userName: string; userEmail: string; question: string; model?: string; createdAt: string }[];
}

interface AppliedPatchResult {
  applied?: boolean;
  personId?: string;
  changedFields?: string[];
  archiveVersion?: string;
  detail?: string;
}

export interface AccessManagerModalProps {
  currentUserEmail: string;
  people?: Person[];
  initialTab?: AdminTabKey;
  onClose: () => void;
  onPendingCountChange?: (count: number) => void;
  onArchiveUpdated?: () => void | Promise<void>;
}

const CATEGORY_META: Record<string, { nl: string; en: string; cls: string }> = {
  correction: { nl: 'Correctie', en: 'Correction', cls: 'bg-[#FDF4E7] text-[#8E5B1A]' },
  new_fact: { nl: 'Nieuw feit', en: 'New fact', cls: 'bg-[#EEF6F4] text-[#245748]' },
  new_story: { nl: 'Nieuw verhaal', en: 'New story', cls: 'bg-[#F3EFF8] text-[#5B417A]' },
  new_person: { nl: 'Nieuwe persoon', en: 'New person', cls: 'bg-[#EAF2F8] text-[#245173]' },
  document: { nl: 'Document', en: 'Document', cls: 'bg-[#F5EFEA] text-[#7A4B31]' },
  photo: { nl: 'Foto', en: 'Photo', cls: 'bg-[#F5EFEA] text-[#7A4B31]' },
  document_photo: { nl: 'Document / Foto', en: 'Document / Photo', cls: 'bg-[#F5EFEA] text-[#7A4B31]' },
  other: { nl: 'Overig', en: 'Other', cls: 'bg-[#F2F0E9] text-[#5C5850]' },
};

const EVENT_TYPE_LABELS: Record<string, { nl: string; en: string }> = {
  login: { nl: 'Ingelogd', en: 'Signed in' },
  logout: { nl: 'Uitgelogd', en: 'Signed out' },
  tab_view: { nl: 'Tab geopend', en: 'Tab opened' },
  person_view: { nl: 'Persoon bekeken', en: 'Person viewed' },
  story_view: { nl: 'Verhaal gelezen', en: 'Story read' },
  artifact_view: { nl: 'Archiefstuk bekeken', en: 'Artifact viewed' },
  place_view: { nl: 'Plaats bekeken', en: 'Place viewed' },
  film_play: { nl: 'Film afgespeeld', en: 'Film played' },
  search: { nl: 'Gezocht', en: 'Searched' },
  archivist_chat: { nl: 'Vraag aan de archivaris', en: 'Question to the archivist' },
  archivist_voice: { nl: 'Spraak met de archivaris', en: 'Voice chat with the archivist' },
  archivist_tts: { nl: 'Voorgelezen', en: 'Read aloud' },
  invite_created: { nl: 'Uitnodiging gemaakt', en: 'Invite created' },
  invite_claimed: { nl: 'Uitnodiging geclaimd', en: 'Invite claimed' },
  contribution_submitted: { nl: 'Bijdrage ingestuurd', en: 'Contribution submitted' },
  contribution_submit: { nl: 'Bijdrage ingestuurd', en: 'Contribution submitted' },
  contribution_reviewed: { nl: 'Bijdrage beoordeeld', en: 'Contribution reviewed' },
  contribution_applied: { nl: 'Bijdrage toegepast', en: 'Contribution applied' },
  admin_config_updated: { nl: 'Archiefinstellingen bijgewerkt', en: 'Archive settings updated' },
};

function initials(name: string, email: string): string {
  const parts = (name || email).trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0]![0]! + parts[parts.length - 1]![0]!).toUpperCase();
  return (parts[0] || '?').slice(0, 2).toUpperCase();
}

function formatDateTime(iso: string | null | undefined, lang: Lang): string {
  if (!iso) return lang === 'nl' ? 'Nog niet ingelogd' : 'Not signed in yet';
  try {
    const normalized = iso.includes('T') ? iso : `${iso.replace(' ', 'T')}Z`;
    return new Date(normalized).toLocaleString(lang === 'nl' ? 'nl-NL' : 'en-GB', {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

function formatShortDate(iso: string | null | undefined, lang: Lang): string {
  if (!iso) return '—';
  try {
    const normalized = iso.includes('T') ? iso : `${iso.replace(' ', 'T')}Z`;
    return new Date(normalized).toLocaleDateString(lang === 'nl' ? 'nl-NL' : 'en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  } catch {
    return iso;
  }
}

function formatBytes(n?: number): string {
  if (!n || n <= 0) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function parseJsonObject(raw: unknown): Record<string, unknown> {
  if (!raw) return {};
  if (typeof raw === 'object' && !Array.isArray(raw)) return raw as Record<string, unknown>;
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
    } catch {
      return {};
    }
  }
  return {};
}

function parseStringArray(raw: unknown): TreeScopeId[] {
  if (Array.isArray(raw)) return raw.map(String) as TreeScopeId[];
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed.map(String) as TreeScopeId[]) : [];
    } catch {
      return [];
    }
  }
  return [];
}

function normalizeInvite(row: Record<string, unknown>): InviteRecord {
  const claimedAt = (row.claimedAt ?? row.claimed_at ?? null) as string | null;
  const revokedAt = (row.revokedAt ?? row.revoked_at ?? null) as string | null;
  const expiresAt = String(row.expiresAt ?? row.expires_at ?? '');
  const rawStatus = String(row.status || '');
  let status: InviteRecord['status'] = 'active';
  if (rawStatus === 'claimed' || rawStatus === 'revoked' || rawStatus === 'expired' || rawStatus === 'active') {
    status = rawStatus;
  } else if (revokedAt) {
    status = 'revoked';
  } else if (claimedAt) {
    status = 'claimed';
  } else if (
    expiresAt &&
    new Date(expiresAt.includes('T') ? expiresAt : `${expiresAt.replace(' ', 'T')}Z`).getTime() < Date.now()
  ) {
    status = 'expired';
  }
  return {
    id: String(row.id || ''),
    inviteeName: String(row.inviteeName ?? row.invitee_name ?? ''),
    relation: String(row.relation || ''),
    greeting: String(row.greeting || ''),
    role: row.role === 'admin' ? 'admin' : 'member',
    allowedTrees: parseStringArray(row.allowedTrees ?? row.allowed_trees),
    defaultRootId: String(row.defaultRootId ?? row.default_root_id ?? '') || undefined,
    createdBy: String(row.createdBy ?? row.created_by ?? ''),
    createdAt: String(row.createdAt ?? row.created_at ?? ''),
    expiresAt,
    claimedAt,
    claimedEmail: (row.claimedEmail ?? row.claimed_email ?? null) as string | null,
    revokedAt,
    status,
  };
}

function normalizeContribution(row: Record<string, unknown>): ContributionRecord {
  const att = (row.attachment && typeof row.attachment === 'object' ? row.attachment : null) as Record<
    string,
    unknown
  > | null;
  const attachmentId = String(row.attachmentId ?? row.attachment_id ?? att?.id ?? '') || undefined;
  const rawUrl = String(row.attachmentUrl ?? row.attachment_url ?? att?.url ?? '');
  const attachmentUrl =
    rawUrl || (attachmentId ? `/api/admin/contributions/attachment/${encodeURIComponent(attachmentId)}` : undefined);

  return {
    id: String(row.id || ''),
    submittedByEmail: String(row.submittedByEmail ?? row.submitted_by_email ?? ''),
    submittedByName: String(row.submittedByName ?? row.submitted_by_name ?? ''),
    via: String(row.via || 'archivist'),
    category: String(row.category || 'correction'),
    treeScope: String(row.treeScope ?? row.tree_scope ?? ''),
    personId: String(row.personId ?? row.person_id ?? '') || undefined,
    personName: String(row.personName ?? row.person_name ?? '') || undefined,
    title: String(row.title || ''),
    summary: String(row.summary || ''),
    proposedChanges: parseJsonObject(row.proposedChanges ?? row.proposed_changes_json ?? row.proposed_changes),
    sourceContext: String(row.sourceContext ?? row.source_context ?? '') || undefined,
    conversationId: String(row.conversationId ?? row.conversation_id ?? '') || undefined,
    attachmentId,
    attachmentUrl,
    attachmentFilename:
      String(row.attachmentFilename ?? row.attachment_filename ?? att?.filename ?? '') || undefined,
    attachmentMimeType:
      String(row.attachmentMimeType ?? row.attachment_mime_type ?? att?.mimeType ?? att?.mime_type ?? '') || undefined,
    attachmentByteSize:
      Number(row.attachmentByteSize ?? row.attachment_byte_size ?? att?.byteSize ?? att?.byte_size ?? 0) || undefined,
    status: (['pending', 'approved', 'rejected', 'applied'].includes(String(row.status))
      ? String(row.status)
      : 'pending') as ContributionRecord['status'],
    adminNote: String(row.adminNote ?? row.admin_note ?? ''),
    reviewedBy: String(row.reviewedBy ?? row.reviewed_by ?? '') || undefined,
    reviewedAt: (row.reviewedAt ?? row.reviewed_at ?? null) as string | null,
    createdAt: String(row.createdAt ?? row.created_at ?? ''),
  };
}

function normalizeActivityEvent(row: Record<string, unknown>, idx: number): ActivityEventRecord {
  return {
    id: (row.id as number | string) ?? idx,
    userEmail: String(row.userEmail ?? row.user_email ?? ''),
    userName: String(row.userName ?? row.user_name ?? ''),
    userRole: String(row.userRole ?? row.user_role ?? 'member'),
    eventType: String(row.eventType ?? row.event_type ?? ''),
    targetType: String(row.targetType ?? row.target_type ?? ''),
    targetId: String(row.targetId ?? row.target_id ?? ''),
    targetLabel: String(row.targetLabel ?? row.target_label ?? ''),
    metadata: parseJsonObject(row.metadata ?? row.metadata_json),
    path: String(row.path || ''),
    country: String(row.country || ''),
    createdAt: String(row.createdAt ?? row.created_at ?? ''),
  };
}

function normalizeActivitySummary(raw: Record<string, unknown> | undefined): ActivitySummary {
  const s = raw || {};
  const byUserRaw = Array.isArray(s.byUser) ? s.byUser : [];
  const topPeopleRaw = Array.isArray(s.topPeople) ? s.topPeople : [];
  const topStoriesRaw = Array.isArray(s.topStories) ? s.topStories : [];
  const questionsRaw = Array.isArray(s.recentQuestions) ? s.recentQuestions : [];

  let byEventType: { eventType: string; count: number }[] = [];
  if (Array.isArray(s.byEventType)) {
    byEventType = s.byEventType.map((t: Record<string, unknown>) => ({
      eventType: String(t.eventType ?? t.event_type ?? t.type ?? ''),
      count: Number(t.count ?? 0),
    }));
  } else if (s.byEventType && typeof s.byEventType === 'object') {
    byEventType = Object.entries(s.byEventType as Record<string, unknown>)
      .map(([eventType, count]) => ({ eventType, count: Number(count || 0) }))
      .sort((a, b) => b.count - a.count);
  }

  return {
    totalEvents: Number(s.totalEvents ?? s.total_events ?? 0),
    uniqueUsers: Number(s.uniqueUsers ?? s.unique_users ?? 0),
    byUser: byUserRaw.map((u: Record<string, unknown>) => ({
      email: String(u.email ?? u.userEmail ?? u.user_email ?? ''),
      name: String(u.name ?? u.userName ?? u.user_name ?? u.email ?? ''),
      count: Number(u.count ?? u.events ?? 0),
      lastSeen: String(u.lastSeen ?? u.last_seen ?? u.lastAt ?? u.last_at ?? '') || undefined,
      archivistCount: Number(u.archivistCount ?? u.archivist_count ?? 0) || 0,
    })),
    byEventType,
    topPeople: topPeopleRaw.map((p: Record<string, unknown>) => ({
      id: String(p.id ?? p.targetId ?? p.target_id ?? ''),
      label: String(p.label ?? p.targetLabel ?? p.target_label ?? p.name ?? p.id ?? ''),
      count: Number(p.count ?? 0),
    })),
    topStories: topStoriesRaw.map((st: Record<string, unknown>) => ({
      id: String(st.id ?? st.targetId ?? st.target_id ?? ''),
      label: String(st.label ?? st.targetLabel ?? st.target_label ?? st.title ?? st.id ?? ''),
      count: Number(st.count ?? 0),
    })),
    recentQuestions: questionsRaw.map((q: Record<string, unknown>) => ({
      userName: String(q.userName ?? q.user_name ?? q.name ?? ''),
      userEmail: String(q.userEmail ?? q.user_email ?? q.email ?? ''),
      question: String(q.question ?? q.targetLabel ?? q.target_label ?? ''),
      model: String(q.model || '') || undefined,
      createdAt: String(q.createdAt ?? q.created_at ?? ''),
    })),
  };
}

export const AccessManagerModal: React.FC<AccessManagerModalProps> = ({
  currentUserEmail,
  people = [],
  initialTab = 'members',
  onClose,
  onPendingCountChange,
  onArchiveUpdated,
}) => {
  const { t, lang } = useLanguage();
  const { site, treeScopes: configTreeScopes, getTreeScopeMeta } = useArchiveConfig();
  const configScopes = useMemo<TreeScopeInfo[]>(
    () => configTreeScopes.length
      ? configTreeScopes.map((sc) => getTreeScopeMeta(sc.id, lang))
      : TREE_SCOPES.map((id) => ({
          id,
          label: BRANCH_LABELS[id][lang],
          shortLabel: BRANCH_LABELS[id][lang],
          description: '',
        })),
    [configTreeScopes, getTreeScopeMeta, lang],
  );
  const [tab, setTab] = useState<AdminTabKey>(initialTab);
  const [apiScopes, setApiScopes] = useState<TreeScopeInfo[]>([]);
  // Prefer the bilingual archive config per scope when the admin API returns single-language labels.
  const scopes = useMemo<TreeScopeInfo[]>(() => {
    if (apiScopes.length === 0) return configScopes;
    const configById = new Map(configScopes.map((sc) => [sc.id, sc]));
    return apiScopes.map((sc) => configById.get(sc.id) ?? sc);
  }, [apiScopes, configScopes]);
  const archivistName = getArchivistName(site, lang);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Tab 1: Members
  const [members, setMembers] = useState<ManagedMember[]>([]);
  const [protectedAdmins, setProtectedAdmins] = useState<Set<string>>(new Set());
  const [loadingMembers, setLoadingMembers] = useState(true);
  const [savingEmail, setSavingEmail] = useState<string | null>(null);
  const [newEmail, setNewEmail] = useState('');
  const [newName, setNewName] = useState('');
  const [newGreeting, setNewGreeting] = useState('');
  const [newRelation, setNewRelation] = useState('');
  const [newRole, setNewRole] = useState<'member' | 'admin'>('member');
  const [newTrees, setNewTrees] = useState<TreeScopeId[]>(() =>
    scopes[0] ? [scopes[0].id] : [],
  );
  const [addingMember, setAddingMember] = useState(false);

  // Tab 2: WhatsApp Invites
  const [invites, setInvites] = useState<InviteRecord[]>([]);
  const [loadingInvites, setLoadingInvites] = useState(false);
  const [inviteName, setInviteName] = useState('');
  const [inviteRelation, setInviteRelation] = useState('');
  const [inviteGreeting, setInviteGreeting] = useState('');
  const [inviteRole, setInviteRole] = useState<'member' | 'admin'>('member');
  const [inviteTrees, setInviteTrees] = useState<TreeScopeId[]>(() =>
    scopes[0] ? [scopes[0].id] : [],
  );
  const [inviteRootId, setInviteRootId] = useState('');
  const [inviteRootQuery, setInviteRootQuery] = useState('');
  const [inviteRootOpen, setInviteRootOpen] = useState(false);
  const [inviteDays, setInviteDays] = useState<number>(14);
  const [creatingInvite, setCreatingInvite] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [createdBanner, setCreatedBanner] = useState<CreatedInviteBanner | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);

  // Tab 3: Contributions
  const [contribFilter, setContribFilter] = useState<'pending' | 'approved' | 'applied' | 'rejected' | 'all'>('pending');
  const [contributions, setContributions] = useState<ContributionRecord[]>([]);
  const [pendingCount, setPendingCount] = useState<number>(0);
  const [loadingContribs, setLoadingContribs] = useState(false);
  const [adminNotes, setAdminNotes] = useState<Record<string, string>>({});
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const [copiedJsonId, setCopiedJsonId] = useState<string | null>(null);

  // Tab 4: Activity & Analytics
  const [activityDays, setActivityDays] = useState<number>(30);
  const [activityUser, setActivityUser] = useState<string>('');
  const [activityType, setActivityType] = useState<string>('');
  const [activityEvents, setActivityEvents] = useState<ActivityEventRecord[]>([]);
  const [activitySummary, setActivitySummary] = useState<ActivitySummary>({
    totalEvents: 0,
    uniqueUsers: 0,
    byUser: [],
    byEventType: [],
    topPeople: [],
    topStories: [],
    recentQuestions: [],
  });
  const [loadingActivity, setLoadingActivity] = useState(false);

  const eventTypeLabel = (eventType: string) => {
    const meta = EVENT_TYPE_LABELS[eventType];
    return meta ? t(meta.nl, meta.en) : eventType;
  };

  const peopleById = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);
  const scopeLabelById = useMemo(
    () => new Map(scopes.map((s) => [s.id, s.shortLabel])),
    [scopes],
  );

  const filteredRootPeople = useMemo(() => {
    const q = inviteRootQuery.trim().toLowerCase();
    if (!q) return people.slice(0, 8);
    return people
      .filter((p) => `${p.displayName} ${p.birthYear || ''}`.toLowerCase().includes(q))
      .slice(0, 10);
  }, [people, inviteRootQuery]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    if (scopes.length === 0) return;
    const firstId = scopes[0]!.id;
    setNewTrees((prev) => (prev.length && prev.every((id) => scopes.some((s) => s.id === id)) ? prev : [firstId]));
    setInviteTrees((prev) => (prev.length && prev.every((id) => scopes.some((s) => s.id === id)) ? prev : [firstId]));
  }, [scopes]);

  const flash = useCallback((msg: string, durationMs = 3600) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), durationMs);
  }, []);

  const loadMembers = useCallback(async () => {
    setLoadingMembers(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/members', { credentials: 'same-origin' });
      if (!res.ok) throw new Error(t('Geen beheerrechten of sessie verlopen.', 'No admin rights, or your session has expired.'));
      const json = await res.json();
      setMembers(json.members || []);
      if (Array.isArray(json.treeScopes) && json.treeScopes.length > 0) {
        setApiScopes(json.treeScopes);
      }
      setProtectedAdmins(new Set((json.protectedAdmins || []).map((e: string) => e.toLowerCase())));
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : t('Leden laden mislukt.', 'Could not load members.'));
    } finally {
      setLoadingMembers(false);
    }
  }, [t]);

  const loadInvites = useCallback(async () => {
    setLoadingInvites(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/invites', { credentials: 'same-origin' });
      if (!res.ok) throw new Error(t('Uitnodigingslinks laden mislukt.', 'Could not load invite links.'));
      const json = (await res.json()) as { invites?: Record<string, unknown>[] };
      setInvites((json.invites || []).map(normalizeInvite));
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : t('Uitnodigingen laden mislukt.', 'Could not load invites.'));
    } finally {
      setLoadingInvites(false);
    }
  }, [t]);

  const loadContributions = useCallback(
    async (statusFilter = contribFilter) => {
      setLoadingContribs(true);
      setError(null);
      try {
        const res = await fetch(`/api/admin/contributions?status=${encodeURIComponent(statusFilter)}`, {
          credentials: 'same-origin',
        });
        if (!res.ok) throw new Error(t('Bijdragen laden mislukt.', 'Could not load contributions.'));
        const json = (await res.json()) as {
          contributions?: Record<string, unknown>[];
          pendingCount?: number;
        };
        const items = (json.contributions || []).map(normalizeContribution);
        setContributions(items);
        if (typeof json.pendingCount === 'number') {
          setPendingCount(json.pendingCount);
          onPendingCountChange?.(json.pendingCount);
        }
        setAdminNotes((prev) => {
          const next = { ...prev };
          for (const it of items) {
            if (next[it.id] === undefined) next[it.id] = it.adminNote || '';
          }
          return next;
        });
      } catch (e: unknown) {
        setError(e instanceof Error ? e.message : t('Bijdragen laden mislukt.', 'Could not load contributions.'));
      } finally {
        setLoadingContribs(false);
      }
    },
    [contribFilter, onPendingCountChange, t],
  );

  const loadActivity = useCallback(async () => {
    setLoadingActivity(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        limit: '150',
        days: String(activityDays),
      });
      if (activityUser) params.set('user', activityUser);
      if (activityType) params.set('type', activityType);
      const res = await fetch(`/api/admin/activity?${params.toString()}`, {
        credentials: 'same-origin',
      });
      if (!res.ok) throw new Error(t('Activiteitsoverzicht laden mislukt.', 'Could not load the activity overview.'));
      const json = (await res.json()) as {
        events?: Record<string, unknown>[];
        summary?: Record<string, unknown>;
      };
      setActivityEvents((json.events || []).map(normalizeActivityEvent));
      setActivitySummary(normalizeActivitySummary(json.summary));
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : t('Activiteit laden mislukt.', 'Could not load activity.'));
    } finally {
      setLoadingActivity(false);
    }
  }, [activityDays, activityUser, activityType, t]);

  // Initial load: members + pending count for badge
  useEffect(() => {
    loadMembers();
    loadContributions('pending');
  }, [loadMembers]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (tab === 'invites') loadInvites();
    if (tab === 'contributions') loadContributions(contribFilter);
    if (tab === 'activity') loadActivity();
  }, [tab, contribFilter, loadInvites, loadContributions, loadActivity]);

  // ---- Member actions ----
  const updateMember = async (member: ManagedMember, patch: Partial<ManagedMember>) => {
    const nextTrees = patch.allowedTrees ?? member.allowedTrees;
    const nextRole = patch.role ?? member.role;
    if (nextRole === 'member' && nextTrees.length === 0) {
      setError(t('Een familielid moet minstens één stamboom kunnen zien.', 'A family member must be able to see at least one family tree.'));
      return;
    }
    setError(null);
    setSavingEmail(member.email);
    try {
      const res = await fetch('/api/admin/members', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: member.email,
          name: patch.name ?? member.name,
          greeting: patch.greeting ?? member.greeting,
          relation: patch.relation ?? member.relation,
          role: nextRole,
          allowedTrees: nextTrees,
          defaultRootId: patch.defaultRootId !== undefined ? patch.defaultRootId : member.defaultRootId,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || t('Opslaan mislukt.', 'Saving failed.'));
      setMembers((prev) => prev.map((m) => (m.email === member.email ? json.member : m)));
      flash(t(`Rechten bijgewerkt voor ${member.name}`, `Permissions updated for ${member.name}`));
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : t('Opslaan mislukt.', 'Saving failed.'));
    } finally {
      setSavingEmail(null);
    }
  };

  const toggleTreeForMember = (member: ManagedMember, scopeId: TreeScopeId) => {
    const has = member.allowedTrees.includes(scopeId);
    const next = has
      ? member.allowedTrees.filter((t) => t !== scopeId)
      : [...member.allowedTrees, scopeId];
    updateMember(member, { allowedTrees: next });
  };

  const handleAddMember = async (e: React.FormEvent) => {
    e.preventDefault();
    const email = newEmail.trim().toLowerCase();
    if (!email || !email.includes('@')) {
      setError(t('Vul een geldig e-mailadres in.', 'Enter a valid email address.'));
      return;
    }
    if (newRole === 'member' && newTrees.length === 0) {
      setError(t('Kies minstens één stamboom voor dit familielid.', 'Choose at least one family tree for this family member.'));
      return;
    }
    setAddingMember(true);
    setError(null);
    try {
      const firstName = (newName.trim() || email.split('@')[0] || t('Familie', 'Family')).split(/\s+/)[0];
      const res = await fetch('/api/admin/members', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email,
          name: newName.trim() || firstName,
          greeting: newGreeting.trim() || t(`Hoi ${firstName}`, `Hi ${firstName}`),
          relation: newRelation.trim() || t('Familie', 'Family'),
          role: newRole,
          allowedTrees: newRole === 'admin' ? scopes.map((s) => s.id) : newTrees,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || t('Toevoegen mislukt.', 'Adding the member failed.'));
      setNewEmail('');
      setNewName('');
      setNewGreeting('');
      setNewRelation('');
      setNewRole('member');
      setNewTrees(scopes[0] ? [scopes[0].id] : []);
      await loadMembers();
      flash(t(`${json.member.name} toegevoegd`, `${json.member.name} added`));
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : t('Toevoegen mislukt.', 'Adding the member failed.'));
    } finally {
      setAddingMember(false);
    }
  };

  const handleDeleteMember = async (member: ManagedMember) => {
    if (!window.confirm(t(`Toegang van ${member.name} (${member.email}) intrekken?`, `Revoke access for ${member.name} (${member.email})?`))) return;
    setSavingEmail(member.email);
    setError(null);
    try {
      const res = await fetch(`/api/admin/members/${encodeURIComponent(member.email)}`, {
        method: 'DELETE',
        credentials: 'same-origin',
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || t('Verwijderen mislukt.', 'Removing access failed.'));
      setMembers((prev) => prev.filter((m) => m.email !== member.email));
      flash(t(`Toegang van ${member.name} ingetrokken`, `Access revoked for ${member.name}`));
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : t('Verwijderen mislukt.', 'Removing access failed.'));
    } finally {
      setSavingEmail(null);
    }
  };

  const handleSendEmailInvite = async (member: ManagedMember) => {
    if (
      !window.confirm(
        t(
          `Persoonlijke uitnodigingsmail sturen naar ${member.name} (${member.email}) met directe inloglink?`,
          `Send a personal invitation email with a direct sign-in link to ${member.name} (${member.email})?`,
        ),
      )
    ) {
      return;
    }
    setSavingEmail(member.email);
    setError(null);
    try {
      const res = await fetch('/api/admin/invite', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: member.email, mode: 'invite' }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || t('Versturen mislukt.', 'Sending failed.'));
      flash(t(`Persoonlijke uitnodiging verstuurd naar ${member.email}`, `Personal invitation sent to ${member.email}`));
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : t('Versturen mislukt.', 'Sending failed.'));
    } finally {
      setSavingEmail(null);
    }
  };

  // ---- WhatsApp Invite actions ----
  const handleCreateInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedName = inviteName.trim();
    if (!cleanedName) {
      setError(t('Vul de naam in van het familielid dat je wilt uitnodigen.', 'Enter the name of the family member you want to invite.'));
      return;
    }
    const chosenTrees = inviteRole === 'admin' ? scopes.map((s) => s.id) : inviteTrees;
    if (chosenTrees.length === 0) {
      setError(t('Kies minstens één toegestane familietak.', 'Choose at least one permitted family branch.'));
      return;
    }

    setCreatingInvite(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/invites', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          inviteeName: cleanedName,
          relation: inviteRelation.trim() || undefined,
          greeting: inviteGreeting.trim() || undefined,
          role: inviteRole,
          allowedTrees: chosenTrees,
          defaultRootId: inviteRootId || undefined,
          expiresInDays: inviteDays,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        invite?: Record<string, unknown>;
        error?: string;
      };
      if (!res.ok || !json.invite) {
        throw new Error(json.error || t('Uitnodigingslink maken mislukt.', 'Could not create the invite link.'));
      }
      const inv = json.invite;
      const url = String(inv.url || '');
      const archiveName = t(site.titleNl || 'ons familiearchief', site.titleEn || 'our family archive');
      const whatsappUrl =
        String(inv.whatsappUrl || '') ||
        `https://wa.me/?text=${encodeURIComponent(
          t(
            `Hoi ${cleanedName}, ik heb je persoonlijk uitgenodigd voor ${archiveName}! Open deze link om direct toegang te krijgen: ${url}`,
            `Hi ${cleanedName}, I have personally invited you to ${archiveName}! Open this link to get direct access: ${url}`,
          ),
        )}`;
      setCreatedBanner({
        id: String(inv.id || ''),
        inviteeName: cleanedName,
        url,
        whatsappUrl,
        expiresAt: String(inv.expiresAt ?? inv.expires_at ?? ''),
      });
      setCopiedUrl(false);
      setInviteName('');
      setInviteRelation('');
      setInviteGreeting('');
      setInviteRole('member');
      setInviteRootId('');
      setInviteRootQuery('');
      await loadInvites();
      flash(t(`Persoonlijke WhatsApp-link aangemaakt voor ${cleanedName}`, `Personal WhatsApp link created for ${cleanedName}`));
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : t('Aanmaken mislukt.', 'Creating the invite failed.'));
    } finally {
      setCreatingInvite(false);
    }
  };

  const handleRevokeInvite = async (inv: InviteRecord) => {
    if (!window.confirm(t(`Uitnodigingslink voor ${inv.inviteeName} intrekken?`, `Revoke the invite link for ${inv.inviteeName}?`))) return;
    setRevokingId(inv.id);
    setError(null);
    try {
      const res = await fetch(`/api/admin/invites/${encodeURIComponent(inv.id)}`, {
        method: 'DELETE',
        credentials: 'same-origin',
      });
      if (!res.ok) {
        const json = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(json.error || t('Intrekken mislukt.', 'Revoking failed.'));
      }
      await loadInvites();
      flash(t(`Link voor ${inv.inviteeName} ingetrokken`, `Link for ${inv.inviteeName} revoked`));
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : t('Intrekken mislukt.', 'Revoking failed.'));
    } finally {
      setRevokingId(null);
    }
  };

  const copyInviteUrl = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedUrl(true);
      flash(t('Uitnodigingslink gekopieerd naar klembord', 'Invite link copied to clipboard'));
      setTimeout(() => setCopiedUrl(false), 2400);
    } catch {
      setError(t('Kopiëren naar klembord mislukt.', 'Copying to clipboard failed.'));
    }
  };

  // ---- Contribution review actions ----
  const handleReviewContribution = async (
    item: ContributionRecord,
    status: 'approved' | 'applied' | 'rejected' | 'pending',
    options?: { applyNow?: boolean },
  ) => {
    setReviewingId(item.id);
    setError(null);
    try {
      const res = await fetch(`/api/admin/contributions/${encodeURIComponent(item.id)}`, {
        method: 'PATCH',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status,
          adminNote: (adminNotes[item.id] ?? item.adminNote ?? '').trim(),
          ...(options?.applyNow ? { applyNow: true } : {}),
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        appliedResult?: AppliedPatchResult;
        error?: string;
      };
      if (!res.ok) throw new Error(json.error || t('Bijwerken mislukt.', 'Updating failed.'));
      await loadContributions(contribFilter);

      if (options?.applyNow || json.appliedResult?.applied) {
        await onArchiveUpdated?.();
      }

      if (json.appliedResult?.detail) {
        flash(
          t(
            json.appliedResult.detail,
            json.appliedResult.applied
              ? `Contribution “${item.title}” applied to the archive`
              : `Not applied automatically: ${json.appliedResult.detail}`,
          ),
          5400,
        );
      } else {
        const statusLabel =
          status === 'approved'
            ? t('goedgekeurd', 'approved')
            : status === 'applied'
              ? t('gemarkeerd als verwerkt', 'marked as processed')
              : status === 'rejected'
                ? t('afgewezen', 'rejected')
                : t('heropend', 'reopened');
        flash(t(`Bijdrage “${item.title}” ${statusLabel}`, `Contribution “${item.title}” ${statusLabel}`));
      }
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : t('Bijwerken mislukt.', 'Updating failed.'));
    } finally {
      setReviewingId(null);
    }
  };

  const copyContributionJson = async (item: ContributionRecord) => {
    const payload = {
      id: item.id,
      category: item.category,
      treeScope: item.treeScope,
      personId: item.personId || null,
      personName: item.personName || null,
      title: item.title,
      summary: item.summary,
      proposedChanges: item.proposedChanges,
      sourceContext: item.sourceContext || null,
      submittedBy: `${item.submittedByName} <${item.submittedByEmail}>`,
      attachmentId: item.attachmentId || null,
      attachmentFilename: item.attachmentFilename || null,
      adminNote: adminNotes[item.id] ?? item.adminNote ?? '',
    };
    try {
      await navigator.clipboard.writeText(JSON.stringify(payload, null, 2));
      setCopiedJsonId(item.id);
      flash(t('JSON gekopieerd voor verwerking in het archief', 'JSON copied for processing in the archive'));
      setTimeout(() => setCopiedJsonId((cur) => (cur === item.id ? null : cur)), 2200);
    } catch {
      setError(t('JSON kopiëren mislukt.', 'Copying the JSON failed.'));
    }
  };

  const archivistQuestionCount = useMemo(() => {
    const chatCount = activitySummary.byEventType
      .filter((t) => t.eventType === 'archivist_chat' || t.eventType === 'archivist_voice')
      .reduce((sum, t) => sum + t.count, 0);
    return Math.max(chatCount, activitySummary.recentQuestions.length);
  }, [activitySummary]);

  const activeInvitesCount = useMemo(
    () => invites.filter((i) => i.status === 'active').length,
    [invites],
  );

  const isImageAttachment = (c: ContributionRecord) =>
    Boolean(
      c.attachmentMimeType?.startsWith('image/') ||
        (c.attachmentFilename && /\.(jpe?g|png|webp|gif)$/i.test(c.attachmentFilename)),
    );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-2.5 backdrop-blur-[2px] sm:p-5"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('Rechten & familiebeheer', 'Access & family management')}
        className="pill-shadow flex max-h-[93dvh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl bg-[#FAF9F5]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-2 border-b border-[#E8E5DC] bg-white px-4 py-3.5 sm:items-center sm:px-6 sm:py-4">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#EFF6F4] text-[#265D5A]">
              <Shield className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h2 className="font-serif-editorial text-xl leading-tight text-[#1C1A17] sm:text-2xl">
                {t('Rechten & familiebeheer', 'Access & family management')}
              </h2>
              <p className="text-[12px] text-[#6B665D]">
                {t(
                  'Ledenrechten, WhatsApp-uitnodigingen, binnengekomen familiesuggesties en gebruiksstatistieken',
                  'Member permissions, WhatsApp invitations, incoming family suggestions, and usage statistics',
                )}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="-mr-1.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[#6B665D] transition hover:bg-[#F2F0E9] hover:text-[#1C1A17]"
            aria-label={t('Sluiten', 'Close')}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 4 Navigation Tabs & Toast — compact single-row fit at 360px */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#ECE8DF] bg-white/90 px-3 py-2 sm:px-6 sm:py-2.5">
          <div className="no-scrollbar flex w-full sm:w-auto max-w-full gap-1 sm:gap-1.5 overflow-x-auto">
            <button
              type="button"
              onClick={() => setTab('members')}
              className={`inline-flex max-sm:min-h-10 shrink-0 items-center gap-1.5 rounded-full px-2 sm:px-3.5 py-1.5 text-[12px] font-medium whitespace-nowrap transition ${
                tab === 'members'
                  ? 'bg-[#1C1A17] text-[#FAF9F5]'
                  : 'text-[#5C5850] hover:bg-[#F2F0E9]'
              }`}
            >
              <Users className="hidden sm:inline h-3.5 w-3.5" />
              <span>
                {t('Leden', 'Members')} ({members.length})
              </span>
            </button>

            <button
              type="button"
              onClick={() => setTab('invites')}
              className={`inline-flex max-sm:min-h-10 shrink-0 items-center gap-1.5 rounded-full px-2 sm:px-3.5 py-1.5 text-[12px] font-medium whitespace-nowrap transition ${
                tab === 'invites'
                  ? 'bg-[#1C1A17] text-[#FAF9F5]'
                  : 'text-[#5C5850] hover:bg-[#F2F0E9]'
              }`}
            >
              <Link2 className="hidden sm:inline h-3.5 w-3.5" />
              <span className="sm:hidden">{t('Uitnodigen', 'Invites')}</span>
              <span className="hidden sm:inline">
                {t('WhatsApp Uitnodigingen', 'WhatsApp Invites')}
              </span>
              {activeInvitesCount > 0 && (
                <span
                  className={`rounded-full px-1.5 py-0.2 text-[11px] font-semibold ${
                    tab === 'invites' ? 'bg-white/20 text-white' : 'bg-[#EFF6F4] text-[#245748]'
                  }`}
                >
                  {activeInvitesCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setTab('contributions')}
              className={`inline-flex max-sm:min-h-10 shrink-0 items-center gap-1.5 rounded-full px-2 sm:px-3.5 py-1.5 text-[12px] font-medium whitespace-nowrap transition ${
                tab === 'contributions'
                  ? 'bg-[#1C1A17] text-[#FAF9F5]'
                  : 'text-[#5C5850] hover:bg-[#F2F0E9]'
              }`}
            >
              <Inbox className="hidden sm:inline h-3.5 w-3.5" />
              <span className="sm:hidden">{t('Suggesties', 'Inbox')}</span>
              <span className="hidden sm:inline">
                {t('Suggesties & Bijdragen', 'Suggestions & Inbox')}
              </span>
              {pendingCount > 0 && (
                <span className="rounded-full bg-[#B5543A] px-1.5 py-0.2 text-[11px] font-semibold text-white">
                  {pendingCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setTab('activity')}
              className={`inline-flex max-sm:min-h-10 shrink-0 items-center gap-1.5 rounded-full px-2 sm:px-3.5 py-1.5 text-[12px] font-medium whitespace-nowrap transition ${
                tab === 'activity'
                  ? 'bg-[#1C1A17] text-[#FAF9F5]'
                  : 'text-[#5C5850] hover:bg-[#F2F0E9]'
              }`}
            >
              <Activity className="hidden sm:inline h-3.5 w-3.5" />
              <span className="sm:hidden">{t('Activiteit', 'Activity')}</span>
              <span className="hidden sm:inline">
                {t('Activiteit & Gebruik', 'Activity & Usage')}
              </span>
            </button>
          </div>

          {toast && (
            <div
              role="status"
              title={toast}
              className="inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-full bg-[#EFF7F4] px-3 py-1 text-[12px] font-medium text-[#245748]"
            >
              <Check className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{toast}</span>
            </div>
          )}
        </div>

        {error && (
          <div className="mx-4 mt-3 flex items-center justify-between gap-2 rounded-xl border border-[#F0D2CB] bg-[#FDF3F1] px-4 py-2.5 text-[12px] text-[#8A3A2B] sm:mx-6">
            <div className="flex min-w-0 items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span className="min-w-0 break-words">{error}</span>
            </div>
            <button
              type="button"
              onClick={() => setError(null)}
              className="shrink-0 rounded-full p-1 hover:bg-[#F6E2DD] max-sm:flex max-sm:h-10 max-sm:w-10 max-sm:items-center max-sm:justify-center max-sm:-my-1.5 max-sm:-mr-2"
              aria-label={t('Foutmelding sluiten', 'Dismiss error')}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Tab Viewport */}
        <div className="flex-1 overflow-y-auto overscroll-contain px-3.5 py-4 sm:px-6 sm:py-5">
          {/* ============================================================ */}
          {/* TAB 1: LEDEN (MEMBERS)                                       */}
          {/* ============================================================ */}
          {tab === 'members' && (
            loadingMembers ? (
              <div className="flex items-center justify-center py-16 text-[12px] text-[#7B756A]">
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                {t('Familieleden laden…', 'Loading family members…')}
              </div>
            ) : (
              <div className="space-y-6">
                <form
                  onSubmit={handleAddMember}
                  className="rounded-2xl border border-[#E6E2D8] bg-white p-4 shadow-2xs"
                >
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-[12px] font-semibold text-[#1C1A17]">
                      <UserPlus className="h-4 w-4 text-[#2E6254]" />
                      {t('Direct familielid toevoegen op e-mailadres', 'Add a family member directly by email address')}
                    </div>
                    <button
                      type="button"
                      onClick={() => setTab('invites')}
                      className="max-sm:min-h-10 inline-flex items-center gap-1 text-[11px] font-medium text-[#265D5A] hover:underline"
                    >
                      <MessageCircle className="h-3 w-3" />
                      {t('Geen e-mail? Maak een WhatsApp-link →', 'No email? Create a WhatsApp link →')}
                    </button>
                  </div>
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-[1.2fr_1fr_1.1fr_1.5fr]">
                    <input
                      type="email"
                      required
                      value={newEmail}
                      onChange={(e) => setNewEmail(e.target.value)}
                      placeholder={t('E-mailadres (Gmail of anders)', 'Email address (Gmail or other)')}
                      className="min-w-0 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] px-3 py-2 text-base text-ellipsis text-[#1C1A17] focus:border-[#1C1A17] focus:bg-white focus:outline-none sm:text-[12px]"
                    />
                    <input
                      type="text"
                      value={newName}
                      onChange={(e) => setNewName(e.target.value)}
                      placeholder={t('Volledige naam', 'Full name')}
                      className="min-w-0 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] px-3 py-2 text-base text-ellipsis text-[#1C1A17] focus:border-[#1C1A17] focus:bg-white focus:outline-none sm:text-[12px]"
                    />
                    <input
                      type="text"
                      value={newGreeting}
                      onChange={(e) => setNewGreeting(e.target.value)}
                      placeholder={t('Aanhef (bijv. Hoi Oom Jan)', 'Greeting (e.g. Hi Uncle Jan)')}
                      className="min-w-0 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] px-3 py-2 text-base text-ellipsis text-[#1C1A17] focus:border-[#1C1A17] focus:bg-white focus:outline-none sm:text-[12px]"
                    />
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={newRelation}
                        onChange={(e) => setNewRelation(e.target.value)}
                        placeholder={t('Relatie (Vader, Nicht…)', 'Relation (Father, Niece…)')}
                        className="min-w-0 flex-1 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] px-3 py-2 text-base text-ellipsis text-[#1C1A17] focus:border-[#1C1A17] focus:bg-white focus:outline-none sm:text-[12px]"
                      />
                      <select
                        value={newRole}
                        onChange={(e) => setNewRole(e.target.value as 'member' | 'admin')}
                        className="shrink-0 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] px-2.5 py-2 text-base text-[#1C1A17] focus:border-[#1C1A17] focus:outline-none sm:text-[12px]"
                      >
                        <option value="member">{t('Familielid', 'Family member')}</option>
                        <option value="admin">{t('Beheerder', 'Admin')}</option>
                      </select>
                    </div>
                  </div>

                  <div className="mt-3 flex flex-col gap-3 border-t border-[#F0ECE3] pt-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
                    <div className="flex min-w-0 flex-wrap items-center gap-1.5 sm:gap-2">
                      <span className="w-full text-[11px] font-medium text-[#6B665D] sm:w-auto">
                        {t('Zichtbare stambomen:', 'Visible family trees:')}
                      </span>
                      {scopes.map((sc) => {
                        const checked = newRole === 'admin' || newTrees.includes(sc.id);
                        return (
                          <label
                            key={sc.id}
                            className={`max-sm:min-h-10 relative inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1.5 text-[11px] font-medium whitespace-nowrap transition sm:px-2.5 sm:py-1 ${
                              checked
                                ? 'border-[#1C1A17] bg-[#1C1A17] text-[#FAF9F5]'
                                : 'border-[#DDD8CE] bg-[#FAF9F5] text-[#5C5850] hover:border-[#ABA599]'
                            }`}
                          >
                            <input
                              type="checkbox"
                              className="sr-only"
                              disabled={newRole === 'admin'}
                              checked={checked}
                              onChange={() =>
                                setNewTrees((prev) =>
                                  prev.includes(sc.id)
                                    ? prev.filter((x) => x !== sc.id)
                                    : [...prev, sc.id],
                                )
                              }
                            />
                            {checked && <Check className="h-3 w-3 shrink-0" />}
                            <span className="truncate">{sc.shortLabel}</span>
                          </label>
                        );
                      })}
                    </div>
                    <button
                      type="submit"
                      disabled={addingMember}
                      className="max-sm:min-h-10 inline-flex w-full items-center justify-center gap-1.5 rounded-full bg-[#1C1A17] px-4 py-2 text-[12px] font-medium whitespace-nowrap text-[#FAF9F5] transition hover:bg-[#332F2A] disabled:opacity-50 sm:w-auto"
                    >
                      {addingMember ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <UserPlus className="h-3.5 w-3.5" />
                      )}
                      {t('Toevoegen', 'Add')}
                    </button>
                  </div>
                </form>

                <div className="space-y-2.5">
                  {members.map((m) => {
                    const isProtected = protectedAdmins.has(m.email.toLowerCase());
                    const isSelf = m.email.toLowerCase() === currentUserEmail.toLowerCase();
                    const busy = savingEmail === m.email;
                    return (
                      <div
                        key={m.email}
                        className="rounded-2xl border border-[#E8E4DA] bg-white px-4 py-3.5 transition hover:border-[#D7D2C6]"
                      >
                        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                          <div className="flex min-w-0 items-center gap-3 sm:flex-1">
                            {m.avatarUrl ? (
                              <img
                                src={m.avatarUrl}
                                alt={m.name}
                                referrerPolicy="no-referrer"
                                loading="lazy"
                                decoding="async"
                                className="h-9 w-9 shrink-0 rounded-full border border-[#E6E1D6] object-cover"
                              />
                            ) : (
                              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#E6E1D6] bg-[#F4F1EA] text-[12px] font-semibold text-[#5C5850]">
                                {initials(m.name, m.email)}
                              </div>
                            )}
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                <span className="max-w-full truncate text-[14px] font-semibold text-[#1C1A17]">
                                  {m.name}
                                </span>
                                <span
                                  className={`max-w-full truncate rounded-full px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap ${
                                    m.role === 'admin'
                                      ? 'bg-[#1C1A17] text-[#FAF9F5]'
                                      : 'bg-[#F2F0E9] text-[#5C5850]'
                                  }`}
                                >
                                  {m.role === 'admin'
                                    ? t('Beheerder', 'Admin')
                                    : m.relation || t('Familielid', 'Family member')}
                                </span>
                                {m.greeting && (
                                  <span className="max-w-full truncate text-[11px] text-[#8C867B]">
                                    “{m.greeting}”
                                  </span>
                                )}
                              </div>
                              <div className="mt-0.5 flex flex-col text-[11px] text-[#6B665D] sm:flex-row sm:items-center sm:gap-2">
                                <span className="truncate">{m.email}</span>
                                <span className="hidden sm:inline">·</span>
                                <span className="shrink-0">{formatDateTime(m.lastLoginAt, lang)}</span>
                              </div>
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-1.5">
                            {!isProtected && (
                              <select
                                disabled={busy}
                                value={m.role}
                                onChange={(e) =>
                                  updateMember(m, {
                                    role: e.target.value as 'admin' | 'member',
                                    allowedTrees:
                                      e.target.value === 'admin'
                                        ? scopes.map((s) => s.id)
                                        : m.allowedTrees,
                                  })
                                }
                                className="h-10 min-w-0 flex-1 rounded-full border border-[#E2DDD2] bg-[#FAF9F5] px-2.5 text-[12px] text-[#4C4840] sm:h-7 sm:flex-none sm:text-[11px]"
                              >
                                <option value="member">{t('Familielid', 'Family member')}</option>
                                <option value="admin">{t('Beheerder', 'Admin')}</option>
                              </select>
                            )}
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleSendEmailInvite(m)}
                              title={t('Stuur persoonlijke uitnodigingsmail', 'Send personal invitation email')}
                              className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-full border border-[#E2DDD2] bg-white px-2.5 text-[12px] font-medium whitespace-nowrap text-[#4C4840] transition hover:bg-[#FAF9F5] hover:text-[#1C1A17] disabled:opacity-50 sm:h-7 sm:flex-none sm:gap-1 sm:text-[11px]"
                            >
                              <Mail className="h-3 w-3" />
                              {t('Mail uitnodiging', 'Email invite')}
                            </button>
                            {!isProtected && !isSelf && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => handleDeleteMember(m)}
                                title={t('Toegang intrekken', 'Revoke access')}
                                aria-label={t(`Toegang van ${m.name} intrekken`, `Revoke access for ${m.name}`)}
                                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[#8C867B] transition hover:bg-[#FDF3F1] hover:text-[#8A3A2B] disabled:opacity-50 sm:h-7 sm:w-7"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </div>

                        <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-[#F4F1EA] pt-2.5 sm:gap-2">
                          <span className="w-full text-[11px] font-medium text-[#8C867B] sm:w-auto">
                            {t('Mag zien:', 'Can view:')}
                          </span>
                          {scopes.map((sc) => {
                            const enabled = m.allowedTrees.includes(sc.id);
                            return (
                              <button
                                key={sc.id}
                                type="button"
                                disabled={busy || isProtected}
                                onClick={() => toggleTreeForMember(m, sc.id)}
                                title={sc.description}
                                aria-pressed={enabled}
                                className={`max-sm:min-h-10 inline-flex max-w-full items-center gap-1.5 rounded-full border px-2.5 py-1.5 text-[11px] font-medium whitespace-nowrap transition sm:gap-1 sm:py-1 ${
                                  enabled
                                    ? 'border-[#2E6254]/30 bg-[#EFF7F4] text-[#245748]'
                                    : 'border-[#E6E2D8] bg-[#FAF9F5] text-[#9A9488] hover:border-[#CFC8BA] hover:text-[#4C4840]'
                                } ${isProtected ? 'cursor-default opacity-85' : 'cursor-pointer'}`}
                              >
                                <span
                                  className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full ${
                                    enabled ? 'bg-[#2E6254] text-white' : 'border border-[#CFC8BA]'
                                  }`}
                                >
                                  {enabled && <Check className="h-2.5 w-2.5" />}
                                </span>
                                <span className="truncate sm:hidden">{sc.shortLabel}</span>
                                <span className="hidden truncate sm:inline">{sc.label}</span>
                              </button>
                            );
                          })}
                          {busy && <Loader2 className="ml-1 h-3.5 w-3.5 animate-spin text-[#7B756A]" />}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )
          )}

          {/* ============================================================ */}
          {/* TAB 2: WHATSAPP UITNODIGINGEN (INVITE LINKS)                 */}
          {/* ============================================================ */}
          {tab === 'invites' && (
            <div className="space-y-6">
              {createdBanner && (
                <div className="rounded-2xl border border-[#BBD8CD] bg-[#EFF7F4] p-4 shadow-2xs">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 text-[12px] font-semibold text-[#1E5242]">
                      <Sparkles className="h-4 w-4 shrink-0" />
                      <span>
                        {t('Persoonlijke uitnodigingslink klaar voor', 'Personal invite link ready for')}{' '}
                        {createdBanner.inviteeName}!
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setCreatedBanner(null)}
                      className="shrink-0 rounded-full p-1 text-[#4E7A6C] hover:bg-white/60 max-sm:flex max-sm:h-10 max-sm:w-10 max-sm:items-center max-sm:justify-center max-sm:-mt-2 max-sm:-mr-2"
                      aria-label={t('Sluiten', 'Close')}
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <p className="mt-1 text-[11px] text-[#356355]">
                    {t(
                      `Stuur deze eenmalige link via WhatsApp. ${createdBanner.inviteeName} kiest zelf e-mailcode of Google — daarna staat de juiste stamboom direct open.`,
                      `Send this one-time link via WhatsApp. ${createdBanner.inviteeName} chooses email code or Google — after that the right family tree opens straight away.`,
                    )}
                  </p>
                  <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
                    <code className="min-w-0 flex-1 truncate rounded-xl border border-[#CBE0D8] bg-white px-3 py-2 font-mono text-[11px] text-[#1C1A17]">
                      {createdBanner.url}
                    </code>
                    <div className="flex shrink-0 items-center gap-2">
                      <button
                        type="button"
                        onClick={() => copyInviteUrl(createdBanner.url)}
                        className="max-sm:min-h-10 inline-flex flex-1 items-center justify-center gap-1.5 rounded-full border border-[#245748]/25 bg-white px-3.5 py-2 text-[12px] font-semibold text-[#1F514C] transition hover:bg-[#FAF9F5] sm:flex-none"
                      >
                        {copiedUrl ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                        {copiedUrl ? t('Gekopieerd', 'Copied') : t('Kopieer link', 'Copy link')}
                      </button>
                      <a
                        href={createdBanner.whatsappUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="max-sm:min-h-10 inline-flex flex-1 items-center justify-center gap-1.5 rounded-full bg-[#1E6B47] px-4 py-2 text-[12px] font-semibold text-white transition hover:bg-[#165336] sm:flex-none"
                      >
                        <MessageCircle className="h-3.5 w-3.5" />
                        Open in WhatsApp
                      </a>
                    </div>
                  </div>
                </div>
              )}

              <form
                onSubmit={handleCreateInvite}
                className="rounded-2xl border border-[#E6E2D8] bg-white p-4 shadow-2xs"
              >
                <div className="mb-3 flex items-center gap-2 text-[12px] font-semibold text-[#1C1A17]">
                  <Link2 className="h-4 w-4 text-[#265D5A]" />
                  {t('Nieuwe persoonlijke WhatsApp-uitnodigingslink maken (geen e-mailadres nodig!)', 'Create a new personal WhatsApp invite link (no email address needed!)')}
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-[#6B665D]">
                      {t('Naam *', 'Name *')}
                    </label>
                    <input
                      type="text"
                      required
                      value={inviteName}
                      onChange={(e) => setInviteName(e.target.value)}
                      placeholder={t('Bijv. Tante Anne / Oom Jan', 'E.g. Aunt Anne / Uncle Jan')}
                      className="w-full rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] px-3 py-2 text-base text-[#1C1A17] focus:border-[#265D5A] focus:bg-white focus:outline-none sm:text-[12px]"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-[#6B665D]">
                      {t('Relatie (optioneel)', 'Relation (optional)')}
                    </label>
                    <input
                      type="text"
                      value={inviteRelation}
                      onChange={(e) => setInviteRelation(e.target.value)}
                      placeholder={t('Bijv. Tante, Moeder, Neef', 'E.g. Aunt, Mother, Cousin')}
                      className="w-full rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] px-3 py-2 text-base text-[#1C1A17] focus:border-[#265D5A] focus:bg-white focus:outline-none sm:text-[12px]"
                    />
                  </div>
                  <div className="sm:col-span-2 lg:col-span-1">
                    <label className="mb-1 block text-[11px] font-medium text-[#6B665D]">
                      {t('Persoonlijke begroeting (optioneel)', 'Personal greeting (optional)')}
                    </label>
                    <input
                      type="text"
                      value={inviteGreeting}
                      onChange={(e) => setInviteGreeting(e.target.value)}
                      placeholder={t('Hoi, leuk dat je onze stamboom bekijkt!', 'Hi, great that you are exploring our family tree!')}
                      className="w-full rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] px-3 py-2 text-base text-[#1C1A17] focus:border-[#265D5A] focus:bg-white focus:outline-none sm:text-[12px]"
                    />
                  </div>
                </div>

                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div className="relative sm:col-span-2">
                    <label className="mb-1 block text-[11px] font-medium text-[#6B665D]">
                      {t('Standaard startpersoon in de stamboom (optioneel)', 'Default starting person in the family tree (optional)')}
                    </label>
                    {inviteRootId ? (
                      <div className="flex items-center justify-between gap-2 rounded-xl border border-[#CFE0DC] bg-[#F2F8F6] px-3 py-2 text-[12px] text-[#1F514C]">
                        <span className="truncate font-medium">
                          {peopleById.get(inviteRootId)?.displayName || inviteRootId}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setInviteRootId('');
                            setInviteRootQuery('');
                          }}
                          className="shrink-0 rounded-full p-0.5 hover:bg-white max-sm:flex max-sm:h-10 max-sm:w-10 max-sm:items-center max-sm:justify-center max-sm:-my-2 max-sm:-mr-2"
                          aria-label={t('Startpersoon wissen', 'Clear starting person')}
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ) : (
                      <>
                        <div className="relative">
                          <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[#9A9488]" />
                          <input
                            type="text"
                            value={inviteRootQuery}
                            onFocus={() => setInviteRootOpen(true)}
                            onBlur={() => setTimeout(() => setInviteRootOpen(false), 160)}
                            onChange={(e) => {
                              setInviteRootQuery(e.target.value);
                              setInviteRootOpen(true);
                            }}
                            placeholder={t('Zoek standaard startpersoon in de stamboom…', 'Search default starting person in the family tree…')}
                            className="w-full rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] py-2 pr-3 pl-8.5 text-base text-[#1C1A17] focus:border-[#265D5A] focus:bg-white focus:outline-none sm:text-[12px]"
                          />
                        </div>
                        {inviteRootOpen && filteredRootPeople.length > 0 && (
                          <div className="pill-shadow absolute right-0 left-0 z-20 mt-1 max-h-48 overflow-y-auto rounded-xl border border-[#E5E0D6] bg-white py-1">
                            {filteredRootPeople.map((p) => (
                              <button
                                key={p.id}
                                type="button"
                                onMouseDown={(e) => e.preventDefault()}
                                onClick={() => {
                                  setInviteRootId(p.id);
                                  setInviteRootQuery('');
                                  setInviteRootOpen(false);
                                }}
                                className="max-sm:min-h-10 flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-[12px] hover:bg-[#FAF9F5]"
                              >
                                <span className="truncate font-medium text-[#1C1A17]">{p.displayName}</span>
                                {p.birthYear && (
                                  <span className="shrink-0 text-[11px] text-[#8C867B]">{p.birthYear}</span>
                                )}
                              </button>
                            ))}
                          </div>
                        )}
                      </>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-[#6B665D]">{t('Rol', 'Role')}</label>
                      <select
                        value={inviteRole}
                        onChange={(e) => setInviteRole(e.target.value as 'member' | 'admin')}
                        className="w-full rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] px-2.5 py-2 text-base text-[#1C1A17] focus:border-[#265D5A] focus:outline-none sm:text-[12px]"
                      >
                        <option value="member">{t('Lid', 'Member')}</option>
                        <option value="admin">{t('Beheerder', 'Admin')}</option>
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-[#6B665D]">
                        {t('Geldigheid', 'Valid for')}
                      </label>
                      <select
                        value={inviteDays}
                        onChange={(e) => setInviteDays(Number(e.target.value))}
                        className="w-full rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] px-2.5 py-2 text-base text-[#1C1A17] focus:border-[#265D5A] focus:outline-none sm:text-[12px]"
                      >
                        <option value={7}>{t('7 dagen', '7 days')}</option>
                        <option value={14}>{t('14 dagen', '14 days')}</option>
                        <option value={30}>{t('30 dagen', '30 days')}</option>
                        <option value={60}>{t('60 dagen', '60 days')}</option>
                      </select>
                    </div>
                  </div>
                </div>

                <div className="mt-3 flex flex-col gap-3 border-t border-[#F0ECE3] pt-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
                  <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                    <span className="w-full text-[11px] font-medium text-[#6B665D] sm:w-auto">
                      {t('Toegestane takken:', 'Permitted branches:')}
                    </span>
                    {scopes.map((sc) => {
                      const checked = inviteRole === 'admin' || inviteTrees.includes(sc.id);
                      return (
                        <label
                          key={sc.id}
                          className={`max-sm:min-h-10 inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1.5 text-[11px] font-medium whitespace-nowrap transition sm:px-2.5 sm:py-1 ${
                            checked
                              ? 'border-[#265D5A] bg-[#265D5A] text-white'
                              : 'border-[#DDD8CE] bg-[#FAF9F5] text-[#5C5850] hover:border-[#ABA599]'
                          }`}
                        >
                          <input
                            type="checkbox"
                            className="sr-only"
                            disabled={inviteRole === 'admin'}
                            checked={checked}
                            onChange={() =>
                              setInviteTrees((prev) =>
                                prev.includes(sc.id)
                                  ? prev.filter((x) => x !== sc.id)
                                  : [...prev, sc.id],
                              )
                            }
                          />
                          {checked && <Check className="h-3 w-3 shrink-0" />}
                          <span>{sc.shortLabel}</span>
                        </label>
                      );
                    })}
                  </div>
                  <button
                    type="submit"
                    disabled={creatingInvite}
                    className="max-sm:min-h-10 inline-flex w-full items-center justify-center gap-1.5 rounded-full bg-[#265D5A] px-5 py-2 text-[12px] font-semibold text-white transition hover:bg-[#1E4C49] disabled:opacity-50 sm:w-auto"
                  >
                    {creatingInvite ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Link2 className="h-3.5 w-3.5" />
                    )}
                    {t('Genereer persoonlijke link', 'Generate personal link')}
                  </button>
                </div>
              </form>

              <div>
                <div className="mb-2.5 flex items-center justify-between">
                  <h3 className="text-[12px] font-semibold tracking-wider text-[#7B756A] uppercase">
                    {t('Aangemaakte uitnodigingslinks', 'Created invite links')} ({invites.length})
                  </h3>
                  <button
                    type="button"
                    onClick={loadInvites}
                    className="max-sm:min-h-10 inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] text-[#6B665D] hover:bg-white hover:text-[#1C1A17]"
                  >
                    <RefreshCw className={`h-3 w-3 ${loadingInvites ? 'animate-spin' : ''}`} />
                    {t('Vernieuwen', 'Refresh')}
                  </button>
                </div>

                {loadingInvites && invites.length === 0 ? (
                  <div className="flex items-center justify-center py-12 text-[12px] text-[#7B756A]">
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    {t('Uitnodigingen laden…', 'Loading invites…')}
                  </div>
                ) : invites.length === 0 ? (
                  <div className="rounded-2xl border border-[#ECE8DF] bg-white py-12 text-center text-[12px] text-[#7B756A]">
                    {t('Nog geen WhatsApp-uitnodigingslinks aangemaakt.', 'No WhatsApp invite links created yet.')}
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {invites.map((inv) => {
                      const statusBadge =
                        inv.status === 'active'
                          ? { cls: 'bg-[#EFF7F4] text-[#245748]', label: t('Actief', 'Active') }
                          : inv.status === 'claimed'
                            ? { cls: 'bg-[#E9F2F7] text-[#235472]', label: t('Geclaimd', 'Claimed') }
                            : inv.status === 'revoked'
                              ? { cls: 'bg-[#F3EFEA] text-[#7A6F63]', label: t('Ingetrokken', 'Revoked') }
                              : { cls: 'bg-[#FDF4E7] text-[#8E5B1A]', label: t('Verlopen', 'Expired') };

                      const rootName = inv.defaultRootId
                        ? peopleById.get(inv.defaultRootId)?.displayName || inv.defaultRootId
                        : null;

                      return (
                        <div
                          key={inv.id}
                          className="rounded-2xl border border-[#E8E4DA] bg-white px-4 py-3.5 text-[12px]"
                        >
                          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-semibold text-[#1C1A17]">{inv.inviteeName}</span>
                                <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${statusBadge.cls}`}>
                                  {statusBadge.label}
                                </span>
                                {inv.relation && (
                                  <span className="rounded-full bg-[#F4F1EA] px-2 py-0.5 text-[11px] text-[#5C5850]">
                                    {inv.relation}
                                  </span>
                                )}
                                {inv.role === 'admin' && (
                                  <span className="rounded-full bg-[#1C1A17] px-2 py-0.5 text-[11px] font-medium text-[#FAF9F5]">
                                    {t('Beheerder', 'Admin')}
                                  </span>
                                )}
                              </div>

                              <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-[#6B665D]">
                                <span>{t('Aangemaakt', 'Created')} {formatDateTime(inv.createdAt, lang)}</span>
                                <span>·</span>
                                <span>{t('Verloopt', 'Expires')} {formatShortDate(inv.expiresAt, lang)}</span>
                                {rootName && (
                                  <>
                                    <span>·</span>
                                    <span>{t('Start:', 'Starts at:')} {rootName}</span>
                                  </>
                                )}
                              </div>

                              {inv.claimedEmail && (
                                <div className="mt-1 text-[11px] font-medium text-[#235472]">
                                  {t('Geclaimd door', 'Claimed by')} {inv.claimedEmail}
                                  {inv.claimedAt ? ` (${formatDateTime(inv.claimedAt, lang)})` : ''}
                                </div>
                              )}

                              <div className="mt-2 flex flex-wrap gap-1">
                                {inv.allowedTrees.map((sc) => (
                                  <span
                                    key={sc}
                                    className="rounded-full bg-[#FAF9F5] px-2 py-0.5 text-[11px] font-medium text-[#5C5850] ring-1 ring-[#E8E4DA]"
                                  >
                                    {scopeLabelById.get(sc) || sc}
                                  </span>
                                ))}
                              </div>
                            </div>

                            {inv.status === 'active' && (
                              <button
                                type="button"
                                disabled={revokingId === inv.id}
                                onClick={() => handleRevokeInvite(inv)}
                                className="max-sm:min-h-10 inline-flex shrink-0 items-center justify-center gap-1 rounded-full border border-[#EBD2CC] bg-[#FDF6F4] px-3 py-1.5 text-[11px] font-medium text-[#8A3A2B] transition hover:bg-[#FAE6E1] disabled:opacity-50"
                              >
                                {revokingId === inv.id ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                  <Ban className="h-3 w-3" />
                                )}
                                {t('Intrekken', 'Revoke')}
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ============================================================ */}
          {/* TAB 3: SUGGESTIES & BIJDRAGEN (CONTRIBUTIONS INBOX)          */}
          {/* ============================================================ */}
          {tab === 'contributions' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      ['pending', t('In afwachting', 'Pending')],
                      ['approved', t('Goedgekeurd', 'Approved')],
                      ['applied', t('Verwerkt', 'Processed')],
                      ['rejected', t('Afgewezen', 'Rejected')],
                      ['all', t('Alles', 'All')],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setContribFilter(key)}
                      className={`max-sm:min-h-10 rounded-full px-3 py-1.5 text-[12px] font-medium transition ${
                        contribFilter === key
                          ? 'bg-[#265D5A] text-white'
                          : 'border border-[#E5E0D6] bg-white text-[#5C5850] hover:bg-[#F2F0E9]'
                      }`}
                    >
                      {label}
                      {key === 'pending' && pendingCount > 0 ? ` (${pendingCount})` : ''}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => loadContributions(contribFilter)}
                  className="max-sm:min-h-10 inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] text-[#6B665D] hover:bg-white hover:text-[#1C1A17]"
                >
                  <RefreshCw className={`h-3 w-3 ${loadingContribs ? 'animate-spin' : ''}`} />
                  {t('Vernieuwen', 'Refresh')}
                </button>
              </div>

              {loadingContribs && contributions.length === 0 ? (
                <div className="flex items-center justify-center py-14 text-[12px] text-[#7B756A]">
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  {t('Suggesties laden…', 'Loading suggestions…')}
                </div>
              ) : contributions.length === 0 ? (
                <div className="rounded-2xl border border-[#ECE8DF] bg-white py-14 text-center text-[12px] text-[#7B756A]">
                  {t('Geen bijdragen in deze categorie.', 'No contributions in this category.')}
                </div>
              ) : (
                <div className="space-y-3.5">
                  {contributions.map((item) => {
                    const cat = CATEGORY_META[item.category] || {
                      nl: item.category,
                      en: item.category,
                      cls: 'bg-[#F2F0E9] text-[#5C5850]',
                    };
                    const proposedKeys = Object.keys(item.proposedChanges || {});
                    const busy = reviewingId === item.id;
                    const statusBadge =
                      item.status === 'approved'
                        ? { cls: 'bg-[#EFF7F4] text-[#245748]', label: t('Goedgekeurd', 'Approved') }
                        : item.status === 'applied'
                          ? { cls: 'bg-[#E9F2F7] text-[#235472]', label: t('Verwerkt', 'Processed') }
                          : item.status === 'rejected'
                            ? { cls: 'bg-[#FDF3F1] text-[#8A3A2B]', label: t('Afgewezen', 'Rejected') }
                            : { cls: 'bg-[#FDF4E7] text-[#8E5B1A]', label: t('In afwachting', 'Pending') };

                    return (
                      <div
                        key={item.id}
                        className="rounded-2xl border border-[#E6E2D8] bg-white p-4 text-[12px] shadow-2xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#F2EFE8] pb-2.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${cat.cls}`}>
                              {t(cat.nl, cat.en)}
                            </span>
                            <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${statusBadge.cls}`}>
                              {statusBadge.label}
                            </span>
                            <span className="rounded-full bg-[#F4F2EC] px-2 py-0.5 text-[11px] text-[#5C5850]">
                              {item.via === 'archivist' ? `Via ${archivistName}` : t('Formulier', 'Form')}
                            </span>
                            {item.treeScope && (
                              <span className="rounded-full bg-[#FAF9F5] px-2 py-0.5 text-[11px] text-[#6B665D] ring-1 ring-[#E6E2D8]">
                                {scopeLabelById.get(item.treeScope as TreeScopeId) || item.treeScope}
                              </span>
                            )}
                          </div>
                          <span className="text-[11px] text-[#8C867B]">
                            {formatDateTime(item.createdAt, lang)}
                          </span>
                        </div>

                        <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#6B665D]">
                          <span>
                            {t('Ingezonden door', 'Submitted by')}{' '}
                            <strong className="text-[#1C1A17]">
                              {item.submittedByName || item.submittedByEmail}
                            </strong>{' '}
                            ({item.submittedByEmail})
                          </span>
                          {item.personName && (
                            <span className="rounded-full bg-[#EFF6F4] px-2 py-0.5 font-medium text-[#245748]">
                              {t('Persoon:', 'Person:')} {item.personName}
                            </span>
                          )}
                        </div>

                        <h3 className="mt-2 font-serif-editorial text-lg leading-snug text-[#1C1A17]">
                          {item.title}
                        </h3>
                        <p className="mt-1 whitespace-pre-line text-[12px] leading-relaxed text-[#3D3A34]">
                          {item.summary}
                        </p>

                        {item.sourceContext && (
                          <div className="mt-2 text-[11px] text-[#6B665D]">
                            <span className="font-semibold text-[#5C5850]">{t('Bron / context:', 'Source / context:')}</span>{' '}
                            {item.sourceContext}
                          </div>
                        )}

                        {proposedKeys.length > 0 && (
                          <div className="mt-3 rounded-xl border border-[#ECE8DF] bg-[#FAF9F5] p-3">
                            <div className="mb-1.5 text-[11px] font-semibold tracking-wider text-[#7B756A] uppercase">
                              {t('Voorgestelde wijzigingen', 'Proposed changes')}
                            </div>
                            <dl className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                              {proposedKeys.map((k) => {
                                const val = item.proposedChanges[k];
                                const text =
                                  typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean'
                                    ? String(val)
                                    : JSON.stringify(val);
                                return (
                                  <div key={k} className="rounded-lg bg-white px-2.5 py-1.5 ring-1 ring-[#EFECE4]">
                                    <dt className="text-[11px] font-semibold text-[#8C867B] uppercase">{k}</dt>
                                    <dd className="mt-0.5 break-words text-[12px] text-[#1C1A17]">{text}</dd>
                                  </div>
                                );
                              })}
                            </dl>
                          </div>
                        )}

                        {item.attachmentId && item.attachmentUrl && (
                          <div className="mt-3 flex flex-wrap items-center gap-3 rounded-xl border border-[#E5E0D6] bg-[#FAF9F5] p-2.5">
                            {isImageAttachment(item) ? (
                              <a
                                href={item.attachmentUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="group block overflow-hidden rounded-lg border border-[#DDD8CE] bg-white"
                              >
                                <img
                                  src={item.attachmentUrl}
                                  alt={item.attachmentFilename || t('Bijlage', 'Attachment')}
                                  loading="lazy"
                                  decoding="async"
                                  className="h-20 w-24 object-cover transition group-hover:scale-105"
                                />
                              </a>
                            ) : (
                              <div className="flex h-12 w-12 items-center justify-center rounded-lg bg-white text-[#5C5850] ring-1 ring-[#E5E0D6]">
                                <FileText className="h-5 w-5" />
                              </div>
                            )}
                            <div className="min-w-0 flex-1">
                              <div className="truncate font-medium text-[#1C1A17]">
                                {item.attachmentFilename || t('Bijgevoegd bestand', 'Attached file')}
                              </div>
                              <div className="mt-0.5 text-[11px] text-[#7B756A]">
                                {[item.attachmentMimeType, formatBytes(item.attachmentByteSize)]
                                  .filter(Boolean)
                                  .join(' · ')}
                              </div>
                              <a
                                href={item.attachmentUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="max-sm:min-h-10 mt-1 inline-flex items-center gap-1 text-[11px] font-semibold text-[#265D5A] hover:underline"
                              >
                                {t('Open / download bijlage', 'Open / download attachment')}
                                <ExternalLink className="h-3 w-3" />
                              </a>
                            </div>
                          </div>
                        )}

                        <div className="mt-3.5 flex flex-col gap-2.5 border-t border-[#F2EFE8] pt-3 sm:flex-row sm:items-center">
                          <input
                            type="text"
                            value={adminNotes[item.id] ?? item.adminNote ?? ''}
                            onChange={(e) =>
                              setAdminNotes((prev) => ({ ...prev, [item.id]: e.target.value }))
                            }
                            placeholder={t('Optionele beheerdersnotitie…', 'Optional admin note…')}
                            className="max-sm:min-h-10 min-w-0 flex-1 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] px-3 py-1.5 text-[12px] text-[#1C1A17] placeholder:text-[#9A9488] focus:border-[#265D5A] focus:bg-white focus:outline-none"
                          />
                          <div className="flex flex-wrap items-center gap-1.5">
                            {item.status === 'pending' && item.personId && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() =>
                                  handleReviewContribution(item, 'applied', { applyNow: true })
                                }
                                title={t('Keur goed, werk deze persoon direct bij in D1 en ververs het archief', 'Approve, update this person in D1 right away, and refresh the archive')}
                                className="max-sm:min-h-10 inline-flex items-center gap-1 rounded-full bg-[#1B433B] px-3.5 py-1.5 text-[11px] font-semibold text-white shadow-2xs transition hover:bg-[#13322C] disabled:opacity-50"
                              >
                                {busy ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <Sparkles className="h-3.5 w-3.5" />
                                )}
                                {t('Goedkeuren & direct toepassen', 'Approve & apply now')}
                              </button>
                            )}
                            {item.status === 'approved' && item.personId && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() =>
                                  handleReviewContribution(item, 'applied', { applyNow: true })
                                }
                                title={t('Pas deze goedgekeurde bijdrage nu direct toe op de persoon in D1', 'Apply this approved contribution to the person in D1 right now')}
                                className="max-sm:min-h-10 inline-flex items-center gap-1 rounded-full bg-[#1B433B] px-3.5 py-1.5 text-[11px] font-semibold text-white shadow-2xs transition hover:bg-[#13322C] disabled:opacity-50"
                              >
                                {busy ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <Sparkles className="h-3.5 w-3.5" />
                                )}
                                {t('Direct toepassen', 'Apply now')}
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleReviewContribution(item, 'approved')}
                              className="max-sm:min-h-10 inline-flex items-center gap-1 rounded-full bg-[#245748] px-3 py-1.5 text-[11px] font-semibold text-white transition hover:bg-[#1B4236] disabled:opacity-50"
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              {t('Goedkeuren', 'Approve')}
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleReviewContribution(item, 'applied')}
                              className="max-sm:min-h-10 inline-flex items-center gap-1 rounded-full bg-[#245066] px-3 py-1.5 text-[11px] font-semibold text-white transition hover:bg-[#1B3C4D] disabled:opacity-50"
                            >
                              <Check className="h-3.5 w-3.5" />
                              {t('Verwerkt', 'Mark processed')}
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleReviewContribution(item, 'rejected')}
                              className="max-sm:min-h-10 inline-flex items-center gap-1 rounded-full border border-[#EBCBC4] bg-[#FDF5F3] px-3 py-1.5 text-[11px] font-semibold text-[#8A3A2B] transition hover:bg-[#F9E4DF] disabled:opacity-50"
                            >
                              <XCircle className="h-3.5 w-3.5" />
                              {t('Afwijzen', 'Reject')}
                            </button>
                            <button
                              type="button"
                              onClick={() => copyContributionJson(item)}
                              title={t('Kopieer gestructureerde JSON', 'Copy structured JSON')}
                              className="max-sm:min-h-10 inline-flex items-center gap-1 rounded-full border border-[#DDD8CE] bg-white px-2.5 py-1.5 text-[11px] font-medium text-[#5C5850] transition hover:bg-[#FAF9F5] hover:text-[#1C1A17]"
                            >
                              {copiedJsonId === item.id ? (
                                <Check className="h-3.5 w-3.5 text-[#245748]" />
                              ) : (
                                <Code2 className="h-3.5 w-3.5" />
                              )}
                              {copiedJsonId === item.id ? t('Gekopieerd', 'Copied') : t('Kopieer JSON', 'Copy JSON')}
                            </button>
                          </div>
                        </div>

                        {item.reviewedBy && (
                          <div className="mt-2 text-[11px] text-[#8C867B]">
                            {t('Beoordeeld door', 'Reviewed by')} {item.reviewedBy}
                            {item.reviewedAt ? ` ${t('op', 'on')} ${formatDateTime(item.reviewedAt, lang)}` : ''}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* ============================================================ */}
          {/* TAB 4: ACTIVITEIT & GEBRUIK (ACTIVITY & ANALYTICS)           */}
          {/* ============================================================ */}
          {tab === 'activity' && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={activityDays}
                    onChange={(e) => setActivityDays(Number(e.target.value))}
                    className="max-sm:min-h-10 rounded-full border border-[#DDD8CE] bg-white px-3 py-1.5 text-[12px] font-medium text-[#1C1A17] focus:border-[#265D5A] focus:outline-none"
                  >
                    <option value={7}>{t('Laatste 7 dagen', 'Last 7 days')}</option>
                    <option value={30}>{t('Laatste 30 dagen', 'Last 30 days')}</option>
                    <option value={90}>{t('Laatste 90 dagen', 'Last 90 days')}</option>
                  </select>

                  <select
                    value={activityUser}
                    onChange={(e) => setActivityUser(e.target.value)}
                    className="max-sm:min-h-10 max-w-[220px] rounded-full border border-[#DDD8CE] bg-white px-3 py-1.5 text-[12px] text-[#4C4840] focus:border-[#265D5A] focus:outline-none"
                  >
                    <option value="">{t('Alle familieleden', 'All family members')}</option>
                    {activitySummary.byUser.map((u) => (
                      <option key={u.email} value={u.email}>
                        {u.name || u.email} ({u.count})
                      </option>
                    ))}
                  </select>

                  <select
                    value={activityType}
                    onChange={(e) => setActivityType(e.target.value)}
                    className="max-sm:min-h-10 max-w-[200px] rounded-full border border-[#DDD8CE] bg-white px-3 py-1.5 text-[12px] text-[#4C4840] focus:border-[#265D5A] focus:outline-none"
                  >
                    <option value="">{t('Alle acties', 'All actions')}</option>
                    {activitySummary.byEventType.map((et) => (
                      <option key={et.eventType} value={et.eventType}>
                        {eventTypeLabel(et.eventType)} ({et.count})
                      </option>
                    ))}
                  </select>

                  {(activityUser || activityType) && (
                    <button
                      type="button"
                      onClick={() => {
                        setActivityUser('');
                        setActivityType('');
                      }}
                      className="max-sm:min-h-10 rounded-full px-2.5 py-1 text-[11px] font-medium text-[#265D5A] hover:bg-white"
                    >
                      {t('Filters wissen', 'Clear filters')}
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={loadActivity}
                  className="max-sm:min-h-10 inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] text-[#6B665D] hover:bg-white hover:text-[#1C1A17]"
                >
                  <RefreshCw className={`h-3 w-3 ${loadingActivity ? 'animate-spin' : ''}`} />
                  {t('Vernieuwen', 'Refresh')}
                </button>
              </div>

              {loadingActivity && activityEvents.length === 0 && activitySummary.totalEvents === 0 ? (
                <div className="flex items-center justify-center py-16 text-[12px] text-[#7B756A]">
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  {t('Gebruiksgegevens laden…', 'Loading usage data…')}
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                    <div className="rounded-2xl border border-[#E8E4DA] bg-white p-4">
                      <div className="text-[11px] font-semibold tracking-wider text-[#8C867B] uppercase">
                        {t('Totaal acties', 'Total actions')}
                      </div>
                      <div className="mt-1 font-serif-editorial text-3xl text-[#1C1A17] tabular-nums">
                        {activitySummary.totalEvents}
                      </div>
                      <div className="mt-0.5 text-[11px] text-[#7B756A]">{t(`Afgelopen ${activityDays} dagen`, `Past ${activityDays} days`)}</div>
                    </div>
                    <div className="rounded-2xl border border-[#E8E4DA] bg-white p-4">
                      <div className="text-[11px] font-semibold tracking-wider text-[#8C867B] uppercase">
                        {t('Actieve familieleden', 'Active family members')}
                      </div>
                      <div className="mt-1 font-serif-editorial text-3xl text-[#265D5A] tabular-nums">
                        {activitySummary.uniqueUsers}
                      </div>
                      <div className="mt-0.5 text-[11px] text-[#7B756A]">{t('Unieke bezoekers', 'Unique visitors')}</div>
                    </div>
                    <div className="rounded-2xl border border-[#E8E4DA] bg-white p-4">
                      <div className="text-[11px] font-semibold tracking-wider text-[#8C867B] uppercase">
                        {t(`Vragen aan ${archivistName}`, `Questions to ${archivistName}`)}
                      </div>
                      <div className="mt-1 font-serif-editorial text-3xl text-[#1C1A17] tabular-nums">
                        {archivistQuestionCount}
                      </div>
                      <div className="mt-0.5 text-[11px] text-[#7B756A]">{t('Chat & spraak', 'Chat & voice')}</div>
                    </div>
                    <div className="rounded-2xl border border-[#E8E4DA] bg-white p-4">
                      <div className="text-[11px] font-semibold tracking-wider text-[#8C867B] uppercase">
                        {t('Meest bekeken', 'Most viewed')}
                      </div>
                      <div className="mt-1 truncate font-serif-editorial text-lg leading-snug text-[#1C1A17]">
                        {activitySummary.topPeople[0]?.label ||
                          activitySummary.topStories[0]?.label ||
                          '—'}
                      </div>
                      <div className="mt-0.5 text-[11px] text-[#7B756A]">
                        {activitySummary.topPeople[0]
                          ? `${activitySummary.topPeople[0].count}× ${t('geopend', 'opened')}`
                          : activitySummary.topStories[0]
                            ? `${activitySummary.topStories[0].count}× ${t('gelezen', 'read')}`
                            : t('Nog geen data', 'No data yet')}
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                    <div className="rounded-2xl border border-[#E8E4DA] bg-white p-4">
                      <div className="mb-3 flex items-center gap-1.5 text-[12px] font-semibold text-[#1C1A17]">
                        <Eye className="h-3.5 w-3.5 text-[#265D5A]" />
                        {t('Meest bekeken personen & verhalen', 'Most viewed people & stories')}
                      </div>
                      {activitySummary.topPeople.length === 0 && activitySummary.topStories.length === 0 ? (
                        <p className="py-4 text-[12px] text-[#8C867B]">{t('Nog geen weergaven geregistreerd.', 'No views recorded yet.')}</p>
                      ) : (
                        <div className="space-y-3 text-[12px]">
                          {activitySummary.topPeople.length > 0 && (
                            <div>
                              <div className="mb-1 text-[11px] font-semibold tracking-wider text-[#8C867B] uppercase">
                                {t('Personen', 'People')}
                              </div>
                              <ul className="space-y-1">
                                {activitySummary.topPeople.slice(0, 5).map((p) => (
                                  <li
                                    key={p.id || p.label}
                                    className="flex items-center justify-between gap-2 rounded-lg bg-[#FAF9F5] px-2.5 py-1.5"
                                  >
                                    <span className="truncate font-medium text-[#1C1A17]">{p.label}</span>
                                    <span className="shrink-0 font-mono text-[11px] text-[#6B665D]">
                                      {p.count}×
                                    </span>
                                  </li>
                                ))}
                              </ul>
                            </div>
                          )}
                          {activitySummary.topStories.length > 0 && (
                            <div>
                              <div className="mb-1 text-[11px] font-semibold tracking-wider text-[#8C867B] uppercase">
                                {t('Verhalen', 'Stories')}
                              </div>
                              <ul className="space-y-1">
                                {activitySummary.topStories.slice(0, 5).map((st) => (
                                  <li
                                    key={st.id || st.label}
                                    className="flex items-center justify-between gap-2 rounded-lg bg-[#FAF9F5] px-2.5 py-1.5"
                                  >
                                    <span className="truncate font-medium text-[#1C1A17]">{st.label}</span>
                                    <span className="shrink-0 font-mono text-[11px] text-[#6B665D]">
                                      {st.count}×
                                    </span>
                                  </li>
                                ))}
                              </ul>
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="rounded-2xl border border-[#E8E4DA] bg-white p-4">
                      <div className="mb-3 flex items-center gap-1.5 text-[12px] font-semibold text-[#1C1A17]">
                        <MessageSquare className="h-3.5 w-3.5 text-[#265D5A]" />
                        {t(`Recente vragen aan ${archivistName}`, `Recent questions to ${archivistName}`)}
                      </div>
                      {activitySummary.recentQuestions.length === 0 ? (
                        <p className="py-4 text-[12px] text-[#8C867B]">
                          {t(
                            `Nog geen vragen aan ${archivistName} in deze periode.`,
                            `No questions to ${archivistName} in this period yet.`,
                          )}
                        </p>
                      ) : (
                        <div className="space-y-2">
                          {activitySummary.recentQuestions.slice(0, 6).map((q, i) => (
                            <div
                              key={`${q.createdAt}-${i}`}
                              className="rounded-xl border border-[#F0ECE3] bg-[#FAF9F5] px-3 py-2 text-[12px]"
                            >
                              <div className="line-clamp-2 font-medium text-[#1C1A17]">“{q.question}”</div>
                              <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-[#7B756A]">
                                <span className="truncate">{q.userName || q.userEmail}</span>
                                <span className="shrink-0">{formatDateTime(q.createdAt, lang)}</span>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  {activitySummary.byUser.length > 0 && (
                    <div className="overflow-hidden rounded-2xl border border-[#E8E4DA] bg-white">
                      <div className="border-b border-[#F0ECE3] px-4 py-3 text-[12px] font-semibold text-[#1C1A17]">
                        {t('Activiteit per familielid', 'Activity per family member')}
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-[12px]">
                          <thead className="border-b border-[#EFEBE2] bg-[#FAF9F5] text-[11px] text-[#7B756A] uppercase">
                            <tr>
                              <th className="px-4 py-2 font-semibold">{t('Naam', 'Name')}</th>
                              <th className="px-4 py-2 font-semibold">{t('E-mail', 'Email')}</th>
                              <th className="px-4 py-2 text-right font-semibold">{t('Acties', 'Actions')}</th>
                              <th className="px-4 py-2 text-right font-semibold">{archivistName}</th>
                              <th className="px-4 py-2 text-right font-semibold">{t('Laatst actief', 'Last active')}</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#F2EFE8]">
                            {activitySummary.byUser.map((u) => (
                              <tr
                                key={u.email}
                                onClick={() =>
                                  setActivityUser((cur) => (cur === u.email ? '' : u.email))
                                }
                                className={`cursor-pointer transition hover:bg-[#FAF9F5] max-sm:h-10 ${
                                  activityUser === u.email ? 'bg-[#EFF7F4]' : ''
                                }`}
                              >
                                <td className="px-4 py-2.5 font-medium text-[#1C1A17]">
                                  {u.name || u.email}
                                </td>
                                <td className="px-4 py-2.5 text-[#6B665D]">{u.email}</td>
                                <td className="px-4 py-2.5 text-right font-mono font-medium text-[#1C1A17]">
                                  {u.count}
                                </td>
                                <td className="px-4 py-2.5 text-right font-mono text-[#6B665D]">
                                  {u.archivistCount ?? 0}
                                </td>
                                <td className="px-4 py-2.5 text-right text-[#7B756A]">
                                  {u.lastSeen ? formatDateTime(u.lastSeen, lang) : '—'}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  <div>
                    <div className="mb-2 text-[12px] font-semibold tracking-wider text-[#7B756A] uppercase">
                      {t('Recente gebeurtenissen', 'Recent events')} ({activityEvents.length})
                    </div>
                    {activityEvents.length === 0 ? (
                      <div className="rounded-2xl border border-[#ECE8DF] bg-white py-10 text-center text-[12px] text-[#8C867B]">
                        {t('Nog geen activiteit in deze selectie.', 'No activity in this selection yet.')}
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        {activityEvents.map((ev) => (
                          <div
                            key={ev.id}
                            className="flex flex-col gap-1 rounded-xl border border-[#ECE8DF] bg-white px-4 py-2.5 text-[12px] sm:flex-row sm:items-center sm:justify-between sm:gap-3"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-semibold text-[#1C1A17]">
                                  {ev.userName || ev.userEmail}
                                </span>
                                <span className="rounded-full bg-[#F4F1EA] px-2 py-0.5 text-[11px] font-medium text-[#4C4840]">
                                  {eventTypeLabel(ev.eventType)}
                                </span>
                                {ev.targetLabel && (
                                  <span className="truncate font-medium text-[#265D5A]">
                                    {ev.targetLabel}
                                  </span>
                                )}
                              </div>
                            </div>
                            <div className="flex shrink-0 items-center gap-2 text-[11px] whitespace-nowrap text-[#7B756A]">
                              {ev.country && (
                                <span className="rounded bg-[#FAF9F5] px-1.5 py-0.5 font-mono text-[11px]">
                                  {ev.country}
                                </span>
                              )}
                              <span>{formatDateTime(ev.createdAt, lang)}</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

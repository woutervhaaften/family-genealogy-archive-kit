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
import { Person } from '../types/genealogy';
import { useArchiveConfig } from '../utils/archiveConfig';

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

const CATEGORY_META: Record<string, { label: string; cls: string }> = {
  correction: { label: 'Correctie', cls: 'bg-[#FDF4E7] text-[#8E5B1A]' },
  new_fact: { label: 'Nieuw feit', cls: 'bg-[#EEF6F4] text-[#245748]' },
  new_story: { label: 'Nieuw verhaal', cls: 'bg-[#F3EFF8] text-[#5B417A]' },
  new_person: { label: 'Nieuwe persoon', cls: 'bg-[#EAF2F8] text-[#245173]' },
  document: { label: 'Document', cls: 'bg-[#F5EFEA] text-[#7A4B31]' },
  photo: { label: 'Foto', cls: 'bg-[#F5EFEA] text-[#7A4B31]' },
  document_photo: { label: 'Document / Foto', cls: 'bg-[#F5EFEA] text-[#7A4B31]' },
  other: { label: 'Overig', cls: 'bg-[#F2F0E9] text-[#5C5850]' },
};

const EVENT_TYPE_LABELS: Record<string, string> = {
  login: 'Ingelogd',
  logout: 'Uitgelogd',
  tab_view: 'Tab geopend',
  person_view: 'Persoon bekeken',
  story_view: 'Verhaal gelezen',
  artifact_view: 'Archiefstuk bekeken',
  place_view: 'Plaats bekeken',
  film_play: 'Film afgespeeld',
  search: 'Gezocht',
  archivist_chat: 'Vraag aan de archivaris',
  archivist_voice: 'Spraak met de archivaris',
  archivist_tts: 'Voorgelezen',
  invite_created: 'Uitnodiging gemaakt',
  invite_claimed: 'Uitnodiging geclaimd',
  contribution_submitted: 'Bijdrage ingestuurd',
  contribution_submit: 'Bijdrage ingestuurd',
  contribution_reviewed: 'Bijdrage beoordeeld',
};

function initials(name: string, email: string): string {
  const parts = (name || email).trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0]![0]! + parts[parts.length - 1]![0]!).toUpperCase();
  return (parts[0] || '?').slice(0, 2).toUpperCase();
}

function formatDateTime(iso?: string | null): string {
  if (!iso) return 'Nog niet ingelogd';
  try {
    const normalized = iso.includes('T') ? iso : `${iso.replace(' ', 'T')}Z`;
    return new Date(normalized).toLocaleString('nl-NL', {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

function formatShortDate(iso?: string | null): string {
  if (!iso) return '—';
  try {
    const normalized = iso.includes('T') ? iso : `${iso.replace(' ', 'T')}Z`;
    return new Date(normalized).toLocaleDateString('nl-NL', {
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
  const scopes = configTreeScopes.length === 0 && apiScopes.length > 0 ? apiScopes : configScopes;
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
      if (!res.ok) throw new Error('Geen beheerrechten of sessie verlopen.');
      const json = await res.json();
      setMembers(json.members || []);
      if (Array.isArray(json.treeScopes) && json.treeScopes.length > 0) {
        setApiScopes(json.treeScopes);
      }
      setProtectedAdmins(new Set((json.protectedAdmins || []).map((e: string) => e.toLowerCase())));
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Leden laden mislukt.');
    } finally {
      setLoadingMembers(false);
    }
  }, []);

  const loadInvites = useCallback(async () => {
    setLoadingInvites(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/invites', { credentials: 'same-origin' });
      if (!res.ok) throw new Error('Uitnodigingslinks laden mislukt.');
      const json = (await res.json()) as { invites?: Record<string, unknown>[] };
      setInvites((json.invites || []).map(normalizeInvite));
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Uitnodigingen laden mislukt.');
    } finally {
      setLoadingInvites(false);
    }
  }, []);

  const loadContributions = useCallback(
    async (statusFilter = contribFilter) => {
      setLoadingContribs(true);
      setError(null);
      try {
        const res = await fetch(`/api/admin/contributions?status=${encodeURIComponent(statusFilter)}`, {
          credentials: 'same-origin',
        });
        if (!res.ok) throw new Error('Bijdragen laden mislukt.');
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
        setError(e instanceof Error ? e.message : 'Bijdragen laden mislukt.');
      } finally {
        setLoadingContribs(false);
      }
    },
    [contribFilter, onPendingCountChange],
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
      if (!res.ok) throw new Error('Activiteitsoverzicht laden mislukt.');
      const json = (await res.json()) as {
        events?: Record<string, unknown>[];
        summary?: Record<string, unknown>;
      };
      setActivityEvents((json.events || []).map(normalizeActivityEvent));
      setActivitySummary(normalizeActivitySummary(json.summary));
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Activiteit laden mislukt.');
    } finally {
      setLoadingActivity(false);
    }
  }, [activityDays, activityUser, activityType]);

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
      setError('Een familielid moet minstens één stamboom kunnen zien.');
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
      if (!res.ok) throw new Error(json.error || 'Opslaan mislukt.');
      setMembers((prev) => prev.map((m) => (m.email === member.email ? json.member : m)));
      flash(`Rechten bijgewerkt voor ${member.name}`);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Opslaan mislukt.');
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
      setError('Vul een geldig e-mailadres in.');
      return;
    }
    if (newRole === 'member' && newTrees.length === 0) {
      setError('Kies minstens één stamboom voor dit familielid.');
      return;
    }
    setAddingMember(true);
    setError(null);
    try {
      const firstName = (newName.trim() || email.split('@')[0] || 'Familie').split(/\s+/)[0];
      const res = await fetch('/api/admin/members', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email,
          name: newName.trim() || firstName,
          greeting: newGreeting.trim() || `Hoi ${firstName}`,
          relation: newRelation.trim() || 'Familie',
          role: newRole,
          allowedTrees: newRole === 'admin' ? scopes.map((s) => s.id) : newTrees,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Toevoegen mislukt.');
      setNewEmail('');
      setNewName('');
      setNewGreeting('');
      setNewRelation('');
      setNewRole('member');
      setNewTrees(scopes[0] ? [scopes[0].id] : []);
      await loadMembers();
      flash(`${json.member.name} toegevoegd`);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Toevoegen mislukt.');
    } finally {
      setAddingMember(false);
    }
  };

  const handleDeleteMember = async (member: ManagedMember) => {
    if (!window.confirm(`Toegang van ${member.name} (${member.email}) intrekken?`)) return;
    setSavingEmail(member.email);
    setError(null);
    try {
      const res = await fetch(`/api/admin/members/${encodeURIComponent(member.email)}`, {
        method: 'DELETE',
        credentials: 'same-origin',
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Verwijderen mislukt.');
      setMembers((prev) => prev.filter((m) => m.email !== member.email));
      flash(`Toegang van ${member.name} ingetrokken`);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Verwijderen mislukt.');
    } finally {
      setSavingEmail(null);
    }
  };

  const handleSendEmailInvite = async (member: ManagedMember) => {
    if (
      !window.confirm(
        `Persoonlijke uitnodigingsmail sturen naar ${member.name} (${member.email}) met directe inloglink?`,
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
      if (!res.ok) throw new Error(json.error || 'Versturen mislukt.');
      flash(`Persoonlijke uitnodiging verstuurd naar ${member.email}`);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Versturen mislukt.');
    } finally {
      setSavingEmail(null);
    }
  };

  // ---- WhatsApp Invite actions ----
  const handleCreateInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedName = inviteName.trim();
    if (!cleanedName) {
      setError('Vul de naam in van het familielid dat je wilt uitnodigen.');
      return;
    }
    const chosenTrees = inviteRole === 'admin' ? scopes.map((s) => s.id) : inviteTrees;
    if (chosenTrees.length === 0) {
      setError('Kies minstens één toegestane familietak.');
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
        throw new Error(json.error || 'Uitnodigingslink maken mislukt.');
      }
      const inv = json.invite;
      const url = String(inv.url || '');
      const archiveName = site.titleNl || 'ons familiearchief';
      const whatsappUrl =
        String(inv.whatsappUrl || '') ||
        `https://wa.me/?text=${encodeURIComponent(
          `Hoi ${cleanedName}, ik heb je persoonlijk uitgenodigd voor ${archiveName}! Open deze link om direct toegang te krijgen: ${url}`,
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
      flash(`Persoonlijke WhatsApp-link aangemaakt voor ${cleanedName}`);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Aanmaken mislukt.');
    } finally {
      setCreatingInvite(false);
    }
  };

  const handleRevokeInvite = async (inv: InviteRecord) => {
    if (!window.confirm(`Uitnodigingslink voor ${inv.inviteeName} intrekken?`)) return;
    setRevokingId(inv.id);
    setError(null);
    try {
      const res = await fetch(`/api/admin/invites/${encodeURIComponent(inv.id)}`, {
        method: 'DELETE',
        credentials: 'same-origin',
      });
      if (!res.ok) {
        const json = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(json.error || 'Intrekken mislukt.');
      }
      await loadInvites();
      flash(`Link voor ${inv.inviteeName} ingetrokken`);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Intrekken mislukt.');
    } finally {
      setRevokingId(null);
    }
  };

  const copyInviteUrl = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedUrl(true);
      flash('Uitnodigingslink gekopieerd naar klembord');
      setTimeout(() => setCopiedUrl(false), 2400);
    } catch {
      setError('Kopiëren naar klembord mislukt.');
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
      if (!res.ok) throw new Error(json.error || 'Bijwerken mislukt.');
      await loadContributions(contribFilter);

      if (options?.applyNow || json.appliedResult?.applied) {
        await onArchiveUpdated?.();
      }

      if (json.appliedResult?.detail) {
        flash(json.appliedResult.detail, 5400);
      } else {
        const statusLabel =
          status === 'approved'
            ? 'goedgekeurd'
            : status === 'applied'
              ? 'gemarkeerd als verwerkt'
              : status === 'rejected'
                ? 'afgewezen'
                : 'heropend';
        flash(`Bijdrage “${item.title}” ${statusLabel}`);
      }
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Bijwerken mislukt.');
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
      flash('JSON gekopieerd voor verwerking in het archief');
      setTimeout(() => setCopiedJsonId((cur) => (cur === item.id ? null : cur)), 2200);
    } catch {
      setError('JSON kopiëren mislukt.');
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
                Rechten &amp; familiebeheer
              </h2>
              <p className="text-xs text-[#6B665D]">
                Ledenrechten, WhatsApp-uitnodigingen, binnengekomen familiesuggesties en gebruiksstatistieken
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="-mr-1.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[#6B665D] transition hover:bg-[#F2F0E9] hover:text-[#1C1A17]"
            aria-label="Sluiten"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 4 Navigation Tabs & Toast */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#ECE8DF] bg-white/90 px-4 py-2.5 sm:px-6">
          <div className="no-scrollbar flex max-w-full gap-1.5 overflow-x-auto">
            <button
              type="button"
              onClick={() => setTab('members')}
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium whitespace-nowrap transition ${
                tab === 'members'
                  ? 'bg-[#1C1A17] text-[#FAF9F5]'
                  : 'text-[#5C5850] hover:bg-[#F2F0E9]'
              }`}
            >
              <Users className="h-3.5 w-3.5" />
              Leden ({members.length})
            </button>

            <button
              type="button"
              onClick={() => setTab('invites')}
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium whitespace-nowrap transition ${
                tab === 'invites'
                  ? 'bg-[#1C1A17] text-[#FAF9F5]'
                  : 'text-[#5C5850] hover:bg-[#F2F0E9]'
              }`}
            >
              <Link2 className="h-3.5 w-3.5" />
              WhatsApp Uitnodigingen
              {activeInvitesCount > 0 && (
                <span
                  className={`rounded-full px-1.5 py-0.2 text-[10px] font-semibold ${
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
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium whitespace-nowrap transition ${
                tab === 'contributions'
                  ? 'bg-[#1C1A17] text-[#FAF9F5]'
                  : 'text-[#5C5850] hover:bg-[#F2F0E9]'
              }`}
            >
              <Inbox className="h-3.5 w-3.5" />
              Suggesties &amp; Bijdragen
              {pendingCount > 0 && (
                <span className="rounded-full bg-[#B5543A] px-1.5 py-0.2 text-[10px] font-semibold text-white">
                  {pendingCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setTab('activity')}
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium whitespace-nowrap transition ${
                tab === 'activity'
                  ? 'bg-[#1C1A17] text-[#FAF9F5]'
                  : 'text-[#5C5850] hover:bg-[#F2F0E9]'
              }`}
            >
              <Activity className="h-3.5 w-3.5" />
              Activiteit &amp; Gebruik
            </button>
          </div>

          {toast && (
            <div
              role="status"
              title={toast}
              className="inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-full bg-[#EFF7F4] px-3 py-1 text-xs font-medium text-[#245748]"
            >
              <Check className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{toast}</span>
            </div>
          )}
        </div>

        {error && (
          <div className="mx-4 mt-3 flex items-center justify-between gap-2 rounded-xl border border-[#F0D2CB] bg-[#FDF3F1] px-4 py-2.5 text-xs text-[#8A3A2B] sm:mx-6">
            <div className="flex min-w-0 items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span className="min-w-0 break-words">{error}</span>
            </div>
            <button
              type="button"
              onClick={() => setError(null)}
              className="shrink-0 rounded-full p-1 hover:bg-[#F6E2DD]"
              aria-label="Foutmelding sluiten"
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
              <div className="flex items-center justify-center py-16 text-xs text-[#7B756A]">
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                Familieleden laden…
              </div>
            ) : (
              <div className="space-y-6">
                <form
                  onSubmit={handleAddMember}
                  className="rounded-2xl border border-[#E6E2D8] bg-white p-4 shadow-2xs"
                >
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-semibold text-[#1C1A17]">
                      <UserPlus className="h-4 w-4 text-[#2E6254]" />
                      Direct familielid toevoegen op e-mailadres
                    </div>
                    <button
                      type="button"
                      onClick={() => setTab('invites')}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-[#265D5A] hover:underline"
                    >
                      <MessageCircle className="h-3 w-3" />
                      Geen e-mail? Maak een WhatsApp-link →
                    </button>
                  </div>
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-[1.2fr_1fr_1.1fr_1.5fr]">
                    <input
                      type="email"
                      required
                      value={newEmail}
                      onChange={(e) => setNewEmail(e.target.value)}
                      placeholder={t('naam@voorbeeld.nl', 'name@example.com')}
                      className="min-w-0 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] px-3 py-2 text-base text-ellipsis text-[#1C1A17] focus:border-[#1C1A17] focus:bg-white focus:outline-none sm:text-xs"
                    />
                    <input
                      type="text"
                      value={newName}
                      onChange={(e) => setNewName(e.target.value)}
                      placeholder="Volledige naam"
                      className="min-w-0 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] px-3 py-2 text-base text-ellipsis text-[#1C1A17] focus:border-[#1C1A17] focus:bg-white focus:outline-none sm:text-xs"
                    />
                    <input
                      type="text"
                      value={newGreeting}
                      onChange={(e) => setNewGreeting(e.target.value)}
                      placeholder="Persoonlijke aanhef"
                      className="min-w-0 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] px-3 py-2 text-base text-ellipsis text-[#1C1A17] focus:border-[#1C1A17] focus:bg-white focus:outline-none sm:text-xs"
                    />
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={newRelation}
                        onChange={(e) => setNewRelation(e.target.value)}
                        placeholder="Relatie (Vader, Nicht…)"
                        className="min-w-0 flex-1 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] px-3 py-2 text-base text-ellipsis text-[#1C1A17] focus:border-[#1C1A17] focus:bg-white focus:outline-none sm:text-xs"
                      />
                      <select
                        value={newRole}
                        onChange={(e) => setNewRole(e.target.value as 'member' | 'admin')}
                        className="shrink-0 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] px-2.5 py-2 text-base text-[#1C1A17] focus:border-[#1C1A17] focus:outline-none sm:text-xs"
                      >
                        <option value="member">Familielid</option>
                        <option value="admin">Beheerder</option>
                      </select>
                    </div>
                  </div>

                  <div className="mt-3 flex flex-col gap-3 border-t border-[#F0ECE3] pt-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
                    <div className="flex min-w-0 flex-wrap items-center gap-1.5 sm:gap-2">
                      <span className="w-full text-[11px] font-medium text-[#6B665D] sm:w-auto">
                        Zichtbare stambomen:
                      </span>
                      {scopes.map((sc) => {
                        const checked = newRole === 'admin' || newTrees.includes(sc.id);
                        return (
                          <label
                            key={sc.id}
                            className={`relative inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1.5 text-[11px] font-medium whitespace-nowrap transition sm:px-2.5 sm:py-1 ${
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
                      className="inline-flex w-full items-center justify-center gap-1.5 rounded-full bg-[#1C1A17] px-4 py-2 text-xs font-medium whitespace-nowrap text-[#FAF9F5] transition hover:bg-[#332F2A] disabled:opacity-50 sm:w-auto"
                    >
                      {addingMember ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <UserPlus className="h-3.5 w-3.5" />
                      )}
                      Toevoegen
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
                              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#E6E1D6] bg-[#F4F1EA] text-xs font-semibold text-[#5C5850]">
                                {initials(m.name, m.email)}
                              </div>
                            )}
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                <span className="max-w-full truncate text-sm font-semibold text-[#1C1A17]">
                                  {m.name}
                                </span>
                                <span
                                  className={`max-w-full truncate rounded-full px-2 py-0.5 text-[10px] font-semibold whitespace-nowrap ${
                                    m.role === 'admin'
                                      ? 'bg-[#1C1A17] text-[#FAF9F5]'
                                      : 'bg-[#F2F0E9] text-[#5C5850]'
                                  }`}
                                >
                                  {m.role === 'admin' ? 'Beheerder' : m.relation || 'Familielid'}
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
                                <span className="shrink-0">{formatDateTime(m.lastLoginAt)}</span>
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
                                className="h-9 min-w-0 flex-1 rounded-full border border-[#E2DDD2] bg-[#FAF9F5] px-2.5 text-xs text-[#4C4840] sm:h-7 sm:flex-none sm:text-[11px]"
                              >
                                <option value="member">Familielid</option>
                                <option value="admin">Beheerder</option>
                              </select>
                            )}
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleSendEmailInvite(m)}
                              title="Stuur persoonlijke uitnodigingsmail"
                              className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-full border border-[#E2DDD2] bg-white px-2.5 text-xs font-medium whitespace-nowrap text-[#4C4840] transition hover:bg-[#FAF9F5] hover:text-[#1C1A17] disabled:opacity-50 sm:h-7 sm:flex-none sm:gap-1 sm:text-[11px]"
                            >
                              <Mail className="h-3 w-3" />
                              Mail uitnodiging
                            </button>
                            {!isProtected && !isSelf && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => handleDeleteMember(m)}
                                title="Toegang intrekken"
                                aria-label={`Toegang van ${m.name} intrekken`}
                                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[#8C867B] transition hover:bg-[#FDF3F1] hover:text-[#8A3A2B] disabled:opacity-50 sm:h-7 sm:w-7"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </div>

                        <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-[#F4F1EA] pt-2.5 sm:gap-2">
                          <span className="w-full text-[10.5px] font-medium text-[#8C867B] sm:w-auto">
                            Mag zien:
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
                                className={`inline-flex max-w-full items-center gap-1.5 rounded-full border px-2.5 py-1.5 text-[11px] font-medium whitespace-nowrap transition sm:gap-1 sm:py-1 ${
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
                    <div className="flex items-center gap-2 text-xs font-semibold text-[#1E5242]">
                      <Sparkles className="h-4 w-4 shrink-0" />
                      <span>Persoonlijke uitnodigingslink klaar voor {createdBanner.inviteeName}!</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setCreatedBanner(null)}
                      className="rounded-full p-1 text-[#4E7A6C] hover:bg-white/60"
                      aria-label="Sluiten"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <p className="mt-1 text-[11px] text-[#356355]">
                    Stuur deze eenmalige link via WhatsApp. {createdBanner.inviteeName} kiest zelf e-mailcode of Google — daarna staat de juiste stamboom direct open.
                  </p>
                  <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
                    <code className="min-w-0 flex-1 truncate rounded-xl border border-[#CBE0D8] bg-white px-3 py-2 font-mono text-[11px] text-[#1C1A17]">
                      {createdBanner.url}
                    </code>
                    <div className="flex shrink-0 items-center gap-2">
                      <button
                        type="button"
                        onClick={() => copyInviteUrl(createdBanner.url)}
                        className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-full border border-[#245748]/25 bg-white px-3.5 py-2 text-xs font-semibold text-[#1F514C] transition hover:bg-[#FAF9F5] sm:flex-none"
                      >
                        {copiedUrl ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                        {copiedUrl ? 'Gekopieerd' : 'Kopieer link'}
                      </button>
                      <a
                        href={createdBanner.whatsappUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-full bg-[#1E6B47] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#165336] sm:flex-none"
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
                <div className="mb-3 flex items-center gap-2 text-xs font-semibold text-[#1C1A17]">
                  <Link2 className="h-4 w-4 text-[#265D5A]" />
                  Nieuwe persoonlijke WhatsApp-uitnodigingslink maken (geen e-mailadres nodig!)
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-[#6B665D]">
                      Naam *
                    </label>
                    <input
                      type="text"
                      required
                      value={inviteName}
                      onChange={(e) => setInviteName(e.target.value)}
                      placeholder="Naam van de ontvanger"
                      className="w-full rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] px-3 py-2 text-base text-[#1C1A17] focus:border-[#265D5A] focus:bg-white focus:outline-none sm:text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-[#6B665D]">
                      Relatie (optioneel)
                    </label>
                    <input
                      type="text"
                      value={inviteRelation}
                      onChange={(e) => setInviteRelation(e.target.value)}
                      placeholder="Bijv. Tante, Moeder, Neef"
                      className="w-full rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] px-3 py-2 text-base text-[#1C1A17] focus:border-[#265D5A] focus:bg-white focus:outline-none sm:text-xs"
                    />
                  </div>
                  <div className="sm:col-span-2 lg:col-span-1">
                    <label className="mb-1 block text-[11px] font-medium text-[#6B665D]">
                      Persoonlijke begroeting (optioneel)
                    </label>
                    <input
                      type="text"
                      value={inviteGreeting}
                      onChange={(e) => setInviteGreeting(e.target.value)}
                      placeholder="Hoi, leuk dat je onze stamboom bekijkt!"
                      className="w-full rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] px-3 py-2 text-base text-[#1C1A17] focus:border-[#265D5A] focus:bg-white focus:outline-none sm:text-xs"
                    />
                  </div>
                </div>

                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div className="relative sm:col-span-2">
                    <label className="mb-1 block text-[11px] font-medium text-[#6B665D]">
                      Standaard startpersoon in de stamboom (optioneel)
                    </label>
                    {inviteRootId ? (
                      <div className="flex items-center justify-between gap-2 rounded-xl border border-[#CFE0DC] bg-[#F2F8F6] px-3 py-2 text-xs text-[#1F514C]">
                        <span className="truncate font-medium">
                          {peopleById.get(inviteRootId)?.displayName || inviteRootId}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setInviteRootId('');
                            setInviteRootQuery('');
                          }}
                          className="rounded-full p-0.5 hover:bg-white"
                          aria-label="Startpersoon wissen"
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
                            placeholder="Zoek standaard startpersoon in de stamboom…"
                            className="w-full rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] py-2 pr-3 pl-8.5 text-base text-[#1C1A17] focus:border-[#265D5A] focus:bg-white focus:outline-none sm:text-xs"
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
                                className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-xs hover:bg-[#FAF9F5]"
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
                      <label className="mb-1 block text-[11px] font-medium text-[#6B665D]">Rol</label>
                      <select
                        value={inviteRole}
                        onChange={(e) => setInviteRole(e.target.value as 'member' | 'admin')}
                        className="w-full rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] px-2.5 py-2 text-base text-[#1C1A17] focus:border-[#265D5A] focus:outline-none sm:text-xs"
                      >
                        <option value="member">Lid</option>
                        <option value="admin">Beheerder</option>
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-[#6B665D]">
                        Geldigheid
                      </label>
                      <select
                        value={inviteDays}
                        onChange={(e) => setInviteDays(Number(e.target.value))}
                        className="w-full rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] px-2.5 py-2 text-base text-[#1C1A17] focus:border-[#265D5A] focus:outline-none sm:text-xs"
                      >
                        <option value={7}>7 dagen</option>
                        <option value={14}>14 dagen</option>
                        <option value={30}>30 dagen</option>
                        <option value={60}>60 dagen</option>
                      </select>
                    </div>
                  </div>
                </div>

                <div className="mt-3 flex flex-col gap-3 border-t border-[#F0ECE3] pt-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
                  <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                    <span className="w-full text-[11px] font-medium text-[#6B665D] sm:w-auto">
                      Toegestane takken:
                    </span>
                    {scopes.map((sc) => {
                      const checked = inviteRole === 'admin' || inviteTrees.includes(sc.id);
                      return (
                        <label
                          key={sc.id}
                          className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1.5 text-[11px] font-medium whitespace-nowrap transition sm:px-2.5 sm:py-1 ${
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
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-full bg-[#265D5A] px-5 py-2 text-xs font-semibold text-white transition hover:bg-[#1E4C49] disabled:opacity-50 sm:w-auto"
                  >
                    {creatingInvite ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Link2 className="h-3.5 w-3.5" />
                    )}
                    Genereer persoonlijke link
                  </button>
                </div>
              </form>

              <div>
                <div className="mb-2.5 flex items-center justify-between">
                  <h3 className="text-xs font-semibold tracking-wider text-[#7B756A] uppercase">
                    Aangemaakte uitnodigingslinks ({invites.length})
                  </h3>
                  <button
                    type="button"
                    onClick={loadInvites}
                    className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] text-[#6B665D] hover:bg-white hover:text-[#1C1A17]"
                  >
                    <RefreshCw className={`h-3 w-3 ${loadingInvites ? 'animate-spin' : ''}`} />
                    Vernieuwen
                  </button>
                </div>

                {loadingInvites && invites.length === 0 ? (
                  <div className="flex items-center justify-center py-12 text-xs text-[#7B756A]">
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    Uitnodigingen laden…
                  </div>
                ) : invites.length === 0 ? (
                  <div className="rounded-2xl border border-[#ECE8DF] bg-white py-12 text-center text-xs text-[#7B756A]">
                    Nog geen WhatsApp-uitnodigingslinks aangemaakt.
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {invites.map((inv) => {
                      const statusBadge =
                        inv.status === 'active'
                          ? { cls: 'bg-[#EFF7F4] text-[#245748]', label: 'Actief' }
                          : inv.status === 'claimed'
                            ? { cls: 'bg-[#E9F2F7] text-[#235472]', label: 'Geclaimd' }
                            : inv.status === 'revoked'
                              ? { cls: 'bg-[#F3EFEA] text-[#7A6F63]', label: 'Ingetrokken' }
                              : { cls: 'bg-[#FDF4E7] text-[#8E5B1A]', label: 'Verlopen' };

                      const rootName = inv.defaultRootId
                        ? peopleById.get(inv.defaultRootId)?.displayName || inv.defaultRootId
                        : null;

                      return (
                        <div
                          key={inv.id}
                          className="rounded-2xl border border-[#E8E4DA] bg-white px-4 py-3.5 text-xs"
                        >
                          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-semibold text-[#1C1A17]">{inv.inviteeName}</span>
                                <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${statusBadge.cls}`}>
                                  {statusBadge.label}
                                </span>
                                {inv.relation && (
                                  <span className="rounded-full bg-[#F4F1EA] px-2 py-0.5 text-[10px] text-[#5C5850]">
                                    {inv.relation}
                                  </span>
                                )}
                                {inv.role === 'admin' && (
                                  <span className="rounded-full bg-[#1C1A17] px-2 py-0.5 text-[10px] font-medium text-[#FAF9F5]">
                                    Beheerder
                                  </span>
                                )}
                              </div>

                              <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-[#6B665D]">
                                <span>Aangemaakt {formatDateTime(inv.createdAt)}</span>
                                <span>·</span>
                                <span>Verloopt {formatShortDate(inv.expiresAt)}</span>
                                {rootName && (
                                  <>
                                    <span>·</span>
                                    <span>Start: {rootName}</span>
                                  </>
                                )}
                              </div>

                              {inv.claimedEmail && (
                                <div className="mt-1 text-[11px] font-medium text-[#235472]">
                                  Geclaimd door {inv.claimedEmail}
                                  {inv.claimedAt ? ` (${formatDateTime(inv.claimedAt)})` : ''}
                                </div>
                              )}

                              <div className="mt-2 flex flex-wrap gap-1">
                                {inv.allowedTrees.map((sc) => (
                                  <span
                                    key={sc}
                                    className="rounded-full bg-[#FAF9F5] px-2 py-0.5 text-[10px] font-medium text-[#5C5850] ring-1 ring-[#E8E4DA]"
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
                                className="inline-flex shrink-0 items-center justify-center gap-1 rounded-full border border-[#EBD2CC] bg-[#FDF6F4] px-3 py-1.5 text-[11px] font-medium text-[#8A3A2B] transition hover:bg-[#FAE6E1] disabled:opacity-50"
                              >
                                {revokingId === inv.id ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                  <Ban className="h-3 w-3" />
                                )}
                                Intrekken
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
                      ['pending', 'In afwachting'],
                      ['approved', 'Goedgekeurd'],
                      ['applied', 'Verwerkt'],
                      ['rejected', 'Afgewezen'],
                      ['all', 'Alles'],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setContribFilter(key)}
                      className={`rounded-full px-3 py-1.5 text-xs font-medium transition ${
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
                  className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] text-[#6B665D] hover:bg-white hover:text-[#1C1A17]"
                >
                  <RefreshCw className={`h-3 w-3 ${loadingContribs ? 'animate-spin' : ''}`} />
                  Vernieuwen
                </button>
              </div>

              {loadingContribs && contributions.length === 0 ? (
                <div className="flex items-center justify-center py-14 text-xs text-[#7B756A]">
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Suggesties laden…
                </div>
              ) : contributions.length === 0 ? (
                <div className="rounded-2xl border border-[#ECE8DF] bg-white py-14 text-center text-xs text-[#7B756A]">
                  Geen bijdragen in deze categorie.
                </div>
              ) : (
                <div className="space-y-3.5">
                  {contributions.map((item) => {
                    const cat = CATEGORY_META[item.category] || {
                      label: item.category,
                      cls: 'bg-[#F2F0E9] text-[#5C5850]',
                    };
                    const proposedKeys = Object.keys(item.proposedChanges || {});
                    const busy = reviewingId === item.id;
                    const statusBadge =
                      item.status === 'approved'
                        ? { cls: 'bg-[#EFF7F4] text-[#245748]', label: 'Goedgekeurd' }
                        : item.status === 'applied'
                          ? { cls: 'bg-[#E9F2F7] text-[#235472]', label: 'Verwerkt' }
                          : item.status === 'rejected'
                            ? { cls: 'bg-[#FDF3F1] text-[#8A3A2B]', label: 'Afgewezen' }
                            : { cls: 'bg-[#FDF4E7] text-[#8E5B1A]', label: 'In afwachting' };

                    return (
                      <div
                        key={item.id}
                        className="rounded-2xl border border-[#E6E2D8] bg-white p-4 text-xs shadow-2xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#F2EFE8] pb-2.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className={`rounded-full px-2.5 py-0.5 text-[10.5px] font-semibold ${cat.cls}`}>
                              {cat.label}
                            </span>
                            <span className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${statusBadge.cls}`}>
                              {statusBadge.label}
                            </span>
                            <span className="rounded-full bg-[#F4F2EC] px-2 py-0.5 text-[10.5px] text-[#5C5850]">
                              {item.via === 'archivist' ? 'Via de archivaris' : 'Formulier'}
                            </span>
                            {item.treeScope && (
                              <span className="rounded-full bg-[#FAF9F5] px-2 py-0.5 text-[10.5px] text-[#6B665D] ring-1 ring-[#E6E2D8]">
                                {scopeLabelById.get(item.treeScope as TreeScopeId) || item.treeScope}
                              </span>
                            )}
                          </div>
                          <span className="text-[11px] text-[#8C867B]">
                            {formatDateTime(item.createdAt)}
                          </span>
                        </div>

                        <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#6B665D]">
                          <span>
                            Ingezonden door{' '}
                            <strong className="text-[#1C1A17]">
                              {item.submittedByName || item.submittedByEmail}
                            </strong>{' '}
                            ({item.submittedByEmail})
                          </span>
                          {item.personName && (
                            <span className="rounded-full bg-[#EFF6F4] px-2 py-0.5 font-medium text-[#245748]">
                              Persoon: {item.personName}
                            </span>
                          )}
                        </div>

                        <h3 className="mt-2 font-serif-editorial text-lg leading-snug text-[#1C1A17]">
                          {item.title}
                        </h3>
                        <p className="mt-1 whitespace-pre-line text-xs leading-relaxed text-[#3D3A34]">
                          {item.summary}
                        </p>

                        {item.sourceContext && (
                          <div className="mt-2 text-[11px] text-[#6B665D]">
                            <span className="font-semibold text-[#5C5850]">Bron / context:</span>{' '}
                            {item.sourceContext}
                          </div>
                        )}

                        {proposedKeys.length > 0 && (
                          <div className="mt-3 rounded-xl border border-[#ECE8DF] bg-[#FAF9F5] p-3">
                            <div className="mb-1.5 text-[10.5px] font-semibold tracking-wider text-[#7B756A] uppercase">
                              Voorgestelde wijzigingen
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
                                    <dt className="text-[10px] font-semibold text-[#8C867B] uppercase">{k}</dt>
                                    <dd className="mt-0.5 break-words text-[11.5px] text-[#1C1A17]">{text}</dd>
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
                                  alt={item.attachmentFilename || 'Bijlage'}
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
                                {item.attachmentFilename || 'Bijgevoegd bestand'}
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
                                className="mt-1 inline-flex items-center gap-1 text-[11px] font-semibold text-[#265D5A] hover:underline"
                              >
                                Open / download bijlage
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
                            placeholder="Optionele beheerdersnotitie…"
                            className="min-w-0 flex-1 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] px-3 py-1.5 text-xs text-[#1C1A17] placeholder:text-[#9A9488] focus:border-[#265D5A] focus:bg-white focus:outline-none"
                          />
                          <div className="flex flex-wrap items-center gap-1.5">
                            {item.status === 'pending' && item.personId && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() =>
                                  handleReviewContribution(item, 'applied', { applyNow: true })
                                }
                                title="Keur goed, werk deze persoon direct bij in D1 en ververs het archief"
                                className="inline-flex items-center gap-1 rounded-full bg-[#1B433B] px-3.5 py-1.5 text-[11px] font-semibold text-white shadow-2xs transition hover:bg-[#13322C] disabled:opacity-50"
                              >
                                {busy ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <Sparkles className="h-3.5 w-3.5" />
                                )}
                                Goedkeuren &amp; direct toepassen
                              </button>
                            )}
                            {item.status === 'approved' && item.personId && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() =>
                                  handleReviewContribution(item, 'applied', { applyNow: true })
                                }
                                title="Pas deze goedgekeurde bijdrage nu direct toe op de persoon in D1"
                                className="inline-flex items-center gap-1 rounded-full bg-[#1B433B] px-3.5 py-1.5 text-[11px] font-semibold text-white shadow-2xs transition hover:bg-[#13322C] disabled:opacity-50"
                              >
                                {busy ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <Sparkles className="h-3.5 w-3.5" />
                                )}
                                Direct toepassen
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleReviewContribution(item, 'approved')}
                              className="inline-flex items-center gap-1 rounded-full bg-[#245748] px-3 py-1.5 text-[11px] font-semibold text-white transition hover:bg-[#1B4236] disabled:opacity-50"
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              Goedkeuren
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleReviewContribution(item, 'applied')}
                              className="inline-flex items-center gap-1 rounded-full bg-[#245066] px-3 py-1.5 text-[11px] font-semibold text-white transition hover:bg-[#1B3C4D] disabled:opacity-50"
                            >
                              <Check className="h-3.5 w-3.5" />
                              Verwerkt
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleReviewContribution(item, 'rejected')}
                              className="inline-flex items-center gap-1 rounded-full border border-[#EBCBC4] bg-[#FDF5F3] px-3 py-1.5 text-[11px] font-semibold text-[#8A3A2B] transition hover:bg-[#F9E4DF] disabled:opacity-50"
                            >
                              <XCircle className="h-3.5 w-3.5" />
                              Afwijzen
                            </button>
                            <button
                              type="button"
                              onClick={() => copyContributionJson(item)}
                              title="Kopieer gestructureerde JSON"
                              className="inline-flex items-center gap-1 rounded-full border border-[#DDD8CE] bg-white px-2.5 py-1.5 text-[11px] font-medium text-[#5C5850] transition hover:bg-[#FAF9F5] hover:text-[#1C1A17]"
                            >
                              {copiedJsonId === item.id ? (
                                <Check className="h-3.5 w-3.5 text-[#245748]" />
                              ) : (
                                <Code2 className="h-3.5 w-3.5" />
                              )}
                              {copiedJsonId === item.id ? 'Gekopieerd' : 'Kopieer JSON'}
                            </button>
                          </div>
                        </div>

                        {item.reviewedBy && (
                          <div className="mt-2 text-[10.5px] text-[#8C867B]">
                            Beoordeeld door {item.reviewedBy}
                            {item.reviewedAt ? ` op ${formatDateTime(item.reviewedAt)}` : ''}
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
                    className="rounded-full border border-[#DDD8CE] bg-white px-3 py-1.5 text-xs font-medium text-[#1C1A17] focus:border-[#265D5A] focus:outline-none"
                  >
                    <option value={7}>Laatste 7 dagen</option>
                    <option value={30}>Laatste 30 dagen</option>
                    <option value={90}>Laatste 90 dagen</option>
                  </select>

                  <select
                    value={activityUser}
                    onChange={(e) => setActivityUser(e.target.value)}
                    className="max-w-[220px] rounded-full border border-[#DDD8CE] bg-white px-3 py-1.5 text-xs text-[#4C4840] focus:border-[#265D5A] focus:outline-none"
                  >
                    <option value="">Alle familieleden</option>
                    {activitySummary.byUser.map((u) => (
                      <option key={u.email} value={u.email}>
                        {u.name || u.email} ({u.count})
                      </option>
                    ))}
                  </select>

                  <select
                    value={activityType}
                    onChange={(e) => setActivityType(e.target.value)}
                    className="max-w-[200px] rounded-full border border-[#DDD8CE] bg-white px-3 py-1.5 text-xs text-[#4C4840] focus:border-[#265D5A] focus:outline-none"
                  >
                    <option value="">Alle acties</option>
                    {activitySummary.byEventType.map((et) => (
                      <option key={et.eventType} value={et.eventType}>
                        {EVENT_TYPE_LABELS[et.eventType] || et.eventType} ({et.count})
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
                      className="rounded-full px-2.5 py-1 text-[11px] font-medium text-[#265D5A] hover:bg-white"
                    >
                      Filters wissen
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={loadActivity}
                  className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] text-[#6B665D] hover:bg-white hover:text-[#1C1A17]"
                >
                  <RefreshCw className={`h-3 w-3 ${loadingActivity ? 'animate-spin' : ''}`} />
                  Vernieuwen
                </button>
              </div>

              {loadingActivity && activityEvents.length === 0 && activitySummary.totalEvents === 0 ? (
                <div className="flex items-center justify-center py-16 text-xs text-[#7B756A]">
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Gebruiksgegevens laden…
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                    <div className="rounded-2xl border border-[#E8E4DA] bg-white p-4">
                      <div className="text-[10.5px] font-semibold tracking-wider text-[#8C867B] uppercase">
                        Totaal acties
                      </div>
                      <div className="mt-1 font-serif-editorial text-3xl text-[#1C1A17] tabular-nums">
                        {activitySummary.totalEvents}
                      </div>
                      <div className="mt-0.5 text-[11px] text-[#7B756A]">Afgelopen {activityDays} dagen</div>
                    </div>
                    <div className="rounded-2xl border border-[#E8E4DA] bg-white p-4">
                      <div className="text-[10.5px] font-semibold tracking-wider text-[#8C867B] uppercase">
                        Actieve familieleden
                      </div>
                      <div className="mt-1 font-serif-editorial text-3xl text-[#265D5A] tabular-nums">
                        {activitySummary.uniqueUsers}
                      </div>
                      <div className="mt-0.5 text-[11px] text-[#7B756A]">Unieke bezoekers</div>
                    </div>
                    <div className="rounded-2xl border border-[#E8E4DA] bg-white p-4">
                      <div className="text-[10.5px] font-semibold tracking-wider text-[#8C867B] uppercase">
                        Vragen aan de archivaris
                      </div>
                      <div className="mt-1 font-serif-editorial text-3xl text-[#1C1A17] tabular-nums">
                        {archivistQuestionCount}
                      </div>
                      <div className="mt-0.5 text-[11px] text-[#7B756A]">Chat &amp; spraak</div>
                    </div>
                    <div className="rounded-2xl border border-[#E8E4DA] bg-white p-4">
                      <div className="text-[10.5px] font-semibold tracking-wider text-[#8C867B] uppercase">
                        Meest bekeken
                      </div>
                      <div className="mt-1 truncate font-serif-editorial text-lg leading-snug text-[#1C1A17]">
                        {activitySummary.topPeople[0]?.label ||
                          activitySummary.topStories[0]?.label ||
                          '—'}
                      </div>
                      <div className="mt-0.5 text-[11px] text-[#7B756A]">
                        {activitySummary.topPeople[0]
                          ? `${activitySummary.topPeople[0].count}× geopend`
                          : activitySummary.topStories[0]
                            ? `${activitySummary.topStories[0].count}× gelezen`
                            : 'Nog geen data'}
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                    <div className="rounded-2xl border border-[#E8E4DA] bg-white p-4">
                      <div className="mb-3 flex items-center gap-1.5 text-xs font-semibold text-[#1C1A17]">
                        <Eye className="h-3.5 w-3.5 text-[#265D5A]" />
                        Meest bekeken personen &amp; verhalen
                      </div>
                      {activitySummary.topPeople.length === 0 && activitySummary.topStories.length === 0 ? (
                        <p className="py-4 text-xs text-[#8C867B]">Nog geen weergaven geregistreerd.</p>
                      ) : (
                        <div className="space-y-3 text-xs">
                          {activitySummary.topPeople.length > 0 && (
                            <div>
                              <div className="mb-1 text-[10px] font-semibold tracking-wider text-[#8C867B] uppercase">
                                Personen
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
                              <div className="mb-1 text-[10px] font-semibold tracking-wider text-[#8C867B] uppercase">
                                Verhalen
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
                      <div className="mb-3 flex items-center gap-1.5 text-xs font-semibold text-[#1C1A17]">
                        <MessageSquare className="h-3.5 w-3.5 text-[#265D5A]" />
                        Recente vragen aan de archivaris
                      </div>
                      {activitySummary.recentQuestions.length === 0 ? (
                        <p className="py-4 text-xs text-[#8C867B]">Nog geen vragen aan de archivaris in deze periode.</p>
                      ) : (
                        <div className="space-y-2">
                          {activitySummary.recentQuestions.slice(0, 6).map((q, i) => (
                            <div
                              key={`${q.createdAt}-${i}`}
                              className="rounded-xl border border-[#F0ECE3] bg-[#FAF9F5] px-3 py-2 text-xs"
                            >
                              <div className="line-clamp-2 font-medium text-[#1C1A17]">“{q.question}”</div>
                              <div className="mt-1 flex items-center justify-between gap-2 text-[10.5px] text-[#7B756A]">
                                <span className="truncate">{q.userName || q.userEmail}</span>
                                <span className="shrink-0">{formatDateTime(q.createdAt)}</span>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  {activitySummary.byUser.length > 0 && (
                    <div className="overflow-hidden rounded-2xl border border-[#E8E4DA] bg-white">
                      <div className="border-b border-[#F0ECE3] px-4 py-3 text-xs font-semibold text-[#1C1A17]">
                        Activiteit per familielid
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs">
                          <thead className="border-b border-[#EFEBE2] bg-[#FAF9F5] text-[10.5px] text-[#7B756A] uppercase">
                            <tr>
                              <th className="px-4 py-2 font-semibold">Naam</th>
                              <th className="px-4 py-2 font-semibold">E-mail</th>
                              <th className="px-4 py-2 text-right font-semibold">Acties</th>
                              <th className="px-4 py-2 text-right font-semibold">Archivaris</th>
                              <th className="px-4 py-2 text-right font-semibold">Laatst actief</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#F2EFE8]">
                            {activitySummary.byUser.map((u) => (
                              <tr
                                key={u.email}
                                onClick={() =>
                                  setActivityUser((cur) => (cur === u.email ? '' : u.email))
                                }
                                className={`cursor-pointer transition hover:bg-[#FAF9F5] ${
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
                                  {u.lastSeen ? formatDateTime(u.lastSeen) : '—'}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  <div>
                    <div className="mb-2 text-xs font-semibold tracking-wider text-[#7B756A] uppercase">
                      Recente gebeurtenissen ({activityEvents.length})
                    </div>
                    {activityEvents.length === 0 ? (
                      <div className="rounded-2xl border border-[#ECE8DF] bg-white py-10 text-center text-xs text-[#8C867B]">
                        Nog geen activiteit in deze selectie.
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        {activityEvents.map((ev) => (
                          <div
                            key={ev.id}
                            className="flex flex-col gap-1 rounded-xl border border-[#ECE8DF] bg-white px-4 py-2.5 text-xs sm:flex-row sm:items-center sm:justify-between sm:gap-3"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-semibold text-[#1C1A17]">
                                  {ev.userName || ev.userEmail}
                                </span>
                                <span className="rounded-full bg-[#F4F1EA] px-2 py-0.5 text-[10.5px] font-medium text-[#4C4840]">
                                  {EVENT_TYPE_LABELS[ev.eventType] || ev.eventType}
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
                                <span className="rounded bg-[#FAF9F5] px-1.5 py-0.5 font-mono text-[10px]">
                                  {ev.country}
                                </span>
                              )}
                              <span>{formatDateTime(ev.createdAt)}</span>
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

import React, { useState, useEffect, useCallback } from 'react';
import {
  X,
  Shield,
  UserPlus,
  Trash2,
  Mail,
  Check,
  Clock,
  Users,
  AlertCircle,
  Loader2,
} from 'lucide-react';
import { BRANCH_PALETTE, TREE_SCOPES, useLanguage, type TreeScopeId } from '../utils/i18n';

export type { TreeScopeId };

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

interface AuditLogItem {
  at: string;
  email: string;
  name: string;
  method: string;
  detail?: string | null;
  ipCountry?: string | null;
}

interface AccessManagerModalProps {
  currentUserEmail: string;
  onClose: () => void;
}

const DEFAULT_SCOPES: TreeScopeInfo[] = TREE_SCOPES.map((id) => {
  const { labelNl } = BRANCH_PALETTE[id];
  return {
    id,
    label: labelNl,
    shortLabel: labelNl,
    description: 'Familietak ' + labelNl + ' en bijbehorende bronnen',
  };
});

function initials(name: string, email: string): string {
  const parts = (name || email).trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0]![0]! + parts[parts.length - 1]![0]!).toUpperCase();
  return (parts[0] || '?').slice(0, 2).toUpperCase();
}

function formatDateTime(iso?: string | null): string {
  if (!iso) return 'Nog niet ingelogd';
  try {
    return new Date(iso).toLocaleString('nl-NL', {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export const AccessManagerModal: React.FC<AccessManagerModalProps> = ({
  currentUserEmail,
  onClose,
}) => {
  const { t } = useLanguage();
  const [tab, setTab] = useState<'members' | 'logs'>('members');
  const [members, setMembers] = useState<ManagedMember[]>([]);
  const [scopes, setScopes] = useState<TreeScopeInfo[]>(DEFAULT_SCOPES);
  const [protectedAdmins, setProtectedAdmins] = useState<Set<string>>(new Set());
  const [logs, setLogs] = useState<AuditLogItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [savingEmail, setSavingEmail] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Add member form
  const [newEmail, setNewEmail] = useState('');
  const [newName, setNewName] = useState('');
  const [newGreeting, setNewGreeting] = useState('');
  const [newRelation, setNewRelation] = useState('');
  const [newRole, setNewRole] = useState<'member' | 'admin'>('member');
  const [newTrees, setNewTrees] = useState<TreeScopeId[]>(['van-der-meer']);
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const flash = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 3200);
  }, []);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [mRes, lRes] = await Promise.all([
        fetch('/api/admin/members', { credentials: 'same-origin' }),
        fetch('/api/admin/logs?limit=40', { credentials: 'same-origin' }),
      ]);
      if (!mRes.ok) throw new Error('Geen beheerrechten of sessie verlopen.');
      const mJson = await mRes.json();
      setMembers(mJson.members || []);
      if (Array.isArray(mJson.treeScopes) && mJson.treeScopes.length > 0) {
        setScopes(mJson.treeScopes);
      }
      setProtectedAdmins(new Set((mJson.protectedAdmins || []).map((e: string) => e.toLowerCase())));
      if (lRes.ok) {
        const lJson = await lRes.json();
        setLogs(lJson.logs || []);
      }
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Laden mislukt.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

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
    setAdding(true);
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
      setNewTrees(['van-der-meer']);
      await loadData();
      flash(`${json.member.name} toegevoegd`);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Toevoegen mislukt.');
    } finally {
      setAdding(false);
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

  const handleSendInvite = async (member: ManagedMember) => {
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

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-3 backdrop-blur-[2px] sm:p-6"
      onClick={onClose}
    >
      <div
        className="pill-shadow flex max-h-[92dvh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl bg-[#FAF9F5]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-2 border-b border-[#E8E5DC] bg-white px-4 py-3.5 sm:items-center sm:px-6 sm:py-4">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#F4F1EA] text-[#1C1A17]">
              <Shield className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h2 className="font-serif-editorial text-xl leading-tight text-[#1C1A17] sm:text-2xl">
                Rechten &amp; familiebeheer
              </h2>
              <p className="text-xs text-[#6B665D]">
                Kies per familielid welke familietakken en bronnen zichtbaar zijn.
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="-mr-1.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[#6B665D] transition hover:bg-[#F2F0E9] hover:text-[#1C1A17]"
            aria-label="Sluiten"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Tabs & Feedback */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#ECE8DF] bg-white/80 px-4 py-2.5 sm:px-6">
          <div className="flex gap-1.5">
            <button
              onClick={() => setTab('members')}
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-2 text-xs font-medium whitespace-nowrap transition sm:px-3.5 sm:py-1.5 ${
                tab === 'members'
                  ? 'bg-[#1C1A17] text-[#FAF9F5]'
                  : 'text-[#5C5850] hover:bg-[#F2F0E9]'
              }`}
            >
              <Users className="h-3.5 w-3.5" />
              Familieleden ({members.length})
            </button>
            <button
              onClick={() => setTab('logs')}
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-2 text-xs font-medium whitespace-nowrap transition sm:px-3.5 sm:py-1.5 ${
                tab === 'logs'
                  ? 'bg-[#1C1A17] text-[#FAF9F5]'
                  : 'text-[#5C5850] hover:bg-[#F2F0E9]'
              }`}
            >
              <Clock className="h-3.5 w-3.5" />
              Recente logins ({logs.length})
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
          <div className="mx-4 mt-3 flex items-center gap-2 rounded-xl border border-[#F0D2CB] bg-[#FDF3F1] px-4 py-2.5 text-xs text-[#8A3A2B] sm:mx-6">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span className="min-w-0 break-words">{error}</span>
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto overscroll-contain px-3 py-4 sm:px-6 sm:py-5">
          {loading ? (
            <div className="flex items-center justify-center py-16 text-xs text-[#7B756A]">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              Beheergegevens laden…
            </div>
          ) : tab === 'members' ? (
            <div className="space-y-6">
              {/* Add New Family Member Card */}
              <form
                onSubmit={handleAddMember}
                className="rounded-2xl border border-[#E6E2D8] bg-white p-4 shadow-sm"
              >
                <div className="mb-3 flex items-center gap-2 text-xs font-semibold text-[#1C1A17]">
                  <UserPlus className="h-4 w-4 text-[#2E6254]" />
                  Nieuw familielid toegang geven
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
                    placeholder="Aanhef (bijv. Beste familie)"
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

                {/* Stamboom scopes checkboxes */}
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
                          title={sc.description}
                          style={checked ? { backgroundColor: BRANCH_PALETTE[sc.id].accent, borderColor: BRANCH_PALETTE[sc.id].accent } : undefined}
                          className={`relative inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded-full border px-3 py-2 text-[11px] font-medium whitespace-nowrap transition sm:px-2.5 sm:py-1 ${
                            checked
                              ? 'text-[#FAF9F5]'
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
                    disabled={adding}
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-full bg-[#1C1A17] px-4 py-2.5 text-xs font-medium whitespace-nowrap text-[#FAF9F5] transition hover:bg-[#332F2A] disabled:opacity-50 sm:w-auto sm:py-2"
                  >
                    {adding ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <UserPlus className="h-3.5 w-3.5" />}
                    Toevoegen
                  </button>
                </div>
              </form>

              {/* Existing Family Members List */}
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
                              className="h-9 w-9 shrink-0 rounded-full border border-[#E6E1D6] object-cover"
                            />
                          ) : (
                            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#E6E1D6] bg-[#F4F1EA] text-xs font-semibold text-[#5C5850]">
                              {initials(m.name, m.email)}
                            </div>
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                              <span className="max-w-full truncate text-sm font-semibold text-[#1C1A17]">{m.name}</span>
                              <span
                                className={`max-w-full truncate rounded-full px-2 py-0.5 text-[10px] font-semibold whitespace-nowrap ${
                                  m.role === 'admin'
                                    ? 'bg-[#1C1A17] text-[#FAF9F5]'
                                    : 'bg-[#F2F0E9] text-[#5C5850]'
                                }`}
                              >
                                {m.role === 'admin' ? 'Beheerder' : m.relation || 'Familielid'}
                              </span>
                              <span className="max-w-full truncate text-[11px] text-[#8C867B]">“{m.greeting}”</span>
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
                              className="h-10 min-w-0 flex-1 rounded-full border border-[#E2DDD2] bg-[#FAF9F5] px-2.5 text-base text-[#4C4840] sm:h-7 sm:flex-none sm:text-[11px]"
                            >
                              <option value="member">Familielid</option>
                              <option value="admin">Beheerder</option>
                            </select>
                          )}
                          <button
                            disabled={busy}
                            onClick={() => handleSendInvite(m)}
                            title="Stuur persoonlijke uitnodigingsmail"
                            className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-full border border-[#E2DDD2] bg-white px-2.5 text-xs font-medium whitespace-nowrap text-[#4C4840] transition hover:bg-[#FAF9F5] hover:text-[#1C1A17] disabled:opacity-50 sm:h-7 sm:flex-none sm:gap-1 sm:text-[11px]"
                          >
                            <Mail className="h-3 w-3" />
                            Uitnodigen
                          </button>
                          {!isProtected && !isSelf && (
                            <button
                              disabled={busy}
                              onClick={() => handleDeleteMember(m)}
                              title="Toegang intrekken"
                              aria-label={`Toegang van ${m.name} intrekken`}
                              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[#8C867B] transition hover:bg-[#FDF3F1] hover:text-[#8A3A2B] disabled:opacity-50 sm:h-7 sm:w-7"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Per-stamboom checkboxes */}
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
                              style={enabled ? {
                                borderColor: BRANCH_PALETTE[sc.id].border,
                                backgroundColor: BRANCH_PALETTE[sc.id].tint,
                                color: BRANCH_PALETTE[sc.id].accent,
                              } : undefined}
                              className={`inline-flex max-w-full items-center gap-1.5 rounded-full border px-2.5 py-2 text-[11px] font-medium whitespace-nowrap transition sm:gap-1 sm:py-1 ${
                                enabled
                                  ? ''
                                  : 'border-[#E6E2D8] bg-[#FAF9F5] text-[#9A9488] hover:border-[#CFC8BA] hover:text-[#4C4840]'
                              } ${isProtected ? 'cursor-default opacity-85' : 'cursor-pointer'}`}
                            >
                              <span
                                style={enabled ? { backgroundColor: BRANCH_PALETTE[sc.id].accent } : undefined}
                                className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full ${
                                  enabled ? 'text-white' : 'border border-[#CFC8BA]'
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
          ) : (
            <div className="space-y-2">
              {logs.length === 0 ? (
                <p className="py-12 text-center text-xs text-[#8C867B]">Nog geen activiteit gelogd.</p>
              ) : (
                logs.map((l, idx) => (
                  <div
                    key={`${l.at}-${idx}`}
                    className="flex flex-col gap-1.5 rounded-xl border border-[#ECE8DF] bg-white px-4 py-2.5 text-xs sm:flex-row sm:items-center sm:justify-between sm:gap-3"
                  >
                    <div className="min-w-0 break-words">
                      <span className="font-medium text-[#1C1A17]">{l.name}</span>{' '}
                      <span className="text-[#7B756A]">({l.email})</span>
                      {l.detail && (
                        <span className="ml-2 rounded bg-[#F4F1EA] px-1.5 py-0.5 font-mono text-[10.5px] text-[#5C5850]">
                          {l.detail}
                        </span>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-2 text-[11px] whitespace-nowrap text-[#7B756A]">
                      <span className="rounded-full bg-[#FAF9F5] px-2 py-0.5 font-medium text-[#4C4840]">
                        {l.method}
                      </span>
                      {l.ipCountry && <span>{l.ipCountry}</span>}
                      <span>{formatDateTime(l.at)}</span>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

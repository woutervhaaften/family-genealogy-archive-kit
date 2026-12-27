import { resolveTreeScope, useArchiveConfig } from '../utils/archiveConfig';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Clock,
  FileText,
  Image as ImageIcon,
  Loader2,
  MessageSquarePlus,
  Paperclip,
  Search,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import { Person } from '../types/genealogy';
import { BRANCH_LABELS, useLanguage } from '../utils/i18n';
import { trackEvent } from '../utils/telemetry';
import { TreeScopeId, TreeScopeInfo } from './AccessManagerModal';

export type ContributionCategory =
  | 'correction'
  | 'new_fact'
  | 'new_story'
  | 'new_person'
  | 'document_photo';

interface MyContributionItem {
  id: string;
  category: string;
  treeScope: string;
  personId?: string;
  personName?: string;
  title: string;
  summary: string;
  status: 'pending' | 'approved' | 'rejected' | 'applied' | string;
  adminNote?: string;
  attachmentId?: string;
  createdAt: string;
}

interface PreparedAttachment {
  file: File;
  filename: string;
  mimeType: string;
  dataBase64: string;
  byteSize: number;
  previewUrl?: string;
}

export interface ContributionModalProps {
  allowedTrees: TreeScopeId[];
  treeScopesMeta?: TreeScopeInfo[];
  people: Person[];
  initialPerson?: Person | null;
  onClose: () => void;
  onSubmitted?: () => void;
}

const MAX_IMAGE_DIM = 1600;
const MAX_IMAGE_BYTES = 1_200_000;
const MAX_DOC_BYTES = 1_800_000;

const ACCEPTED_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
  'text/plain',
  'text/markdown',
]);

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDate(iso: string, lang: 'nl' | 'en'): string {
  try {
    return new Date(iso).toLocaleDateString(lang === 'nl' ? 'nl-NL' : 'en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  } catch {
    return iso;
  }
}

function fileToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const str = String(reader.result || '');
      const comma = str.indexOf(',');
      resolve(comma >= 0 ? str.slice(comma + 1) : str);
    };
    reader.onerror = () => reject(new Error('Bestand lezen mislukt.'));
    reader.readAsDataURL(blob);
  });
}

async function compressImageFile(file: File): Promise<PreparedAttachment> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Afbeelding kon niet worden geladen.'));
      el.src = objectUrl;
    });

    const ratio = Math.min(1, MAX_IMAGE_DIM / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    const width = Math.max(1, Math.round((img.naturalWidth || 1) * ratio));
    const height = Math.max(1, Math.round((img.naturalHeight || 1) * ratio));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas niet beschikbaar.');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    let blob: Blob | null = null;
    for (const quality of [0.86, 0.78, 0.68, 0.56]) {
      blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), 'image/jpeg', quality),
      );
      if (blob && blob.size <= MAX_IMAGE_BYTES) break;
    }
    if (!blob) throw new Error('Afbeelding comprimeren mislukt.');
    if (blob.size > MAX_DOC_BYTES) {
      throw new Error('Afbeelding blijft te groot na verkleinen (max 1,8 MB).');
    }

    const dataBase64 = await fileToBase64(blob);
    const outName = file.name.replace(/\.[^.]+$/, '') + '.jpg';
    const previewUrl = URL.createObjectURL(blob);
    return {
      file,
      filename: outName,
      mimeType: 'image/jpeg',
      dataBase64,
      byteSize: blob.size,
      previewUrl,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export const ContributionModal: React.FC<ContributionModalProps> = ({
  allowedTrees,
  treeScopesMeta,
  people,
  initialPerson,
  onClose,
  onSubmitted,
}) => {
  const { lang, t } = useLanguage();
  const [tab, setTab] = useState<'new' | 'mine'>('new');

  const { branches, getTreeScopeMeta, treeScopes } = useArchiveConfig();
  const inferredScope = resolveTreeScope(initialPerson?.branch, allowedTrees, branches);

  const [category, setCategory] = useState<ContributionCategory>('correction');
  const [treeScope, setTreeScope] = useState<TreeScopeId>(inferredScope);
  const [selectedPersonId, setSelectedPersonId] = useState<string>(initialPerson?.id || '');
  const [selectedPersonName, setSelectedPersonName] = useState<string>(initialPerson?.displayName || '');
  const [personQuery, setPersonQuery] = useState('');
  const [personMenuOpen, setPersonMenuOpen] = useState(false);

  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [sourceContext, setSourceContext] = useState('');
  const [attachment, setAttachment] = useState<PreparedAttachment | null>(null);
  const [compressing, setCompressing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submittedTitle, setSubmittedTitle] = useState<string | null>(null);

  const [mine, setMine] = useState<MyContributionItem[]>([]);
  const [loadingMine, setLoadingMine] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    return () => {
      if (attachment?.previewUrl) URL.revokeObjectURL(attachment.previewUrl);
    };
  }, [attachment]);

  const loadMine = useCallback(async () => {
    setLoadingMine(true);
    try {
      const res = await fetch('/api/contributions/mine', { credentials: 'same-origin' });
      if (!res.ok) return;
      const json = (await res.json()) as { contributions?: Record<string, unknown>[] };
      const normalized = (json.contributions || []).map((row): MyContributionItem => ({
        id: String(row.id || ''),
        category: String(row.category || 'correction'),
        treeScope: String(row.treeScope ?? row.tree_scope ?? ''),
        personId: String(row.personId ?? row.person_id ?? '') || undefined,
        personName: String(row.personName ?? row.person_name ?? '') || undefined,
        title: String(row.title || ''),
        summary: String(row.summary || ''),
        status: String(row.status || 'pending'),
        adminNote: String(row.adminNote ?? row.admin_note ?? '') || undefined,
        attachmentId: String(row.attachmentId ?? row.attachment_id ?? '') || undefined,
        createdAt: String(row.createdAt ?? row.created_at ?? ''),
      }));
      setMine(normalized);
    } catch {
      // ignore
    } finally {
      setLoadingMine(false);
    }
  }, []);

  useEffect(() => {
    if (tab === 'mine') loadMine();
  }, [tab, loadMine]);

  const matchingPeople = useMemo(() => {
    const q = personQuery.trim().toLowerCase();
    if (!q) return people.slice(0, 8);
    return people
      .filter((p) =>
        `${p.displayName} ${p.birthYear || ''} ${p.birthPlace || ''}`.toLowerCase().includes(q),
      )
      .slice(0, 10);
  }, [people, personQuery]);

  const scopeLabel = (id: TreeScopeId) =>
    treeScopesMeta?.find((s) => s.id === id)?.shortLabel ||
    (treeScopes.some((s) => s.id === id) ? getTreeScopeMeta(id, lang).shortLabel : BRANCH_LABELS[id as keyof typeof BRANCH_LABELS]?.[lang]) ||
    id;

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const ext = file.name.toLowerCase();
    const mime =
      file.type ||
      (ext.endsWith('.md')
        ? 'text/markdown'
        : ext.endsWith('.txt')
          ? 'text/plain'
          : ext.endsWith('.pdf')
            ? 'application/pdf'
            : '');

    if (!ACCEPTED_TYPES.has(mime)) {
      setError(
        t(
          'Alleen foto’s (JPG, PNG, WebP), PDF’s en tekstbestanden (.txt, .md) worden ondersteund.',
          'Only photos (JPG, PNG, WebP), PDFs, and text files (.txt, .md) are supported.',
        ),
      );
      return;
    }

    setError(null);
    setCompressing(true);
    try {
      if (attachment?.previewUrl) URL.revokeObjectURL(attachment.previewUrl);
      if (mime.startsWith('image/')) {
        const prepared = await compressImageFile(file);
        setAttachment(prepared);
      } else {
        if (file.size > MAX_DOC_BYTES) {
          throw new Error(
            t(
              'Bestand is groter dan 1,8 MB. Verklein de PDF of stuur een korter fragment.',
              'File exceeds 1.8 MB. Please compress the PDF or share a smaller excerpt.',
            ),
          );
        }
        const dataBase64 = await fileToBase64(file);
        setAttachment({
          file,
          filename: file.name,
          mimeType: mime,
          dataBase64,
          byteSize: file.size,
        });
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : t('Bestand verwerken mislukt.', 'Could not process file.'));
    } finally {
      setCompressing(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !summary.trim()) {
      setError(
        t(
          'Vul een korte titel en toelichting in.',
          'Please enter a short title and description.',
        ),
      );
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      let attachmentId = '';
      if (attachment) {
        const upRes = await fetch('/api/contributions/upload', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            filename: attachment.filename,
            mimeType: attachment.mimeType,
            dataBase64: attachment.dataBase64,
            treeScope,
          }),
        });
        const upJson = (await upRes.json().catch(() => ({}))) as {
          ok?: boolean;
          attachmentId?: string;
          error?: string;
        };
        if (!upRes.ok || !upJson.attachmentId) {
          throw new Error(
            upJson.error || t('Bijlage uploaden mislukt.', 'Failed to upload attachment.'),
          );
        }
        attachmentId = upJson.attachmentId;
      }

      const apiCategory =
        category === 'document_photo'
          ? attachment?.mimeType.startsWith('image/')
            ? 'photo'
            : 'document'
          : category;

      const res = await fetch('/api/contributions', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          category: apiCategory,
          treeScope,
          personId: selectedPersonId || '',
          personName: selectedPersonName || '',
          title: title.trim(),
          summary: summary.trim(),
          proposedChanges: {},
          sourceContext: sourceContext.trim(),
          attachmentId,
          via: 'form',
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        throw new Error(json.error || t('Versturen mislukt.', 'Could not submit contribution.'));
      }

      trackEvent('contribution_submit', {
        targetType: category,
        targetId: selectedPersonId || undefined,
        targetLabel: title.trim(),
        metadata: { treeScope, hasAttachment: Boolean(attachmentId), via: 'form' },
      });

      setSubmittedTitle(title.trim());
      setTitle('');
      setSummary('');
      setSourceContext('');
      if (attachment?.previewUrl) URL.revokeObjectURL(attachment.previewUrl);
      setAttachment(null);
      onSubmitted?.();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : t('Opslaan mislukt.', 'Submission failed.'));
    } finally {
      setSubmitting(false);
    }
  };

  const categories: { id: ContributionCategory; nl: string; en: string }[] = [
    { id: 'correction', nl: 'Correctie', en: 'Correction' },
    { id: 'new_fact', nl: 'Nieuw feit', en: 'New fact' },
    { id: 'new_story', nl: 'Verhaal / herinnering', en: 'Story / memory' },
    { id: 'new_person', nl: 'Nieuwe persoon', en: 'New person' },
    { id: 'document_photo', nl: 'Document / foto', en: 'Document / photo' },
  ];

  const statusPill = (status: string) => {
    switch (status) {
      case 'approved':
        return { cls: 'bg-[#EFF7F4] text-[#245748]', label: t('Goedgekeurd', 'Approved') };
      case 'applied':
        return { cls: 'bg-[#E8F1F5] text-[#245066]', label: t('Verwerkt in archief', 'Applied') };
      case 'rejected':
        return { cls: 'bg-[#FDF3F1] text-[#8A3A2B]', label: t('Afgewezen', 'Declined') };
      default:
        return { cls: 'bg-[#F8F3E6] text-[#8A611E]', label: t('In afwachting', 'Pending review') };
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-3 backdrop-blur-[2px] sm:p-6"
      onClick={onClose}
    >
      <div
        className="pill-shadow flex max-h-[92dvh] w-full max-w-xl flex-col overflow-hidden rounded-2xl bg-[#FAF9F5]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-2 border-b border-[#E8E5DC] bg-white px-5 py-4">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#EFF6F4] text-[#265D5A]">
              <MessageSquarePlus className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h2 className="font-serif-editorial text-xl leading-tight text-[#1C1A17] sm:text-2xl">
                {t('Bijdragen aan het familiearchief', 'Contribute to the family archive')}
              </h2>
              <p className="text-xs text-[#6B665D]">
                {t(
                  'Deel een correctie, herinnering, foto of document ter beoordeling door de beheerder.',
                  'Share a correction, memory, photo, or document for review by the archive administrator.',
                )}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('Sluiten', 'Close')}
            className="-mr-1.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[#6B665D] transition hover:bg-[#F2F0E9] hover:text-[#1C1A17]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Sub-tabs */}
        <div className="flex items-center gap-1.5 border-b border-[#ECE8DF] bg-white/80 px-5 py-2.5">
          <button
            type="button"
            onClick={() => {
              setTab('new');
              setSubmittedTitle(null);
            }}
            className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition ${
              tab === 'new' ? 'bg-[#1C1A17] text-[#FAF9F5]' : 'text-[#5C5850] hover:bg-[#F2F0E9]'
            }`}
          >
            {t('Nieuwe bijdrage', 'New submission')}
          </button>
          <button
            type="button"
            onClick={() => setTab('mine')}
            className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium transition ${
              tab === 'mine' ? 'bg-[#1C1A17] text-[#FAF9F5]' : 'text-[#5C5850] hover:bg-[#F2F0E9]'
            }`}
          >
            <Clock className="h-3.5 w-3.5" />
            {t('Mijn bijdragen', 'My submissions')}
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto overscroll-contain px-5 py-5">
          {tab === 'new' ? (
            submittedTitle ? (
              <div className="rounded-2xl border border-[#CFE2DC] bg-white p-6 text-center shadow-2xs">
                <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-[#EFF7F4] text-[#245748]">
                  <Check className="h-6 w-6" />
                </div>
                <h3 className="font-serif-editorial text-2xl text-[#1C1A17]">
                  {t('Bedankt voor je bijdrage!', 'Thank you for contributing!')}
                </h3>
                <p className="mx-auto mt-2 max-w-sm text-xs leading-relaxed text-[#5C5850]">
                  {t(
                    `“${submittedTitle}” is opgeslagen in het beoordelingsvak van de beheerder. Zodra het is gecontroleerd wordt het aan het familiearchief toegevoegd.`,
                    `“${submittedTitle}” has been queued for administrator review. Once verified, it will be added to the family archive.`,
                  )}
                </p>
                <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => setSubmittedTitle(null)}
                    className="rounded-full bg-[#265D5A] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#1E4C49]"
                  >
                    {t('Nog iets doorgeven', 'Submit another')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setTab('mine')}
                    className="rounded-full border border-[#DDD8CE] bg-[#FAF9F5] px-4 py-2 text-xs font-medium text-[#2A2722] transition hover:bg-white"
                  >
                    {t('Bekijk mijn bijdragen', 'View my submissions')}
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-4">
                {error && (
                  <div className="flex items-start gap-2 rounded-xl border border-[#F0D2CB] bg-[#FDF3F1] px-3.5 py-2.5 text-xs text-[#8A3A2B]">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{error}</span>
                  </div>
                )}

                {/* Category */}
                <div>
                  <label className="mb-1.5 block text-[11px] font-semibold tracking-wider text-[#7B756A] uppercase">
                    {t('Soort bijdrage', 'Type of contribution')}
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {categories.map((cat) => (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => setCategory(cat.id)}
                        className={`rounded-full border px-3 py-1.5 text-xs font-medium transition ${
                          category === cat.id
                            ? 'border-[#265D5A] bg-[#265D5A] text-white'
                            : 'border-[#DFDAD0] bg-white text-[#4C4840] hover:border-[#B6AFA2]'
                        }`}
                      >
                        {lang === 'nl' ? cat.nl : cat.en}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Family branch scope */}
                {allowedTrees.length > 1 && (
                  <div>
                    <label className="mb-1.5 block text-[11px] font-semibold tracking-wider text-[#7B756A] uppercase">
                      {t('Familietak', 'Family branch')}
                    </label>
                    <div className="flex flex-wrap gap-1.5">
                      {allowedTrees.map((sc) => (
                        <button
                          key={sc}
                          type="button"
                          onClick={() => setTreeScope(sc)}
                          className={`rounded-full border px-3 py-1 text-[11px] font-medium transition ${
                            treeScope === sc
                              ? 'border-[#1C1A17] bg-[#1C1A17] text-[#FAF9F5]'
                              : 'border-[#DFDAD0] bg-white text-[#5C5850] hover:border-[#ABA599]'
                          }`}
                        >
                          {scopeLabel(sc)}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Optional linked person */}
                <div className="relative">
                  <label className="mb-1.5 block text-[11px] font-semibold tracking-wider text-[#7B756A] uppercase">
                    {t('Over welke persoon gaat dit? (optioneel)', 'Related person (optional)')}
                  </label>
                  {selectedPersonId ? (
                    <div className="flex items-center justify-between gap-2 rounded-xl border border-[#CFE0DC] bg-[#F2F8F6] px-3 py-2 text-xs text-[#1F514C]">
                      <span className="truncate font-medium">{selectedPersonName}</span>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedPersonId('');
                          setSelectedPersonName('');
                          setPersonQuery('');
                        }}
                        className="rounded-full p-1 text-[#265D5A] hover:bg-white"
                        aria-label={t('Persoon wissen', 'Clear person')}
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
                          value={personQuery}
                          onFocus={() => setPersonMenuOpen(true)}
                          onBlur={() => setTimeout(() => setPersonMenuOpen(false), 160)}
                          onChange={(e) => {
                            setPersonQuery(e.target.value);
                            setPersonMenuOpen(true);
                          }}
                          placeholder={t('Zoek een familielid in de stamboom…', 'Search a relative in the tree…')}
                          className="w-full rounded-xl border border-[#DDD8CE] bg-white py-2 pr-3 pl-8.5 text-base text-[#1C1A17] placeholder:text-[#A39D91] focus:border-[#265D5A] focus:outline-none sm:text-xs"
                        />
                      </div>
                      {personMenuOpen && matchingPeople.length > 0 && (
                        <div className="pill-shadow absolute right-0 left-0 z-20 mt-1 max-h-48 overflow-y-auto rounded-xl border border-[#E5E0D6] bg-white py-1">
                          {matchingPeople.map((p) => (
                            <button
                              key={p.id}
                              type="button"
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => {
                                setSelectedPersonId(p.id);
                                setSelectedPersonName(p.displayName);
                                setPersonQuery('');
                                setPersonMenuOpen(false);
                                const sc = resolveTreeScope(p.branch, allowedTrees, branches);
                                if (sc && allowedTrees.includes(sc)) setTreeScope(sc);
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

                {/* Title */}
                <div>
                  <label
                    htmlFor="contrib-title"
                    className="mb-1.5 block text-[11px] font-semibold tracking-wider text-[#7B756A] uppercase"
                  >
                    {t('Korte titel', 'Short title')} *
                  </label>
                  <input
                    id="contrib-title"
                    type="text"
                    required
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder={t(
                      'Bijv. Geboortedatum klopt niet / Foto van opa in 1968',
                      'e.g. Birth date correction / Photo of grandfather in 1968',
                    )}
                    className="w-full rounded-xl border border-[#DDD8CE] bg-white px-3.5 py-2.5 text-base text-[#1C1A17] placeholder:text-[#A39D91] focus:border-[#265D5A] focus:outline-none sm:text-xs"
                  />
                </div>

                {/* Summary / Details */}
                <div>
                  <label
                    htmlFor="contrib-summary"
                    className="mb-1.5 block text-[11px] font-semibold tracking-wider text-[#7B756A] uppercase"
                  >
                    {t('Toelichting, correctie of verhaal', 'Details, correction, or story')} *
                  </label>
                  <textarea
                    id="contrib-summary"
                    rows={4}
                    required
                    value={summary}
                    onChange={(e) => setSummary(e.target.value)}
                    placeholder={t(
                      'Beschrijf zo precies mogelijk wat aangepast of toegevoegd mag worden…',
                      'Describe as clearly as possible what should be corrected or added…',
                    )}
                    className="w-full rounded-xl border border-[#DDD8CE] bg-white px-3.5 py-2.5 text-base leading-relaxed text-[#1C1A17] placeholder:text-[#A39D91] focus:border-[#265D5A] focus:outline-none sm:text-xs"
                  />
                </div>

                {/* Source context */}
                <div>
                  <label
                    htmlFor="contrib-source"
                    className="mb-1.5 block text-[11px] font-semibold tracking-wider text-[#7B756A] uppercase"
                  >
                    {t('Bron of context (optioneel)', 'Source or context (optional)')}
                  </label>
                  <input
                    id="contrib-source"
                    type="text"
                    value={sourceContext}
                    onChange={(e) => setSourceContext(e.target.value)}
                    placeholder={t(
                      'Bijv. trouwboekje, eigen herinnering, fotoalbum van oma',
                      'e.g. family bible, personal memory, photo album',
                    )}
                    className="w-full rounded-xl border border-[#DDD8CE] bg-white px-3.5 py-2 text-base text-[#1C1A17] placeholder:text-[#A39D91] focus:border-[#265D5A] focus:outline-none sm:text-xs"
                  />
                </div>

                {/* Photo / PDF attachment */}
                <div>
                  <label className="mb-1.5 block text-[11px] font-semibold tracking-wider text-[#7B756A] uppercase">
                    {t('Foto of document toevoegen (optioneel)', 'Attach photo or document (optional)')}
                  </label>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp,application/pdf,.txt,.md"
                    onChange={handleFileChange}
                    className="hidden"
                  />
                  {attachment ? (
                    <div className="flex items-center gap-3 rounded-xl border border-[#DCE3DF] bg-white p-2.5">
                      {attachment.previewUrl ? (
                        <img
                          src={attachment.previewUrl}
                          alt={attachment.filename}
                          decoding="async"
                          className="h-12 w-12 shrink-0 rounded-lg border border-[#E6E2D8] object-cover"
                        />
                      ) : (
                        <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-[#F4F1EA] text-[#5C5850]">
                          <FileText className="h-5 w-5" />
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-xs font-medium text-[#1C1A17]">
                          {attachment.filename}
                        </div>
                        <div className="text-[11px] text-[#7B756A]">
                          {attachment.mimeType === 'image/jpeg' && (
                            <span className="mr-1.5 inline-flex items-center gap-0.5 text-[#265D5A]">
                              <ImageIcon className="h-3 w-3" />
                              {t('Geoptimaliseerd', 'Optimized')} ·
                            </span>
                          )}
                          {formatBytes(attachment.byteSize)}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          if (attachment.previewUrl) URL.revokeObjectURL(attachment.previewUrl);
                          setAttachment(null);
                        }}
                        aria-label={t('Bijlage verwijderen', 'Remove attachment')}
                        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[#8C867B] hover:bg-[#FDF3F1] hover:text-[#8A3A2B]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={compressing}
                      onClick={() => fileInputRef.current?.click()}
                      className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-[#CFC9BC] bg-white px-4 py-3 text-xs font-medium text-[#5C5850] transition hover:border-[#265D5A] hover:bg-[#F5F9F8] hover:text-[#1F514C]"
                    >
                      {compressing ? (
                        <Loader2 className="h-4 w-4 animate-spin text-[#265D5A]" />
                      ) : (
                        <Paperclip className="h-4 w-4" />
                      )}
                      <span>
                        {compressing
                          ? t('Foto optimaliseren…', 'Optimizing photo…')
                          : t('Kies foto (JPG/PNG) of PDF (max 1,8 MB)', 'Choose photo (JPG/PNG) or PDF (max 1.8 MB)')}
                      </span>
                    </button>
                  )}
                </div>

                {/* Submit row */}
                <div className="flex items-center justify-end gap-2 border-t border-[#ECE8DF] pt-4">
                  <button
                    type="button"
                    onClick={onClose}
                    className="rounded-full px-4 py-2 text-xs font-medium text-[#6B665D] hover:bg-[#EFECE4] hover:text-[#1C1A17]"
                  >
                    {t('Annuleren', 'Cancel')}
                  </button>
                  <button
                    type="submit"
                    disabled={submitting || compressing}
                    className="inline-flex items-center gap-2 rounded-full bg-[#265D5A] px-5 py-2.5 text-xs font-semibold text-white shadow-xs transition hover:bg-[#1E4C49] disabled:opacity-50"
                  >
                    {submitting ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Send className="h-3.5 w-3.5" />
                    )}
                    <span>{t('Versturen ter beoordeling', 'Submit for review')}</span>
                  </button>
                </div>
              </form>
            )
          ) : loadingMine ? (
            <div className="flex items-center justify-center py-12 text-xs text-[#7B756A]">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              {t('Bijdragen laden…', 'Loading submissions…')}
            </div>
          ) : mine.length === 0 ? (
            <div className="rounded-2xl border border-[#ECE8DF] bg-white py-12 text-center text-xs text-[#7B756A]">
              {t(
                'Je hebt nog geen bijdragen ingestuurd.',
                'You have not submitted any contributions yet.',
              )}
            </div>
          ) : (
            <div className="space-y-3">
              {mine.map((item) => {
                const st = statusPill(item.status);
                return (
                  <div
                    key={item.id}
                    className="rounded-2xl border border-[#E8E4DA] bg-white p-4 text-xs shadow-2xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className={`rounded-full px-2.5 py-0.5 text-[10.5px] font-semibold ${st.cls}`}>
                        {st.label}
                      </span>
                      <span className="text-[11px] text-[#8C867B]">
                        {formatDate(item.createdAt, lang)}
                      </span>
                    </div>
                    <div className="mt-2 font-serif-editorial text-base font-medium text-[#1C1A17]">
                      {item.title}
                    </div>
                    {item.personName && (
                      <div className="mt-0.5 text-[11px] text-[#265D5A]">{item.personName}</div>
                    )}
                    <p className="mt-1.5 leading-relaxed text-[#5C5850]">{item.summary}</p>
                    {item.attachmentId && (
                      <a
                        href={`/api/admin/contributions/attachment/${encodeURIComponent(item.attachmentId)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-2 inline-flex items-center gap-1 text-[11px] font-medium text-[#265D5A] hover:underline"
                      >
                        <Paperclip className="h-3 w-3" />
                        {t('Bijlage bekijken', 'View attachment')}
                      </a>
                    )}
                    {item.adminNote && (
                      <div className="mt-2.5 rounded-xl bg-[#F4F2EC] px-3 py-2 text-[11px] text-[#4C4840]">
                        <span className="font-semibold">{t('Reactie beheerder:', 'Admin note:')}</span>{' '}
                        {item.adminNote}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

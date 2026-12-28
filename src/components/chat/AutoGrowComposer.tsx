import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowUp,
  AudioLines,
  Camera,
  Check,
  ChevronDown,
  FilePlus2,
  FileText,
  Loader2,
  Lock,
  Mic,
  MicOff,
  Plus,
  Square,
  User,
  X,
} from 'lucide-react';
import { ReasoningEffort, ArchivistAttachment, ArchivistModelOption, ArchivistModelsResponse } from './types';

interface AutoGrowComposerProps {
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  onStop?: () => void;
  loading: boolean;
  lang: 'nl' | 'en';
  archivistName?: string;
  voicePhase: 'idle' | 'listening' | 'transcribing' | 'thinking' | 'speaking';
  voiceError: string | null;
  onClearVoiceError: () => void;
  onToggleDictation: () => void;
  onStartVoiceMode: () => void;
  activePersonName?: string | null;
  textareaRef?: React.RefObject<HTMLTextAreaElement | null>;
  modelsConfig: ArchivistModelsResponse;
  selectedModelId: string;
  reasoningEffort: ReasoningEffort;
  onSelectModel: (modelId: string) => void;
  onSelectReasoning: (effort: ReasoningEffort) => void;
  attachments?: ArchivistAttachment[];
  uploadingAttachment?: boolean;
  attachmentError?: string | null;
  onClearAttachmentError?: () => void;
  onPickFiles?: (files: FileList) => void;
  onRemoveAttachment?: (attachmentId: string) => void;
  /** Starts a "share a correction or document" message. */
  onSubmitCorrection?: () => void;
}

const MAX_TEXTAREA_HEIGHT = 200;
const MIN_TEXTAREA_HEIGHT = 26;
const LATE_COMMIT_MS = 1000;

/**
 * Android keyboards (SwiftKey, voice typing) can commit their buffer once more just after
 * the message was sent. Recognises that echo: the sent text, its last words, or the sent
 * text with something appended, arriving in one go in the emptied field.
 */
export function isStaleReinjection(
  next: string,
  sent: { text: string; at: number } | null,
  now: number,
  inputType?: string,
): boolean {
  if (!sent || now - sent.at > LATE_COMMIT_MS || inputType === 'insertFromPaste') return false;
  const incoming = next.trim();
  const text = sent.text.trim();
  if (incoming.length < 2 || text.length < 2) return false;
  return text.endsWith(incoming) || incoming.startsWith(text);
}

const ROUND_BUTTON =
  'inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition-colors';
const GHOST_BUTTON = `${ROUND_BUTTON} text-[#5C564C] hover:bg-[#F3F1EB] hover:text-[#1C1A17]`;
const POPOVER =
  'absolute bottom-full left-0 right-0 z-30 mb-2 max-h-[min(55dvh,440px)] overflow-y-auto overscroll-contain rounded-2xl border border-[#E2DDD2] bg-[#FAF9F5] p-1.5 shadow-[0_12px_36px_rgba(24,20,16,0.16)] sm:right-auto';

export const AutoGrowComposer: React.FC<AutoGrowComposerProps> = ({
  value,
  onChange,
  onSend,
  onStop,
  loading,
  lang,
  archivistName: archivistNameProp,
  voicePhase,
  voiceError,
  onClearVoiceError,
  onToggleDictation,
  onStartVoiceMode,
  activePersonName,
  textareaRef,
  modelsConfig,
  selectedModelId,
  reasoningEffort,
  onSelectModel,
  onSelectReasoning,
  attachments = [],
  uploadingAttachment = false,
  attachmentError = null,
  onClearAttachmentError,
  onPickFiles,
  onRemoveAttachment,
  onSubmitCorrection,
}) => {
  const archivistName = archivistNameProp || (lang === 'nl' ? 'de archivaris' : 'the archivist');
  const internalRef = useRef<HTMLTextAreaElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const documentInputRef = useRef<HTMLInputElement | null>(null);
  const elRef = textareaRef ?? internalRef;
  const cardRef = useRef<HTMLDivElement | null>(null);
  const [openMenu, setOpenMenu] = useState<'add' | 'model' | null>(null);

  // Every send starts a new generation. A keyboard composition that began in an older
  // generation belongs to text that is already sent.
  const submitGenerationRef = useRef(0);
  const compositionGenerationRef = useRef<number | null>(null);
  const lastSentRef = useRef<{ text: string; at: number } | null>(null);

  const models = modelsConfig.models ?? [];
  const reasoningLevels = modelsConfig.reasoningLevels ?? [
    { id: 'low' as const, labelNl: 'Laag', labelEn: 'Low' },
    { id: 'medium' as const, labelNl: 'Gemiddeld', labelEn: 'Medium' },
    { id: 'high' as const, labelNl: 'Hoog', labelEn: 'High' },
  ];

  const activeModel: ArchivistModelOption | undefined =
    models.find((m) => m.id === selectedModelId) ||
    models.find((m) => m.id === modelsConfig.defaultTextModel) ||
    models[0];

  const activeReasoning =
    reasoningLevels.find((r) => r.id === reasoningEffort) || reasoningLevels[1] || reasoningLevels[0];

  // Smoothly auto-grow upward up to MAX_TEXTAREA_HEIGHT (~200px), then scroll smoothly
  useEffect(() => {
    const el = elRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const nextHeight = Math.min(el.scrollHeight, MAX_TEXTAREA_HEIGHT);
    el.style.height = `${Math.max(nextHeight, MIN_TEXTAREA_HEIGHT)}px`;
    el.style.overflowY = el.scrollHeight > MAX_TEXTAREA_HEIGHT ? 'auto' : 'hidden';
  }, [value, elRef]);

  // Close popovers on outside click or Escape
  useEffect(() => {
    if (!openMenu) return;
    const onPointerDown = (e: PointerEvent) => {
      if (cardRef.current && !cardRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenu(null);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [openMenu]);

  const hasContent = Boolean(value.trim()) || attachments.length > 0;
  const canSend = !loading && !uploadingAttachment && hasContent;

  const submit = () => {
    if (!canSend) return;
    const el = elRef.current;
    submitGenerationRef.current += 1;
    lastSentRef.current = { text: value, at: Date.now() };
    setOpenMenu(null);
    onSend();
    onChange('');
    if (!el) return;
    if (compositionGenerationRef.current !== null && document.activeElement === el) {
      // Leaving the field makes the keyboard drop its unfinished word now, not later.
      el.blur();
      el.focus({ preventScroll: true });
    }
    el.value = '';
    el.style.height = `${MIN_TEXTAREA_HEIGHT}px`;
    el.style.overflowY = 'hidden';
  };

  const isStaleComposition = () =>
    compositionGenerationRef.current !== null &&
    compositionGenerationRef.current !== submitGenerationRef.current;

  const handleChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const next = e.target.value;
    const { inputType } = e.nativeEvent as InputEvent;
    if (
      isStaleComposition() ||
      isStaleReinjection(next, lastSentRef.current, Date.now(), inputType)
    ) {
      e.target.value = '';
      onChange('');
      return;
    }
    onChange(next);
  };

  const handleCompositionEnd = (e: React.CompositionEvent<HTMLTextAreaElement>) => {
    if (isStaleComposition()) {
      e.currentTarget.value = '';
      onChange('');
    }
    compositionGenerationRef.current = null;
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // Enter that confirms a keyboard suggestion must not send the message.
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
  };

  const toggleMenu = (menu: 'add' | 'model') => {
    // Close the phone keyboard, so the menu has room above the composer.
    elRef.current?.blur();
    setOpenMenu((cur) => (cur === menu ? null : menu));
  };

  const pickFiles = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) onPickFiles?.(e.target.files);
    e.target.value = '';
  };

  const effortLabel =
    activeModel?.supportsReasoning !== false && activeReasoning
      ? lang === 'nl'
        ? activeReasoning.labelNl
        : activeReasoning.labelEn
      : null;

  const effortHint: Record<ReasoningEffort, string> =
    lang === 'nl'
      ? { low: 'Snel en direct', medium: 'Gebalanceerd', high: 'Diep archiefonderzoek' }
      : { low: 'Fast and concise', medium: 'Balanced', high: 'Deep archival analysis' };

  const addOptions = [
    ...(onPickFiles
      ? [
          {
            id: 'photo',
            Icon: Camera,
            label: lang === 'nl' ? 'Foto of camera' : 'Photo or camera',
            hint: lang === 'nl' ? 'Kies een foto of maak er een' : 'Choose a photo or take one',
            run: () => imageInputRef.current?.click(),
          },
          {
            id: 'document',
            Icon: FileText,
            label: lang === 'nl' ? 'Document of pdf' : 'Document or PDF',
            hint: lang === 'nl' ? 'Voeg een pdf toe' : 'Attach a PDF',
            run: () => documentInputRef.current?.click(),
          },
        ]
      : []),
    ...(onSubmitCorrection
      ? [
          {
            id: 'correction',
            Icon: FilePlus2,
            label:
              lang === 'nl'
                ? 'Correctie of document doorgeven'
                : 'Submit correction or document',
            hint:
              lang === 'nl'
                ? 'Help het familiearchief te verbeteren'
                : 'Help improve the family archive',
            run: onSubmitCorrection,
          },
        ]
      : []),
  ];

  return (
    <div className="px-3 sm:px-5 pt-2 pb-[max(0.85rem,env(safe-area-inset-bottom))] bg-gradient-to-t from-[#FAF9F5] via-[#FAF9F5] to-[#FAF9F5]/80 shrink-0">
      <div className="max-w-[680px] mx-auto">
        {(voiceError || attachmentError) && (
          <div className="mb-2 pl-3 pr-1 py-0.5 rounded-xl bg-[#FDF1EE] border border-[#F3C9BE] text-[12px] text-[#9A3412] flex items-center justify-between gap-2">
            <span>{attachmentError || voiceError}</span>
            <button
              type="button"
              onClick={() => {
                if (attachmentError) onClearAttachmentError?.();
                else onClearVoiceError();
              }}
              aria-label={lang === 'nl' ? 'Sluit melding' : 'Dismiss'}
              className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full hover:bg-[#F7DFD8]"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Claude.ai-style rounded composer card */}
        <div
          ref={cardRef}
          className="relative rounded-[24px] bg-white border border-[#DED9CE] shadow-[0_2px_12px_rgba(28,25,20,0.06)] focus-within:border-[#B9B1A2] focus-within:shadow-[0_4px_18px_rgba(28,25,20,0.09)] transition-all px-2 pt-3 pb-2"
        >
          {/* Pending Attachment Preview Chips */}
          {(attachments.length > 0 || uploadingAttachment) && (
            <div className="flex flex-wrap items-center gap-1.5 px-1.5 pb-2.5 mb-1.5 border-b border-[#F3F0E9]">
              {attachments.map((att) => (
                <div
                  key={att.attachmentId}
                  className="inline-flex items-center gap-1.5 pl-1.5 rounded-xl bg-[#F5F3ED] border border-[#E4DFD4] text-[12px] text-[#2B2723] max-w-[240px]"
                >
                  {att.previewUrl ? (
                    <img
                      src={att.previewUrl}
                      alt={att.filename}
                      loading="lazy"
                      decoding="async"
                      className="w-6 h-6 rounded-md object-cover border border-[#DFD9CE] shrink-0"
                    />
                  ) : (
                    <span className="w-6 h-6 rounded-md bg-white border border-[#E2DDD2] flex items-center justify-center shrink-0">
                      <FileText className="w-3.5 h-3.5 text-[#8A5A2B]" />
                    </span>
                  )}
                  <span className="truncate font-medium">{att.filename}</span>
                  {onRemoveAttachment && (
                    <button
                      type="button"
                      onClick={() => onRemoveAttachment(att.attachmentId)}
                      aria-label={lang === 'nl' ? 'Verwijder bijlage' : 'Remove attachment'}
                      className="inline-flex h-10 w-10 items-center justify-center rounded-full text-[#847D72] hover:text-[#1C1A17] hover:bg-[#E7E3D9] shrink-0"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ))}
              {uploadingAttachment && (
                <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-[#F5F3ED] border border-[#E4DFD4] text-[12px] text-[#6B655C]">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#B8633C]" />
                  <span>{lang === 'nl' ? 'Uploaden…' : 'Uploading…'}</span>
                </div>
              )}
            </div>
          )}

          <textarea
            ref={elRef}
            rows={1}
            value={value}
            onChange={handleChange}
            onCompositionStart={() => {
              compositionGenerationRef.current = submitGenerationRef.current;
            }}
            onCompositionEnd={handleCompositionEnd}
            onKeyDown={handleKeyDown}
            placeholder={
              voicePhase === 'listening'
                ? lang === 'nl'
                  ? 'Luisteren… spreek je vraag in'
                  : 'Listening… speak your question'
                : lang === 'nl'
                  ? `Stel ${archivistName} een vraag…`
                  : `Ask ${archivistName} a question…`
            }
            aria-label={
              lang === 'nl'
                ? `Stel ${archivistName} een vraag`
                : `Ask ${archivistName} a question`
            }
            className="block w-full px-2 resize-none bg-transparent text-[16px] sm:text-[15px] text-[#1C1A17] placeholder:text-[#948E83] focus:outline-none leading-[1.5] min-h-[26px]"
            style={{ maxHeight: `${MAX_TEXTAREA_HEIGHT}px` }}
          />

          {/* Bottom bar: + | model and effort | microphone, voice, send */}
          <div className="flex items-center gap-1 pt-1.5">
            {addOptions.length > 0 && (
              <button
                type="button"
                onClick={() => toggleMenu('add')}
                aria-haspopup="menu"
                aria-expanded={openMenu === 'add'}
                title={lang === 'nl' ? 'Toevoegen' : 'Add'}
                aria-label={
                  lang === 'nl'
                    ? 'Foto, document of correctie toevoegen'
                    : 'Add a photo, document or correction'
                }
                className={`${ROUND_BUTTON} border border-[#DED9CE] text-[#3A352E] hover:bg-[#F3F1EB] ${
                  openMenu === 'add' ? 'bg-[#EFECE4]' : 'bg-[#FAF9F5]'
                }`}
              >
                <Plus
                  className={`h-5 w-5 transition-transform ${openMenu === 'add' ? 'rotate-45' : ''}`}
                />
              </button>
            )}

            {activeModel && (
              <button
                type="button"
                onClick={() => toggleMenu('model')}
                aria-haspopup="dialog"
                aria-expanded={openMenu === 'model'}
                aria-label={`${lang === 'nl' ? 'Model en denkkracht' : 'Model and effort'}: ${
                  activeModel.label
                }${effortLabel ? `, ${effortLabel}` : ''}`}
                className={`flex h-10 min-w-0 items-center gap-1 rounded-full px-2.5 text-[12px] font-medium whitespace-nowrap transition-colors ${
                  openMenu === 'model'
                    ? 'bg-[#EFECE4] text-[#1C1A17]'
                    : 'text-[#5C564C] hover:bg-[#F3F1EB] hover:text-[#1C1A17]'
                }`}
              >
                <span className="truncate">{activeModel.label}</span>
                {effortLabel && <span className="shrink-0 text-[#847D72]">· {effortLabel}</span>}
                <ChevronDown
                  className={`h-3 w-3 shrink-0 text-[#8E877C] transition-transform ${
                    openMenu === 'model' ? 'rotate-180' : ''
                  }`}
                />
              </button>
            )}

            {activePersonName && (
              <span
                title={activePersonName}
                className="hidden max-w-[140px] items-center gap-1 rounded-lg bg-[#F5F3ED] px-2 py-1 text-[11px] text-[#6E685F] lg:inline-flex"
              >
                <User className="h-3 w-3 shrink-0 text-[#1F514C]" />
                <span className="truncate">{activePersonName}</span>
              </span>
            )}

            <div className="ml-auto flex shrink-0 items-center gap-1">
              {loading && onStop ? (
                <button
                  type="button"
                  onClick={onStop}
                  aria-label={lang === 'nl' ? 'Stop antwoord' : 'Stop generating'}
                  className={`${ROUND_BUTTON} bg-[#1C1A17] text-[#FAF9F5] shadow-xs hover:bg-[#322E29]`}
                >
                  <Square className="h-3 w-3 fill-current" />
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={onToggleDictation}
                    aria-pressed={voicePhase === 'listening'}
                    title={
                      voicePhase === 'listening'
                        ? lang === 'nl'
                          ? 'Stop dicteren'
                          : 'Stop dictation'
                        : lang === 'nl'
                          ? 'Dicteren'
                          : 'Dictate'
                    }
                    aria-label={
                      voicePhase === 'listening'
                        ? lang === 'nl'
                          ? 'Stop dicteren'
                          : 'Stop dictation'
                        : lang === 'nl'
                          ? 'Vraag dicteren'
                          : 'Dictate question'
                    }
                    className={
                      voicePhase === 'listening'
                        ? `${ROUND_BUTTON} animate-pulse bg-[#D96B3B] text-white`
                        : voicePhase === 'transcribing'
                          ? `${ROUND_BUTTON} bg-[#1F514C]/12 text-[#1F514C]`
                          : GHOST_BUTTON
                    }
                  >
                    {voicePhase === 'transcribing' ? (
                      <Loader2 className="h-[18px] w-[18px] animate-spin" />
                    ) : voicePhase === 'listening' ? (
                      <MicOff className="h-[18px] w-[18px]" />
                    ) : (
                      <Mic className="h-[18px] w-[18px]" />
                    )}
                  </button>

                  {/* Prominent while the field is empty; next to Send it steps back, and on phones it makes room */}
                  <button
                    type="button"
                    onClick={onStartVoiceMode}
                    title={
                      lang === 'nl'
                        ? `Live spraakgesprek met ${archivistName}`
                        : `Live voice conversation with ${archivistName}`
                    }
                    aria-label={lang === 'nl' ? 'Live spraakgesprek' : 'Live voice conversation'}
                    className={
                      hasContent || uploadingAttachment
                        ? `${GHOST_BUTTON} max-sm:hidden`
                        : `${ROUND_BUTTON} bg-[#1B433B] text-[#FAF9F5] shadow-xs hover:bg-[#143530]`
                    }
                  >
                    <AudioLines className="h-[18px] w-[18px]" />
                  </button>

                  {(hasContent || uploadingAttachment) && (
                    <button
                      type="button"
                      disabled={!canSend}
                      onClick={submit}
                      aria-label={lang === 'nl' ? 'Verstuur vraag' : 'Send question'}
                      className={`${ROUND_BUTTON} bg-[#B8633C] text-white shadow-xs hover:bg-[#A35430] disabled:bg-[#E5E0D6] disabled:text-[#A59E92]`}
                    >
                      <ArrowUp className="h-[18px] w-[18px] stroke-[2.25]" />
                    </button>
                  )}
                </>
              )}
            </div>
          </div>

          {onPickFiles && (
            <>
              <input
                ref={imageInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={pickFiles}
              />
              <input
                ref={documentInputRef}
                type="file"
                accept="application/pdf"
                className="hidden"
                onChange={pickFiles}
              />
            </>
          )}

          {openMenu === 'add' && (
            <div
              role="menu"
              aria-label={lang === 'nl' ? 'Toevoegen' : 'Add'}
              className={`${POPOVER} sm:w-[300px]`}
            >
              {addOptions.map(({ id, Icon, label, hint, run }) => (
                <button
                  key={id}
                  type="button"
                  role="menuitem"
                  disabled={id !== 'correction' && (uploadingAttachment || loading)}
                  onClick={() => {
                    setOpenMenu(null);
                    run();
                  }}
                  className="flex min-h-[52px] w-full items-center gap-3 rounded-xl px-2.5 py-1.5 text-left transition-colors hover:bg-[#F1EEE6] disabled:opacity-45"
                >
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#E6E2D8] bg-white text-[#1B433B]">
                    <Icon className="h-4 w-4" />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-[14px] font-medium leading-snug text-[#1C1A17]">
                      {label}
                    </span>
                    <span className="block text-[12px] leading-snug text-[#7D776D]">{hint}</span>
                  </span>
                </button>
              ))}
            </div>
          )}

          {openMenu === 'model' && activeModel && (
            <div
              role="dialog"
              aria-label={lang === 'nl' ? 'Model en denkkracht' : 'Model and effort'}
              className={`${POPOVER} sm:w-[320px]`}
            >
              <div role="radiogroup" aria-label="Model" className="space-y-0.5">
                {models.map((opt) => {
                  const isSelected = opt.id === activeModel.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      role="radio"
                      aria-checked={isSelected}
                      disabled={!opt.available}
                      onClick={() => onSelectModel(opt.id)}
                      className={`flex min-h-11 w-full items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-55 ${
                        isSelected ? 'bg-[#EFECE4]' : 'enabled:hover:bg-[#F3F1EB]'
                      }`}
                    >
                      <span className="min-w-0">
                        <span className="flex items-center gap-1.5 text-[14px] font-medium leading-snug text-[#1C1A17]">
                          <span className="truncate">{opt.label}</span>
                          {!opt.available && (
                            <span className="inline-flex shrink-0 items-center gap-0.5 rounded-md bg-[#F3F0E9] px-1.5 py-0.5 text-[11px] text-[#847D72]">
                              <Lock className="h-2.5 w-2.5" />
                              {lang === 'nl' ? 'API-sleutel' : 'API key'}
                            </span>
                          )}
                        </span>
                        <span className="block text-[12px] leading-snug text-[#7D776D]">
                          {lang === 'nl' ? opt.descriptionNl : opt.descriptionEn}
                        </span>
                      </span>
                      {isSelected && <Check className="h-4 w-4 shrink-0 text-[#B8633C]" />}
                    </button>
                  );
                })}
              </div>

              {effortLabel && (
                <div className="mt-1.5 border-t border-[#E6E2D8] px-1 pb-1 pt-2">
                  <div className="flex items-baseline justify-between gap-2 px-1.5 pb-1.5">
                    <span className="text-[12px] font-medium text-[#3A352E]">
                      {lang === 'nl' ? 'Denkkracht' : 'Effort'}
                    </span>
                    <span className="truncate text-[11px] text-[#847D72]">
                      {effortHint[reasoningEffort]}
                    </span>
                  </div>
                  <div
                    role="radiogroup"
                    aria-label={lang === 'nl' ? 'Denkkracht' : 'Effort'}
                    className="flex gap-1 rounded-xl bg-[#EFECE4] p-1"
                  >
                    {reasoningLevels.map((lvl) => {
                      const isSelected = lvl.id === reasoningEffort;
                      return (
                        <button
                          key={lvl.id}
                          type="button"
                          role="radio"
                          aria-checked={isSelected}
                          onClick={() => {
                            onSelectReasoning(lvl.id);
                            setOpenMenu(null);
                          }}
                          className={`h-10 min-w-0 flex-1 truncate rounded-lg px-1 text-[12px] font-medium transition-colors ${
                            isSelected
                              ? 'bg-white text-[#1C1A17] shadow-xs'
                              : 'text-[#6B655C] hover:text-[#1C1A17]'
                          }`}
                        >
                          {lang === 'nl' ? lvl.labelNl : lvl.labelEn}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowUp,
  AudioLines,
  Check,
  ChevronDown,
  FileText,
  Loader2,
  Lock,
  Mic,
  MicOff,
  Paperclip,
  SlidersHorizontal,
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
}

const MAX_TEXTAREA_HEIGHT = 200;

export const AutoGrowComposer: React.FC<AutoGrowComposerProps> = ({
  value,
  onChange,
  onSend,
  onStop,
  loading,
  lang,
  archivistName,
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
}) => {
  const internalRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const elRef = textareaRef ?? internalRef;
  const menuContainerRef = useRef<HTMLDivElement | null>(null);
  const [openMenu, setOpenMenu] = useState<'model' | 'reasoning' | null>(null);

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
    el.style.height = `${Math.max(nextHeight, 26)}px`;
    el.style.overflowY = el.scrollHeight > MAX_TEXTAREA_HEIGHT ? 'auto' : 'hidden';
  }, [value, elRef]);

  // Close popovers on outside click or Escape
  useEffect(() => {
    if (!openMenu) return;
    const onPointerDown = (e: MouseEvent) => {
      if (menuContainerRef.current && !menuContainerRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenu(null);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [openMenu]);

  const canSend =
    !loading && !uploadingAttachment && (Boolean(value.trim()) || attachments.length > 0);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (canSend) {
        onSend();
      }
    }
  };

  return (
    <div className="px-3 sm:px-5 pt-2 pb-[max(0.85rem,env(safe-area-inset-bottom))] bg-gradient-to-t from-[#FAF9F5] via-[#FAF9F5] to-[#FAF9F5]/80 shrink-0">
      <div className="max-w-[680px] mx-auto">
        {(voiceError || attachmentError) && (
          <div className="mb-2 px-3 py-1.5 rounded-xl bg-[#FDF1EE] border border-[#F3C9BE] text-[12px] text-[#9A3412] flex items-center justify-between gap-2">
            <span>{attachmentError || voiceError}</span>
            <button
              type="button"
              onClick={() => {
                if (attachmentError) onClearAttachmentError?.();
                else onClearVoiceError();
              }}
              aria-label={lang === 'nl' ? 'Sluit melding' : 'Dismiss'}
              className="p-0.5 rounded hover:bg-[#F7DFD8]"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Claude.ai-style rounded composer card */}
        <div className="rounded-[22px] bg-white border border-[#DED9CE] shadow-[0_2px_12px_rgba(28,25,20,0.06)] focus-within:border-[#B9B1A2] focus-within:shadow-[0_4px_18px_rgba(28,25,20,0.09)] transition-all px-3.5 pt-3 pb-2">
          {/* Pending Attachment Preview Chips */}
          {(attachments.length > 0 || uploadingAttachment) && (
            <div className="flex flex-wrap items-center gap-1.5 pb-2.5 mb-1.5 border-b border-[#F3F0E9]">
              {attachments.map((att) => (
                <div
                  key={att.attachmentId}
                  className="inline-flex items-center gap-1.5 pl-1.5 pr-2 py-1 rounded-xl bg-[#F5F3ED] border border-[#E4DFD4] text-[12px] text-[#2B2723] max-w-[220px]"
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
                      className="p-0.5 rounded-full text-[#847D72] hover:text-[#1C1A17] hover:bg-[#E7E3D9] shrink-0"
                    >
                      <X className="w-3 h-3" />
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
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={
              voicePhase === 'listening'
                ? lang === 'nl'
                  ? 'Luisteren… spreek je vraag in'
                  : 'Listening… speak your question'
                : lang === 'nl'
                  ? (archivistName ? `Stel ${archivistName} een vraag…` : 'Stel de archivaris een vraag…')
                  : (archivistName ? `Ask ${archivistName} a question…` : 'Ask the archivist a question…')
            }
            aria-label={
              lang === 'nl'
                ? (archivistName ? `Stel ${archivistName} een vraag` : 'Stel de archivaris een vraag')
                : (archivistName ? `Ask ${archivistName} a question` : 'Ask the archivist a question')
            }
            className="w-full resize-none bg-transparent text-[16px] sm:text-[15px] text-[#1C1A17] placeholder:text-[#948E83] focus:outline-none leading-[1.5] min-h-[26px]"
            style={{ maxHeight: `${MAX_TEXTAREA_HEIGHT}px` }}
          />

          {/* Bottom bar anchored inside the composer card */}
          <div className="flex items-center justify-between gap-1.5 pt-2 mt-1 border-t border-[#F3F0E9]">
            {/* Left controls: Attach + Dictate + Voice Mode + optional active person */}
            <div className="flex items-center gap-0.5 shrink-0 md:shrink md:min-w-0">
              {onPickFiles && (
                <>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp,application/pdf,.txt,.md,text/plain,text/markdown"
                    className="hidden"
                    onChange={(e) => {
                      if (e.target.files && e.target.files.length > 0) {
                        onPickFiles(e.target.files);
                        e.target.value = '';
                      }
                    }}
                  />
                  <button
                    type="button"
                    disabled={uploadingAttachment || loading}
                    onClick={() => fileInputRef.current?.click()}
                    title={
                      lang === 'nl'
                        ? 'Bijlage toevoegen (foto, PDF of tekst)'
                        : 'Attach file (photo, PDF or text)'
                    }
                    aria-label={lang === 'nl' ? 'Bijlage toevoegen' : 'Attach file'}
                    className="inline-flex items-center justify-center gap-1.5 h-10 w-10 md:h-auto md:w-auto md:px-2 md:py-1.5 rounded-xl text-[12px] font-medium text-[#6B655C] hover:bg-[#F3F1EB] hover:text-[#1C1A17] disabled:opacity-45 transition-colors shrink-0"
                  >
                    <Paperclip className="w-4 h-4 md:w-3.5 md:h-3.5" />
                  </button>
                </>
              )}

              <button
                type="button"
                onClick={onToggleDictation}
                title={
                  voicePhase === 'listening'
                    ? lang === 'nl'
                      ? 'Stop inspreken'
                      : 'Stop dictation'
                    : lang === 'nl'
                      ? 'Spreek vraag in'
                      : 'Dictate question'
                }
                aria-label={lang === 'nl' ? 'Microfoon' : 'Microphone'}
                className={`inline-flex items-center justify-center gap-1.5 h-10 w-10 md:h-auto md:w-auto md:px-2 md:py-1.5 rounded-xl text-[12px] font-medium transition-colors shrink-0 ${
                  voicePhase === 'listening'
                    ? 'bg-[#D96B3B] text-white animate-pulse'
                    : voicePhase === 'transcribing'
                      ? 'bg-[#1F514C]/12 text-[#1F514C]'
                      : 'text-[#6B655C] hover:bg-[#F3F1EB] hover:text-[#1C1A17]'
                }`}
              >
                {voicePhase === 'transcribing' ? (
                  <Loader2 className="w-4 h-4 md:w-3.5 md:h-3.5 animate-spin" />
                ) : voicePhase === 'listening' ? (
                  <MicOff className="w-4 h-4 md:w-3.5 md:h-3.5" />
                ) : (
                  <Mic className="w-4 h-4 md:w-3.5 md:h-3.5" />
                )}
                <span className="hidden md:inline">
                  {voicePhase === 'listening'
                    ? lang === 'nl'
                      ? 'Luistert…'
                      : 'Listening…'
                    : lang === 'nl'
                      ? 'Dicteer'
                      : 'Dictate'}
                </span>
              </button>

              <button
                type="button"
                onClick={onStartVoiceMode}
                title={
                  lang === 'nl'
                    ? (archivistName ? `Spraakgesprek met ${archivistName} (Gemini)` : 'Spraakgesprek met de archivaris (Gemini)')
                    : (archivistName ? `Voice conversation with ${archivistName} (Gemini)` : 'Voice conversation with the archivist (Gemini)')
                }
                aria-label={lang === 'nl' ? 'Spraakgesprek' : 'Voice mode'}
                className="hidden sm:inline-flex items-center justify-center gap-1.5 h-9 w-9 md:h-auto md:w-auto md:px-2 md:py-1.5 rounded-xl text-[12px] font-medium text-[#6B655C] hover:bg-[#F3F1EB] hover:text-[#1C1A17] transition-colors shrink-0"
              >
                <AudioLines className="w-4 h-4 md:w-3.5 md:h-3.5" />
                <span className="hidden md:inline">
                  {lang === 'nl' ? 'Spraak' : 'Voice'}
                </span>
              </button>

              {activePersonName && (
                <span
                  title={activePersonName}
                  className="hidden lg:inline-flex items-center gap-1 ml-1 px-2 py-1 rounded-lg bg-[#F5F3ED] text-[11px] text-[#6E685F] truncate max-w-[140px]"
                >
                  <User className="w-3 h-3 text-[#1F514C] shrink-0" />
                  <span className="truncate">{activePersonName}</span>
                </span>
              )}
            </div>

            {/* Right controls: Claude.ai Model + Reasoning Effort pickers + Send/Stop */}
            <div ref={menuContainerRef} className="relative flex items-center gap-0.5 sm:gap-1 min-w-0 md:shrink-0">
              {/* Model Selector */}
              {activeModel && (
                /* Phones: menus anchor to the whole control group so they stay inside the viewport */
                <div className="static min-w-0 sm:relative">
                  <button
                    type="button"
                    onClick={() => setOpenMenu((cur) => (cur === 'model' ? null : 'model'))}
                    aria-haspopup="listbox"
                    aria-expanded={openMenu === 'model'}
                    aria-label={lang === 'nl' ? 'Kies AI-model' : 'Choose AI model'}
                    className={`flex items-center gap-1 h-10 sm:h-9 md:h-auto px-1.5 sm:px-2 md:py-1.5 rounded-xl text-[12px] font-medium transition-colors max-w-full sm:max-w-[155px] ${
                      openMenu === 'model'
                        ? 'bg-[#EFECE4] text-[#1C1A17]'
                        : 'text-[#5C564C] hover:bg-[#F3F1EB] hover:text-[#1C1A17]'
                    }`}
                  >
                    <span className="truncate">{activeModel.label}</span>
                    <ChevronDown
                      className={`w-3 h-3 text-[#8E877C] shrink-0 transition-transform ${
                        openMenu === 'model' ? 'rotate-180' : ''
                      }`}
                    />
                  </button>

                  {openMenu === 'model' && (
                    <div
                      role="listbox"
                      aria-label={lang === 'nl' ? 'Beschikbare modellen' : 'Available models'}
                      className="absolute bottom-full right-0 mb-2 w-[268px] max-w-[calc(100vw-56px)] max-h-[min(55dvh,420px)] overflow-y-auto rounded-2xl bg-white border border-[#E2DDD2] shadow-[0_12px_36px_rgba(24,20,16,0.16)] p-1.5 z-30"
                    >
                      <div className="px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-[#8C867B]">
                        {lang === 'nl' ? 'Model' : 'Model'}
                      </div>
                      <div className="space-y-0.5">
                        {models.map((opt) => {
                          const isSelected = opt.id === activeModel.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              role="option"
                              aria-selected={isSelected}
                              disabled={!opt.available}
                              onClick={() => {
                                if (!opt.available) return;
                                onSelectModel(opt.id);
                                setOpenMenu(null);
                              }}
                              className={`w-full text-left px-2.5 py-2 rounded-xl transition-colors flex items-start justify-between gap-2 ${
                                !opt.available
                                  ? 'opacity-55 cursor-not-allowed'
                                  : isSelected
                                    ? 'bg-[#F3F1EB] text-[#151310]'
                                    : 'hover:bg-[#FAF9F5] text-[#2B2723]'
                              }`}
                            >
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <span className="text-[12px] font-medium truncate">
                                    {opt.label}
                                  </span>
                                  {!opt.available && (
                                    <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-[#F3F0E9] text-[11px] text-[#847D72]">
                                      <Lock className="w-2.5 h-2.5" />
                                      <span>{lang === 'nl' ? 'API-sleutel' : 'API key'}</span>
                                    </span>
                                  )}
                                </div>
                                <div className="text-[11px] text-[#7D776D] leading-snug mt-0.5">
                                  {lang === 'nl' ? opt.descriptionNl : opt.descriptionEn}
                                </div>
                              </div>
                              {isSelected && (
                                <Check className="w-3.5 h-3.5 text-[#B8633C] shrink-0 mt-0.5" />
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Reasoning Effort Selector */}
              {activeModel?.supportsReasoning !== false && activeReasoning && (
                <div className="static shrink-0 sm:relative">
                  <button
                    type="button"
                    onClick={() =>
                      setOpenMenu((cur) => (cur === 'reasoning' ? null : 'reasoning'))
                    }
                    aria-haspopup="listbox"
                    aria-expanded={openMenu === 'reasoning'}
                    aria-label={lang === 'nl' ? 'Redeneersterkte' : 'Reasoning strength'}
                    title={lang === 'nl' ? 'Redeneersterkte' : 'Reasoning strength'}
                    className={`flex items-center gap-1 h-10 sm:h-9 md:h-auto px-1.5 sm:px-2 md:py-1.5 rounded-xl text-[12px] font-medium whitespace-nowrap transition-colors ${
                      openMenu === 'reasoning'
                        ? 'bg-[#EFECE4] text-[#1C1A17]'
                        : 'text-[#6B655C] hover:bg-[#F3F1EB] hover:text-[#1C1A17]'
                    }`}
                  >
                    <SlidersHorizontal className="w-3 h-3 text-[#8E877C] shrink-0 hidden sm:inline" />
                    <span>{lang === 'nl' ? activeReasoning.labelNl : activeReasoning.labelEn}</span>
                    <ChevronDown
                      className={`w-3 h-3 text-[#8E877C] shrink-0 transition-transform ${
                        openMenu === 'reasoning' ? 'rotate-180' : ''
                      }`}
                    />
                  </button>

                  {openMenu === 'reasoning' && (
                    <div
                      role="listbox"
                      aria-label={lang === 'nl' ? 'Redeneersterkte' : 'Reasoning strength'}
                      className="absolute bottom-full right-0 mb-2 w-[188px] rounded-2xl bg-white border border-[#E2DDD2] shadow-[0_12px_36px_rgba(24,20,16,0.16)] p-1.5 z-30"
                    >
                      <div className="px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-[#8C867B]">
                        {lang === 'nl' ? 'Redeneersterkte' : 'Reasoning'}
                      </div>
                      <div className="space-y-0.5">
                        {reasoningLevels.map((lvl) => {
                          const isSelected = lvl.id === reasoningEffort;
                          const hint =
                            lvl.id === 'low'
                              ? lang === 'nl'
                                ? 'Snel & direct'
                                : 'Fast & concise'
                              : lvl.id === 'high'
                                ? lang === 'nl'
                                  ? 'Diep archiefonderzoek'
                                  : 'Deep archival analysis'
                                : lang === 'nl'
                                  ? 'Gebalanceerd'
                                  : 'Balanced';
                          return (
                            <button
                              key={lvl.id}
                              type="button"
                              role="option"
                              aria-selected={isSelected}
                              onClick={() => {
                                onSelectReasoning(lvl.id);
                                setOpenMenu(null);
                              }}
                              className={`w-full text-left px-2.5 py-1.5 rounded-xl transition-colors flex items-center justify-between gap-2 ${
                                isSelected
                                  ? 'bg-[#F3F1EB] text-[#151310]'
                                  : 'hover:bg-[#FAF9F5] text-[#2B2723]'
                              }`}
                            >
                              <div>
                                <div className="text-[12px] font-medium">
                                  {lang === 'nl' ? lvl.labelNl : lvl.labelEn}
                                </div>
                                <div className="text-[11px] text-[#847D72]">{hint}</div>
                              </div>
                              {isSelected && (
                                <Check className="w-3.5 h-3.5 text-[#B8633C] shrink-0" />
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Send / Stop button */}
              {loading && onStop ? (
                <button
                  type="button"
                  onClick={onStop}
                  aria-label={lang === 'nl' ? 'Stop antwoord' : 'Stop generating'}
                  className="ml-0.5 w-10 h-10 md:w-8 md:h-8 rounded-full bg-[#1C1A17] hover:bg-[#322E29] text-[#FAF9F5] flex items-center justify-center transition-colors shadow-xs shrink-0"
                >
                  <Square className="w-3 h-3 fill-current" />
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!canSend}
                  onClick={onSend}
                  aria-label={lang === 'nl' ? 'Verstuur vraag' : 'Send question'}
                  className="ml-0.5 w-10 h-10 md:w-8 md:h-8 rounded-full bg-[#B8633C] hover:bg-[#A35430] disabled:bg-[#E5E0D6] disabled:text-[#A59E92] text-white flex items-center justify-center transition-colors shadow-xs shrink-0"
                >
                  <ArrowUp className="w-4 h-4 stroke-[2.25]" />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

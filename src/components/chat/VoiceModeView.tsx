import { getArchivistName, useArchiveConfig } from '../../utils/archiveConfig';
import React from 'react';
import {
  CheckCircle2,
  Hand,
  Loader2,
  Mic,
  MicOff,
  PhoneOff,
  RotateCcw,
  Sparkles,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { citationToPreviewTarget, HoverPreviewCard } from './HoverPreviewCard';
import { openCitationTarget } from './markdown';
import {
  ArchiveLookupContext,
  ChatNavigationHandlers,
  ArchivistCitation,
} from './types';
import { RealtimeToolStatus, RealtimeVoicePhase } from './useRealtimeVoice';

interface VoiceModeViewProps {
  lang: 'nl' | 'en';
  archivistName?: string;
  archivistAvatar?: string;
  phase: RealtimeVoicePhase;
  micMuted: boolean;
  speakerMuted: boolean;
  userTranscript: string;
  assistantTranscript: string;
  activeToolStatus: RealtimeToolStatus | null;
  liveCitations: ArchivistCitation[];
  error: string | null;
  micLevel: number;
  speakerLevel: number;
  modelLabel: string;
  nav: ChatNavigationHandlers;
  archive?: ArchiveLookupContext;
  onToggleMicMute: () => void;
  onToggleSpeakerMute: () => void;
  onInterrupt: () => void;
  onReconnect: () => void;
  onEndVoice: () => void;
}

export const VoiceModeView: React.FC<VoiceModeViewProps> = ({
  lang,
  archivistName: archivistNameProp,
  archivistAvatar: archivistAvatarProp,
  phase,
  micMuted,
  speakerMuted,
  userTranscript,
  assistantTranscript,
  activeToolStatus,
  liveCitations,
  error,
  micLevel,
  speakerLevel,
  modelLabel,
  nav,
  archive,
  onToggleMicMute,
  onToggleSpeakerMute,
  onInterrupt,
  onReconnect,
  onEndVoice,
}) => {
  const { site } = useArchiveConfig();
  const archivistName = archivistNameProp || getArchivistName(site, lang);
  const archivistAvatar = archivistAvatarProp || site.archivist.avatarUrl || '/archivist-avatar.svg';
  // Smooth reactive ring scale driven by live RMS amplitude
  const activeLevel = phase === 'speaking' ? speakerLevel : phase === 'listening' ? micLevel : 0;
  const outerScale = 1 + Math.min(0.28, activeLevel * 0.35);
  const innerScale = 1 + Math.min(0.14, activeLevel * 0.18);

  const statusText =
    phase === 'connecting'
      ? lang === 'nl'
        ? 'Verbinden met live spraak…'
        : 'Connecting to live voice…'
      : phase === 'thinking'
        ? activeToolStatus?.label ||
          (lang === 'nl' ? `${archivistName} kijkt in het archief…` : `${archivistName} is checking the archive…`)
        : phase === 'speaking'
          ? lang === 'nl'
            ? `${archivistName} spreekt…`
            : `${archivistName} is speaking…`
          : phase === 'listening'
            ? micMuted
              ? lang === 'nl'
                ? 'Microfoon gedempt'
                : 'Microphone muted'
              : lang === 'nl'
                ? `${archivistName} luistert live…`
                : `${archivistName} is listening live…`
            : phase === 'error'
              ? lang === 'nl'
                ? 'Verbinding onderbroken'
                : 'Connection interrupted'
              : lang === 'nl'
                ? 'Klaar om te praten'
                : 'Ready to talk';

  // Secondary hint: dropped on phones, where the Interrupt button already says it
  const statusHint =
    phase === 'speaking'
      ? lang === 'nl'
        ? '(spreek om te onderbreken)'
        : '(speak to interrupt)'
      : '';
  const speakerLabel = speakerMuted
    ? lang === 'nl'
      ? 'Gedempt'
      : 'Muted'
    : lang === 'nl'
      ? 'Geluid aan'
      : 'Audio on';

  const safeCitations = liveCitations ?? [];

  return (
    <div className="flex-1 flex flex-col items-center justify-between px-4 sm:px-5 py-4 sm:py-6 bg-gradient-to-b from-[#FAF9F5] via-[#F5F2EA] to-[#EFEAE0] overflow-y-auto">
      {/* Top Status Bar */}
      <div className="w-full max-w-[560px] flex items-center justify-between gap-2 text-[12px] text-[#6B655C]">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="inline-flex items-center gap-2 min-w-0 px-3 py-1 rounded-full bg-white/90 border border-[#E5DFD3]">
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                phase === 'connecting'
                  ? 'bg-[#B8633C] animate-pulse'
                  : phase === 'listening' && !micMuted
                    ? 'bg-[#3FA378] animate-pulse'
                    : phase === 'thinking'
                      ? 'bg-[#1F514C] animate-pulse'
                      : phase === 'speaking'
                        ? 'bg-[#B8633C] animate-ping'
                        : phase === 'error'
                          ? 'bg-[#B43D24]'
                          : 'bg-[#9E9689]'
              }`}
            />
            <span title={statusText} className="truncate max-w-[290px]">
              {statusText}
              {statusHint && <span className="hidden sm:inline"> {statusHint}</span>}
            </span>
          </span>

          <span
            title={
              lang === 'nl'
                ? 'Realtime spraakgesprek via Gemini Live'
                : 'Real-time voice conversation via Gemini Live'
            }
            className="hidden sm:inline-flex items-center gap-1 shrink-0 whitespace-nowrap px-2.5 py-1 rounded-full bg-white/75 border border-[#E5DFD3] text-[11px] text-[#5C564C]"
          >
            <Sparkles className="w-3 h-3 text-[#1F514C] shrink-0" />
            <span>{modelLabel}</span>
          </span>
        </div>

        <button
          type="button"
          onClick={onToggleSpeakerMute}
          title={speakerLabel}
          aria-label={speakerLabel}
          className="inline-flex items-center justify-center gap-1.5 shrink-0 whitespace-nowrap h-10 w-10 sm:h-auto sm:w-auto sm:px-3 sm:py-1 rounded-full bg-white/90 hover:bg-white border border-[#E5DFD3] text-[#4C473F] transition-colors"
        >
          {speakerMuted ? (
            <VolumeX className="w-3.5 h-3.5 text-[#B43D24]" />
          ) : (
            <Volume2 className="w-3.5 h-3.5 text-[#1F514C]" />
          )}
          <span className="hidden sm:inline">{speakerLabel}</span>
        </button>
      </div>

      {/* Live Reactive Portrait Orb + Captions */}
      <div className="flex flex-col items-center my-5 w-full max-w-[520px]">
        <div className="relative flex items-center justify-center h-44 w-44">
          <div
            style={{ transform: `scale(${outerScale})` }}
            className={`absolute w-40 h-40 rounded-full transition-transform duration-100 ${
              phase === 'speaking'
                ? 'bg-[#B8633C]/18'
                : phase === 'listening' && !micMuted
                  ? 'bg-[#1F514C]/16'
                  : phase === 'thinking' || phase === 'connecting'
                    ? 'bg-[#DFC097]/28 animate-pulse'
                    : 'bg-[#DFC097]/10'
            }`}
          />
          <div
            style={{ transform: `scale(${innerScale})` }}
            className={`absolute w-32 h-32 rounded-full border-2 transition-transform duration-100 ${
              phase === 'speaking'
                ? 'border-[#B8633C]/55'
                : phase === 'listening' && !micMuted
                  ? 'border-[#1F514C]/50'
                  : 'border-[#DFC097]/45'
            }`}
          />
          <img
            src={archivistAvatar}
            alt={archivistName}
            decoding="async"
            className="relative w-26 h-26 rounded-full object-cover shadow-[0_12px_32px_rgba(27,25,23,0.2)] ring-4 ring-white"
          />
        </div>

        {/* Live Archive Tool Pill + Fading Captions */}
        <div className="mt-4 w-full text-center space-y-2.5 min-h-[96px]">
          {activeToolStatus && (
            <div className="flex justify-center">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/95 border border-[#E4DDD0] text-[12px] text-[#3A352E] shadow-2xs">
                {activeToolStatus.status === 'running' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#B8633C] shrink-0" />
                ) : (
                  <CheckCircle2 className="w-3.5 h-3.5 text-[#1F514C] shrink-0" />
                )}
                <span>{activeToolStatus.label}</span>
              </span>
            </div>
          )}

          {userTranscript && (
            <p className="text-[14px] text-[#5C564C] bg-[#F1EFE9]/90 rounded-2xl px-4 py-2 border border-[#E6DFD2] inline-block max-w-full">
              “{userTranscript}”
            </p>
          )}

          {assistantTranscript && (
            <div className="font-serif-editorial text-[15px] leading-relaxed text-[#1C1A17] bg-white/90 rounded-2xl px-4 py-3 border border-[#E6DFD2] max-h-40 overflow-y-auto text-left">
              {assistantTranscript}
            </div>
          )}

          {safeCitations.length > 0 && (
            <div className="flex flex-wrap justify-center gap-1.5 pt-1">
              {safeCitations.slice(0, 5).map((cit) => (
                <HoverPreviewCard
                  key={`${cit.index}-${cit.id || cit.title}`}
                  target={citationToPreviewTarget(cit)}
                  archive={archive}
                  lang={lang}
                  onActivate={() => openCitationTarget(cit, nav)}
                >
                  <button
                    type="button"
                    onClick={() => openCitationTarget(cit, nav)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white/90 hover:bg-white border border-[#E3DDD1] text-[12px] text-[#2B2723] transition-colors"
                  >
                    <span className="font-semibold text-[#1F514C]">[{cit.index}]</span>
                    <span className="truncate max-w-[160px]">{cit.title}</span>
                  </button>
                </HoverPreviewCard>
              ))}
            </div>
          )}

          {error && (
            <p className="text-[12px] text-[#9A3412] bg-[#FDF1EE] border border-[#F3C9BE] rounded-xl px-3.5 py-2">
              {error}
            </p>
          )}
        </div>
      </div>

      {/* Bottom Hands-Free Controls */}
      <div className="flex items-center justify-center gap-2 sm:gap-3 pt-2 pb-[env(safe-area-inset-bottom)] whitespace-nowrap">
        {phase === 'error' || phase === 'idle' ? (
          <button
            type="button"
            onClick={onReconnect}
            className="flex items-center gap-2 px-6 py-3 rounded-full bg-[#1F514C] hover:bg-[#163D39] text-white font-semibold text-[14px] shadow-md transition-all"
          >
            <RotateCcw className="w-4 h-4" />
            <span>{lang === 'nl' ? 'Opnieuw verbinden' : 'Reconnect'}</span>
          </button>
        ) : phase === 'connecting' ? (
          <button
            type="button"
            disabled
            aria-busy="true"
            className="flex items-center gap-2 px-5 py-3 rounded-full bg-[#E8E3D9] text-[#5C564C] font-semibold text-[14px] cursor-wait transition-all"
          >
            <Loader2 className="w-4 h-4 animate-spin text-[#B8633C]" />
            <span>{lang === 'nl' ? 'Verbinden…' : 'Connecting…'}</span>
          </button>
        ) : (
          <>
            <button
              type="button"
              onClick={onToggleMicMute}
              title={
                micMuted
                  ? lang === 'nl'
                    ? 'Microfoon aanzetten'
                    : 'Unmute microphone'
                  : lang === 'nl'
                    ? 'Microfoon dempen'
                    : 'Mute microphone'
              }
              aria-label={
                micMuted
                  ? lang === 'nl'
                    ? 'Microfoon aanzetten'
                    : 'Unmute microphone'
                  : lang === 'nl'
                    ? 'Microfoon dempen'
                    : 'Mute microphone'
              }
              className={`flex items-center gap-2 px-4 sm:px-5 py-3 rounded-full font-semibold text-[14px] shadow-md transition-all ${
                micMuted
                  ? 'bg-[#D96B3B] hover:bg-[#C25A2C] text-white'
                  : 'bg-[#1F514C] hover:bg-[#163D39] text-white'
              }`}
            >
              {micMuted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
              <span>
                {micMuted
                  ? lang === 'nl'
                    ? 'Gedempt'
                    : 'Muted'
                  : lang === 'nl'
                    ? 'Microfoon aan'
                    : 'Mic live'}
              </span>
            </button>

            {phase === 'speaking' && (
              <button
                type="button"
                onClick={onInterrupt}
                title={lang === 'nl' ? `Onderbreek ${archivistName}` : `Interrupt ${archivistName}`}
                className="flex items-center gap-1.5 px-3.5 sm:px-4 py-3 rounded-full bg-white hover:bg-[#F3F1EB] text-[#2B2723] border border-[#E2DACD] font-medium text-[12px] shadow-xs transition-colors"
              >
                <Hand className="w-4 h-4 text-[#B8633C]" />
                <span>{lang === 'nl' ? 'Onderbreek' : 'Interrupt'}</span>
              </button>
            )}
          </>
        )}

        <button
          type="button"
          onClick={onEndVoice}
          className="p-3.5 rounded-full bg-white hover:bg-[#FDF1EE] text-[#6B655C] hover:text-[#B43D24] border border-[#E2DACD] shadow-xs transition-colors"
          title={lang === 'nl' ? 'Beëindig spraakgesprek' : 'End voice call'}
          aria-label={lang === 'nl' ? 'Beëindig spraakgesprek' : 'End voice call'}
        >
          <PhoneOff className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};

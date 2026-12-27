import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Bell, BellOff, BookOpen, Film, Mic, MicOff, Music, Pause, Play, RotateCcw, SkipBack, SkipForward, X } from 'lucide-react';
import type { FilmBeat, FilmScene, FilmScript, FilmSpeaker, StageDims, StageProps } from '../types/film';
import { useLanguage } from '../utils/i18n';
import { CinematicAudioEngine, FFT_BANDS, VoiceCue } from './film/cinematicAudio';
import {
  ArchivalZoomStage,
  ChapterTitleStage,
  FILM,
  LegacyConstellationStage,
  PhotoWallStage,
  PortraitDuetStage,
  TimelineRushStage,
  VoiceQuoteStage,
  clamp01,
  easeInOut,
  lerp,
} from './film/ArchivalStages';
import { TreeClimbStage } from './film/TreeClimbStage';
import { JourneyMapStage, warmJourney } from './film/JourneyMapStage';

interface StoryFilmPlayerProps {
  script: FilmScript;
  onClose: () => void;
  onOpenPerson?: (personId: string) => void;
  onPlayPersonFilm?: (personId: string) => void;
}

const STAGES: Record<FilmScene['sceneType'], React.FC<StageProps>> = {
  chapter_title: ChapterTitleStage,
  tree_climb: TreeClimbStage,
  journey_map: JourneyMapStage,
  archival_zoom: ArchivalZoomStage,
  voice_quote: VoiceQuoteStage,
  portrait_duet: PortraitDuetStage,
  timeline_rush: TimelineRushStage,
  photo_wall: PhotoWallStage,
  legacy_constellation: LegacyConstellationStage,
};

const SPEEDS = [0.9, 1, 1.25] as const;
const TRANSITION = 0.75;
const SILENT_FFT = new Float32Array(FFT_BANDS);

const VOICE: Record<FilmSpeaker, { name: string; nl: string; en: string; color: string }> = {
  narrator_main: { name: 'Willem', nl: 'Verteller', en: 'Narrator', color: FILM.goldLight },
  narrator_female: { name: 'Marlies', nl: 'Co-verteller', en: 'Co-narrator', color: '#E3A98F' },
  historian: { name: 'Tijs', nl: 'Historicus', en: 'Historian', color: '#9CCBBE' },
  elder_male: { name: '', nl: 'Citaat', en: 'Quotation', color: '#D9C3A0' },
  witness_female: { name: '', nl: 'Citaat', en: 'Quotation', color: '#EBC4CB' },
};

function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** Words that open a phrase, so a line may break before them. */
const PHRASE_START = /^(en|of|maar|die|dat|met|in|op|van|voor|naar|uit|bij|door|tot|als|toen|waar|and|or|but|who|that|with|on|of|for|to|from|at|by|when|where)$/i;

/** Cut a beat into subtitle cards at sentence and phrase breaks; each card fits the fixed bar. */
function subtitleCards(text: string, max: number): { text: string; from: number; to: number }[] {
  const cards: string[] = [];
  const push = (piece: string) => {
    const words = piece.split(' ');
    const parts = Math.ceil(piece.length / max);
    if (parts < 2) {
      cards.push(piece);
      return;
    }
    // Aim for equal halves and take the most natural break near that point.
    const goal = piece.length / parts;
    let best = 1;
    let bestScore = Infinity;
    let length = 0;
    for (let i = 1; i < words.length; i++) {
      length += words[i - 1].length + 1;
      if (length - 1 > max) break;
      const natural = /[,;:]$/.test(words[i - 1]) ? 26 : PHRASE_START.test(words[i]) && !PHRASE_START.test(words[i - 1]) ? 12 : 0;
      const score = Math.abs(length - goal) - natural;
      if (score < bestScore) {
        bestScore = score;
        best = i;
      }
    }
    cards.push(words.slice(0, best).join(' '));
    push(words.slice(best).join(' '));
  };
  const sentences: string[] = [];
  for (const s of text.replace(/\s+/g, ' ').trim().split(/(?<=[^\s.]{3}[.!?…]["”’)]?)(?<!\b(?:[Gg]eb|[Oo]verl|decemb|[Jj]hr|[Pp]rof)\.|\p{L}(?:sz|sd|dr)\.) (?=["“‘'(]?[\p{Lu}\d])/u)) {
    const last = sentences[sentences.length - 1];
    if (last && last.length + s.length < max * 0.8) sentences[sentences.length - 1] = `${last} ${s}`;
    else sentences.push(s);
  }
  sentences.forEach(push);
  const total = cards.reduce((n, c) => n + c.length + 6, 0);
  let cursor = 0;
  return cards.map((c) => {
    const from = cursor / total;
    cursor += c.length + 6;
    return { text: c, from, to: cursor / total };
  });
}

interface Frame {
  elapsed: number;
  level: number;
  fft: Float32Array;
}

export const StoryFilmPlayer: React.FC<StoryFilmPlayerProps> = ({ script, onClose, onOpenPerson, onPlayPersonFilm }) => {
  const { t, lang } = useLanguage();
  const [frame, setFrame] = useState<Frame>({ elapsed: 0, level: 0, fft: SILENT_FFT });
  const [playing, setPlaying] = useState(true);
  const [voiceOn, setVoiceOn] = useState(true);
  const [scoreOn, setScoreOn] = useState(true);
  const [sfxOn, setSfxOn] = useState(true);
  const [speed, setSpeed] = useState<number>(1);
  const [size, setSize] = useState({ w: 0, h: 0 });

  const engineRef = useRef<CinematicAudioEngine | null>(null);
  const elapsedRef = useRef(0);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);

  /* ------------------------- timeline tables ------------------------- */

  const { bounds, cues } = useMemo(() => {
    let cursor = 0;
    const list = script.scenes.map((scene) => {
      const start = cursor;
      cursor += scene.duration;
      return { scene, start, end: cursor };
    });
    return {
      bounds: list,
      cues: list.flatMap((b): VoiceCue[] =>
        b.scene.beats.map((beat) => ({ start: b.start + beat.start, duration: beat.duration, url: beat.audioUrl }))
      ),
    };
  }, [script]);
  const total = script.totalDuration;

  const sceneAt = useCallback(
    (time: number) => {
      const i = bounds.findIndex((b) => time < b.end);
      return i === -1 ? bounds.length - 1 : i;
    },
    [bounds]
  );

  /* -------------------------- audio engine --------------------------- */

  useEffect(() => {
    const engine = new CinematicAudioEngine();
    engineRef.current = engine;
    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  // A new film starts from the top; the same film in the other language keeps its place.
  useEffect(() => {
    elapsedRef.current = 0;
    setFrame({ elapsed: 0, level: 0, fft: SILENT_FFT });
    setPlaying(true);
  }, [script.id]);

  useEffect(() => {
    engineRef.current?.loadFilm(cues);
    elapsedRef.current = Math.min(elapsedRef.current, total);
  }, [cues, total]);

  useEffect(() => engineRef.current?.setVoiceEnabled(voiceOn), [voiceOn]);
  useEffect(() => engineRef.current?.setScoreEnabled(scoreOn), [scoreOn]);
  useEffect(() => engineRef.current?.setSfxEnabled(sfxOn), [sfxOn]);
  useEffect(() => engineRef.current?.setRate(speed), [speed]);

  /* ---------------------------- the clock ---------------------------- */

  useEffect(() => {
    const engine = engineRef.current;
    if (!playing || !engine) return;
    engine.setPlaying(true);
    let raf = 0;
    let last: number | null = null;
    let sceneIndex = sceneAt(elapsedRef.current);

    const tick = (ts: number) => {
      const dt = last === null ? 0 : Math.min(0.1, (ts - last) / 1000) * speed;
      last = ts;
      const now = elapsedRef.current;
      const cueIndex = cues.findIndex((c) => now >= c.start && now < c.start + c.duration);
      engine.setMood(bounds[sceneIndex].scene.mood);
      const audio = engine.frame(now, cueIndex);

      let next = audio.waiting ? now : now + dt;
      if (audio.clock !== null) {
        // The voice leads. Media clocks advance in small steps, so ease towards them.
        const drift = audio.clock - next;
        next += Math.abs(drift) > 0.3 ? drift : drift * 0.12;
        // A clip that is still speaking keeps its own beat on screen.
        next = Math.max(next, cues[cueIndex].start);
      }
      next = Math.min(total, next);
      elapsedRef.current = next;

      const nextScene = sceneAt(next);
      if (nextScene !== sceneIndex) {
        if (nextScene > sceneIndex) engine.playTransition();
        sceneIndex = nextScene;
      }
      setFrame({ elapsed: next, level: audio.level, fft: audio.bands });
      if (next >= total) {
        setPlaying(false);
        return;
      }
      raf = window.requestAnimationFrame(tick);
    };
    raf = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(raf);
      engine.setPlaying(false);
    };
  }, [playing, speed, cues, bounds, total, sceneAt]);

  // Animation frames stop in a hidden tab, so the sound has to stop with them.
  useEffect(() => {
    const onHide = () => document.hidden && setPlaying(false);
    document.addEventListener('visibilitychange', onHide);
    return () => document.removeEventListener('visibilitychange', onHide);
  }, []);

  /* ---------------------------- transport ---------------------------- */

  const seek = useCallback((time: number) => {
    engineRef.current?.seek();
    elapsedRef.current = time;
    setFrame((f) => ({ ...f, elapsed: time }));
  }, []);

  const jumpToScene = useCallback(
    (idx: number) => {
      seek(bounds[Math.max(0, Math.min(bounds.length - 1, idx))].start);
      setPlaying(true);
    },
    [bounds, seek]
  );
  const step = useCallback(
    (dir: -1 | 1) => {
      const now = elapsedRef.current;
      const i = sceneAt(now);
      if (dir === 1) {
        if (i < bounds.length - 1) jumpToScene(i + 1);
      } else jumpToScene(now - bounds[i].start > 2.5 ? i : i - 1);
    },
    [bounds, jumpToScene, sceneAt]
  );
  const togglePlay = useCallback(() => {
    if (elapsedRef.current >= total - 0.05) {
      seek(0);
      setPlaying(true);
    } else setPlaying((v) => !v);
  }, [seek, total]);

  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const key = e.key.toLowerCase();
      if (!['escape', ' ', 'arrowright', 'arrowleft', 'v', 'm'].includes(key)) return;
      const top = document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2);
      if (top && !dialogRef.current?.contains(top)) return;
      e.stopImmediatePropagation();
      if (key === 'escape' && e.repeat) return;
      if (key === 'escape') closeRef.current();
      else if (key === ' ') togglePlay();
      else if (key === 'arrowright') step(1);
      else if (key === 'arrowleft') step(-1);
      else if (key === 'v') setVoiceOn((v) => !v);
      else if (key === 'm') setScoreOn((v) => !v);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [step, togglePlay]);

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    dialogRef.current?.focus();
    return () => before?.focus?.();
  }, []);

  const openPerson = useMemo(
    () =>
      onOpenPerson
        ? (personId: string) => {
            closeRef.current();
            onOpenPerson(personId);
          }
        : undefined,
    [onOpenPerson]
  );

  /* ------------------------------ layout ----------------------------- */

  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const dims: StageDims = useMemo(() => {
    const compact = size.w < size.h * 1.15;
    let unit = compact ? Math.min(size.w / 25, size.h / 38) : Math.min(size.w / 72, size.h / 40.5);
    // Subtitles keep a readable size on small screens; the picture gives way, not the text.
    const bar = Math.max(11, unit * 0.78) * 1.8 + Math.max(13, unit * 1.18) * 4.1 + 4;
    if (!compact && bar > unit * 7.4) unit = Math.min(size.w / 72, (size.h - bar) / 33.1);
    return { ...size, unit: Math.max(4, unit), compact, safeBottom: Math.max(bar, unit * (compact ? 8.6 : 7.4)) };
  }, [size]);

  /* ----------------------------- picture ----------------------------- */

  const { elapsed } = frame;
  const activeIdx = sceneAt(elapsed);
  const bound = bounds[activeIdx];
  const time = elapsed - bound.start;
  const finished = elapsed >= total - 0.05;

  // Fetch and decode the pictures of the next scene while this one plays, so the cut itself stays smooth.
  const readyRef = useRef<HTMLImageElement[]>([]);
  useEffect(() => {
    const next = bounds[activeIdx + 1]?.scene;
    if (!next) return;
    if (next.mapStops) warmJourney(next.mapStops);
    const urls = [
      next.imageUrl,
      next.quotePortraitUrl,
      next.portrait?.portrait,
      next.left?.portrait,
      next.right?.portrait,
      ...(next.treeNodes ?? []).map((n) => n.portrait),
      ...(next.legacyNodes ?? []).map((n) => n.portrait),
      ...(next.mapStops ?? []).map((s) => s.imageUrl),
      ...(next.galleryItems ?? []).map((g) => g.imageUrl),
    ];
    let live = true;
    void (async () => {
      const ready: HTMLImageElement[] = [];
      for (const url of new Set(urls)) {
        if (!url || !live) continue;
        const img = new Image();
        img.src = url;
        ready.push(img);
        await img.decode().catch(() => {});
      }
      if (live) readyRef.current = ready;
    })();
    return () => {
      live = false;
    };
  }, [activeIdx, bounds]);

  const renderStage = (idx: number, sceneTime: number) => {
    const { scene } = bounds[idx];
    const Stage = STAGES[scene.sceneType];
    const at = Math.min(scene.duration, Math.max(0, sceneTime));
    let beatIndex = scene.beats.findIndex((b) => at < b.start + b.duration);
    if (beatIndex === -1) beatIndex = Math.max(0, scene.beats.length - 1);
    const beat = scene.beats[beatIndex] as FilmBeat | undefined;
    return (
      <Stage
        scene={scene}
        sceneProgress={at / scene.duration}
        time={sceneTime}
        beatIndex={beatIndex}
        beatProgress={beat ? clamp01((at - beat.start) / beat.duration) : 0}
        voiceLevel={frame.level}
        fft={frame.fft}
        dims={dims}
        accent={script.accentHex}
        lang={lang}
        onOpenPerson={openPerson}
      />
    );
  };

  // The outgoing scene keeps moving underneath while the new one zooms or wipes in.
  const cross = activeIdx > 0 ? easeInOut(time / TRANSITION) : easeInOut(time / 0.9);
  const crossing = activeIdx > 0 && cross < 1;
  const wipe = activeIdx % 2 === 0;
  const edge = lerp(-22, 100, cross);
  const mask = `linear-gradient(100deg, #000 ${edge}%, transparent ${edge + 22}%)`;
  const incoming: React.CSSProperties = !crossing
    ? { opacity: activeIdx === 0 ? cross : 1 }
    : wipe
    ? { WebkitMaskImage: mask, maskImage: mask, transform: `translate3d(${(1 - cross) * 1.6}%, 0, 0) scale(1.02)` }
    : { opacity: cross, transform: `scale(${lerp(1.14, 1, cross)})` };

  /* ---------------------------- subtitles ---------------------------- */

  const cards = useMemo(
    () => bound.scene.beats.map((b) => subtitleCards(b.text, dims.compact ? 66 : 92)),
    [bound.scene, dims.compact]
  );
  const beatIdx = bound.scene.beats.findIndex((b) => time >= b.start - 0.12 && time < b.start + b.duration);
  const beat = beatIdx >= 0 ? bound.scene.beats[beatIdx] : undefined;
  const beatP = beat ? clamp01((time - beat.start) / beat.duration) : 0;
  const card = beat ? cards[beatIdx].find((c) => beatP < c.to) ?? cards[beatIdx][cards[beatIdx].length - 1] : undefined;
  const voice = beat && VOICE[beat.speaker];
  const isQuote = beat?.speaker === 'elder_male' || beat?.speaker === 'witness_female';
  const role = voice ? (lang === 'nl' ? voice.nl : voice.en) : '';
  // Without a recording nobody is speaking, so the chip names the role and not the voice.
  const speakerName = isQuote ? bound.scene.quoteAuthor?.split(/[,·(]/)[0].trim() : beat?.audioUrl ? voice?.name : '';
  const chip = speakerName ? `${speakerName} · ${role}` : role;

  const nextFilms = useMemo(() => {
    if (!onPlayPersonFilm) return [];
    const nodes = script.scenes[script.scenes.length - 1].legacyNodes ?? [];
    return nodes.filter((n) => n.personId && n.personId !== script.personId).slice(0, 3);
  }, [onPlayPersonFilm, script]);

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#12100E]/95 outline-none [@media(min-width:640px)_and_(min-height:560px)]:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={script.title}
      onClick={onClose}
    >
      <div
        className="flex h-full w-full flex-col overflow-hidden bg-[#1B1917] text-[#F7F4EE] [@media(min-width:640px)_and_(min-height:560px)]:h-auto [@media(min-width:640px)_and_(min-height:560px)]:w-[min(100%,calc((100dvh-196px)*16/9))] [@media(min-width:640px)_and_(min-height:560px)]:rounded-2xl [@media(min-width:640px)_and_(min-height:560px)]:shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Title bar */}
        <div className="flex shrink-0 items-center justify-between gap-3 px-3 py-2 sm:px-4 [@media(max-height:559px)]:py-0.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full" style={{ backgroundColor: script.accentHex }}>
              <Film className="h-3.5 w-3.5" />
            </span>
            <div className="min-w-0">
              <div className="truncate font-serif-editorial text-[15px] leading-tight">{script.title}</div>
              <div className="truncate text-[12px] leading-tight text-[#BDB2A0]">
                {bound.scene.chapterLabel} · {activeIdx + 1}/{bounds.length}
              </div>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {script.personId && openPerson && (
              <button
                type="button"
                onClick={() => openPerson(script.personId!)}
                className="hidden h-8 items-center gap-1.5 rounded-full bg-white/10 px-3 text-xs font-medium transition hover:bg-white/20 sm:inline-flex"
              >
                <BookOpen className="h-3.5 w-3.5" />
                {t('Open dossier', 'Open profile')}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label={t('Sluiten', 'Close')}
              className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10 transition hover:bg-white/20 sm:h-9 sm:w-9"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Stage */}
        <div ref={stageRef} data-film-stage className="relative min-h-0 w-full flex-1 overflow-hidden bg-[#1B1917] select-none [@media(min-width:640px)_and_(min-height:560px)]:aspect-[16/9] [@media(min-width:640px)_and_(min-height:560px)]:flex-none">
          {size.w > 0 && (
            <>
              {crossing && (
                <div
                  key={bounds[activeIdx - 1].scene.id}
                  className="pointer-events-none absolute inset-0"
                  style={wipe ? undefined : { transform: `scale(${1 + cross * 0.22})` }}
                  aria-hidden
                >
                  {renderStage(activeIdx - 1, bounds[activeIdx - 1].scene.duration + time)}
                </div>
              )}
              <div key={bound.scene.id} className="absolute inset-0" style={incoming}>
                {renderStage(activeIdx, time)}
              </div>

              {/* Subtitles: one bar, always bottom centre, always the same height */}
              {!finished && (
                <div
                  className="pointer-events-none absolute inset-x-0 z-30 flex flex-col items-center"
                  style={{ bottom: 0, height: dims.safeBottom, fontSize: dims.unit }}
                  aria-live="off"
                >
                  {card && voice && (
                    <>
                      <div
                        data-film-chip
                        style={{ display: 'flex', alignItems: 'center', gap: '0.5em', height: '1.8em', padding: '0 0.8em', borderRadius: '0.9em', background: 'rgba(27,25,23,0.94)', color: voice.color, fontSize: `${Math.max(0.78, 11 / dims.unit)}em`, fontWeight: 500, whiteSpace: 'nowrap' }}
                      >
                        <span style={{ width: '0.5em', height: '0.5em', borderRadius: '50%', background: voice.color, transform: `scale(${1 + frame.level * 0.9})` }} />
                        {chip}
                      </div>
                      <div
                        data-film-caption
                        style={{
                          marginTop: '0.4em',
                          maxWidth: dims.compact ? '92%' : '46em',
                          padding: '0.45em 1em 0.5em',
                          borderRadius: '0.6em',
                          background: 'rgba(27,25,23,0.94)',
                          color: FILM.paper,
                          fontSize: `${Math.max(dims.compact ? 0.98 : 1.18, 13 / dims.unit)}em`,
                          lineHeight: 1.36,
                          textAlign: 'center',
                          textWrap: 'balance',
                          fontStyle: beat?.emphasis === 'whisper' || isQuote ? 'italic' : undefined,
                        }}
                      >
                        {card.text}
                      </div>
                    </>
                  )}
                </div>
              )}

              {finished && (
                <div className="absolute inset-x-0 bottom-0 z-30 flex flex-wrap items-center justify-center gap-2 px-3 pb-4">
                  <button type="button" onClick={togglePlay} className="inline-flex h-10 items-center gap-2 rounded-full bg-[#F7F4EE] px-4 text-[12px] font-medium text-[#1B1917] transition hover:bg-white">
                    <RotateCcw className="h-4 w-4" />
                    {t('Opnieuw', 'Replay')}
                  </button>
                  {nextFilms.map((n) => (
                    <button key={n.personId} type="button" onClick={() => onPlayPersonFilm?.(n.personId!)} className="inline-flex h-10 max-w-[46%] items-center gap-2 rounded-full bg-[#1F514C] px-4 text-[12px] font-medium transition hover:bg-[#2A6862]">
                      <Play className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">{n.name}</span>
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
        </div>

        <Controls
          bounds={bounds}
          activeIdx={activeIdx}
          fill={Math.round(clamp01(time / bound.scene.duration) * 200) / 200}
          clock={`${formatClock(elapsed)} / ${formatClock(total)}`}
          playing={playing}
          finished={finished}
          voiceOn={voiceOn}
          scoreOn={scoreOn}
          sfxOn={sfxOn}
          hasVoice={script.hasVoice}
          speed={speed}
          t={t}
          onJump={jumpToScene}
          onStep={step}
          onToggle={togglePlay}
          onVoice={setVoiceOn}
          onScore={setScoreOn}
          onSfx={setSfxOn}
          onSpeed={setSpeed}
        />
      </div>
    </div>
  );
};

/* ------------------------------------------------------------------ */
/* Controls                                                            */
/* ------------------------------------------------------------------ */

interface ControlsProps {
  bounds: { scene: FilmScene; start: number; end: number }[];
  activeIdx: number;
  fill: number;
  clock: string;
  playing: boolean;
  finished: boolean;
  voiceOn: boolean;
  scoreOn: boolean;
  sfxOn: boolean;
  hasVoice: boolean;
  speed: number;
  t: (nl: string, en: string) => string;
  onJump: (idx: number) => void;
  onStep: (dir: -1 | 1) => void;
  onToggle: () => void;
  onVoice: React.Dispatch<React.SetStateAction<boolean>>;
  onScore: React.Dispatch<React.SetStateAction<boolean>>;
  onSfx: React.Dispatch<React.SetStateAction<boolean>>;
  onSpeed: (speed: number) => void;
}

const Controls = React.memo<ControlsProps>(
  ({ bounds, activeIdx, fill, clock, playing, finished, voiceOn, scoreOn, sfxOn, hasVoice, speed, t, onJump, onStep, onToggle, onVoice, onScore, onSfx, onSpeed }) => {
    const activeSceneRef = useRef<HTMLButtonElement>(null);
    useEffect(() => {
      activeSceneRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }, [activeIdx]);
    const icon = 'flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition hover:bg-white/12';
    const toggle = (on: boolean) =>
      `flex h-10 min-w-10 shrink-0 items-center justify-center gap-1.5 rounded-full px-2.5 text-[12px] font-medium transition disabled:cursor-not-allowed disabled:opacity-40 sm:h-9 sm:px-3 ${
        on ? 'bg-[#1F514C] text-[#F7F4EE] hover:bg-[#2A6862]' : 'bg-white/8 text-[#BDB2A0] hover:bg-white/15'
      }`;
    return (
      <div className="shrink-0 px-3 pt-1 pb-[max(0.6rem,env(safe-area-inset-bottom))] sm:px-4 sm:[@media(max-height:559px)]:flex sm:[@media(max-height:559px)]:flex-row-reverse sm:[@media(max-height:559px)]:items-center sm:[@media(max-height:559px)]:gap-3 [@media(max-height:559px)]:pt-0 [@media(max-height:559px)]:pb-1">
        <div className="flex min-w-0 gap-1 overflow-x-auto [scrollbar-width:none] [@media(max-height:559px)]:flex-1">
          {bounds.map((b, i) => (
            <button
              key={b.scene.id}
              ref={i === activeIdx ? activeSceneRef : undefined}
              type="button"
              onClick={() => onJump(i)}
              title={b.scene.chapterLabel}
              aria-label={`${i + 1}. ${b.scene.chapterLabel}`}
              aria-current={i === activeIdx ? 'step' : undefined}
              className="group min-h-10 min-w-10 py-2 text-left sm:min-h-0 sm:min-w-0"
              style={{ flex: `${b.scene.duration} 1 0` }}
            >
              <span className="block h-1 overflow-hidden rounded-full bg-white/18 transition group-hover:bg-white/35">
                <span
                  className="block h-full origin-left rounded-full"
                  style={{ transform: `scaleX(${i < activeIdx ? 1 : i === activeIdx ? fill : 0})`, background: i === activeIdx ? FILM.gold : '#D9CFBD' }}
                />
              </span>
              <span className={`mt-1 hidden truncate text-[11px] leading-tight md:[@media(min-height:560px)]:block ${i === activeIdx ? 'text-[#F7F4EE]' : 'text-[#9C917F]'}`}>{b.scene.chapterLabel}</span>
            </button>
          ))}
        </div>
        <div className="flex items-center justify-between gap-1 max-[440px]:flex-col [@media(max-height:559px)]:shrink-0">
          <div className="flex items-center">
            <button type="button" className={icon} onClick={() => onStep(-1)} aria-label={t('Vorige scène', 'Previous scene')}>
              <SkipBack className="h-4 w-4" />
            </button>
            <button type="button" className="mx-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#F7F4EE] text-[#1B1917] transition hover:bg-white" onClick={onToggle} aria-label={playing ? t('Pauze', 'Pause') : finished ? t('Opnieuw', 'Replay') : t('Afspelen', 'Play')}>
              {playing ? <Pause className="h-4 w-4" fill="currentColor" /> : finished ? <RotateCcw className="h-4 w-4" /> : <Play className="ml-0.5 h-4 w-4" fill="currentColor" />}
            </button>
            <button type="button" className={icon} onClick={() => onStep(1)} aria-label={t('Volgende scène', 'Next scene')}>
              <SkipForward className="h-4 w-4" />
            </button>
            <span className="ml-1.5 hidden text-xs whitespace-nowrap text-[#BDB2A0] tabular-nums max-[440px]:inline min-[530px]:inline">{clock}</span>
          </div>
          <div className="flex items-center gap-1 sm:gap-1.5">
            <button
              type="button"
              className={toggle(voiceOn && hasVoice)}
              onClick={() => onVoice((v) => !v)}
              disabled={!hasVoice}
              aria-pressed={voiceOn && hasVoice}
              aria-label={t('Stem', 'Voice')}
              title={hasVoice ? t('Stem aan of uit', 'Toggle voice') : t('Deze film heeft geen ingesproken stem', 'This film has no recorded voice')}
            >
              {voiceOn && hasVoice ? <Mic className="h-4 w-4" /> : <MicOff className="h-4 w-4" />}
              <span className="hidden sm:inline">{t('Stem', 'Voice')}</span>
            </button>
            <button type="button" className={toggle(scoreOn)} onClick={() => onScore((v) => !v)} aria-pressed={scoreOn} aria-label={t('Muziek', 'Score')}>
              <Music className={`h-4 w-4 ${scoreOn ? '' : 'opacity-60'}`} />
              <span className="hidden sm:inline">{t('Muziek', 'Score')}</span>
            </button>
            <button type="button" className={toggle(sfxOn)} onClick={() => onSfx((v) => !v)} aria-pressed={sfxOn} aria-label={t('Overgangsgeluid', 'Transition sounds')} title={t('Overgangsgeluid', 'Transition sounds')}>
              {sfxOn ? <Bell className="h-4 w-4" /> : <BellOff className="h-4 w-4" />}
            </button>
            <div className="ml-0.5 flex items-center rounded-full bg-white/8 p-0.5" role="group" aria-label={t('Snelheid', 'Speed')}>
              {SPEEDS.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => onSpeed(s)}
                  aria-pressed={speed === s}
                  className={`h-10 min-w-10 rounded-full px-1.5 text-[12px] font-medium tabular-nums transition sm:h-8 sm:min-w-0 sm:px-2.5 ${speed === s ? 'bg-[#F7F4EE] text-[#1B1917]' : 'text-[#BDB2A0] hover:text-white'}`}
                >
                  {s}×
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  }
);
Controls.displayName = 'Controls';

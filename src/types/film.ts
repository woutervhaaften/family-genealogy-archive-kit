import type { Lang, LineageBranch } from './genealogy';

/* ------------------------------------------------------------------ */
/* Vocabulary                                                          */
/* ------------------------------------------------------------------ */

export type FilmSceneType =
  | 'chapter_title'
  | 'tree_climb'
  | 'journey_map'
  | 'archival_zoom'
  | 'voice_quote'
  | 'portrait_duet'
  | 'timeline_rush'
  | 'photo_wall'
  | 'legacy_constellation';

export type FilmSpeaker =
  | 'narrator_main'
  | 'narrator_female'
  | 'historian'
  | 'elder_male'
  | 'witness_female';

export type FilmMood = 'warm' | 'dramatic' | 'solemn' | 'triumphant' | 'intimate';

export type BeatEmphasis = 'normal' | 'warm' | 'dramatic' | 'whisper';

/* ------------------------------------------------------------------ */
/* On-disk format: src/data/curatedFilms.json                          */
/* keyed by filmId: { "films": { "branch-van-der-meer": { ... } } }   */
/* ------------------------------------------------------------------ */

export interface CuratedBeat {
  beatId: string;
  durationSec?: number;
  speaker: FilmSpeaker;
  textNl: string;
  textEn?: string | null;
  emphasis?: BeatEmphasis | null;
}

export interface CuratedTreeNode {
  id: string;
  name?: string | null;
  roleNl?: string | null;
  roleEn?: string | null;
}

export interface CuratedMapStop {
  name: string;
  lat: number;
  lng: number;
  year?: string | number | null;
  labelNl?: string | null;
  labelEn?: string | null;
  imageUrl?: string | null;
}

export interface CuratedMilestone {
  year: string | number;
  labelNl: string;
  labelEn?: string | null;
  worldContextNl?: string | null;
  worldContextEn?: string | null;
}

export interface CuratedGalleryItem {
  imageUrl: string;
  captionNl?: string | null;
  captionEn?: string | null;
}

export interface CuratedScene {
  id: string;
  sceneType: FilmSceneType;
  mood?: FilmMood | null;
  chapterLabelNl?: string | null;
  chapterLabelEn?: string | null;
  eyebrowNl?: string | null;
  eyebrowEn?: string | null;
  headlineNl?: string | null;
  headlineEn?: string | null;
  sublineNl?: string | null;
  sublineEn?: string | null;
  imageUrl?: string | null;
  sourceLabel?: string | null;
  beats?: CuratedBeat[] | null;
  /** Either full nodes or bare person ids. */
  treeNodes?: (CuratedTreeNode | string)[] | null;
  mapStops?: CuratedMapStop[] | null;
  focusBox?: FilmFocusBox;
  highlightTextNl?: string | null;
  highlightTextEn?: string | null;
  quoteTextNl?: string | null;
  quoteTextEn?: string | null;
  quoteAuthor?: string | null;
  portraitUrl?: string | null;
  leftPersonId?: string | null;
  rightPersonId?: string | null;
  relationBadgeNl?: string | null;
  relationBadgeEn?: string | null;
  milestones?: CuratedMilestone[] | null;
  galleryItems?: CuratedGalleryItem[] | null;
}

export interface CuratedFilm {
  filmId: string;
  kind: 'branch' | 'person';
  branch?: LineageBranch | null;
  personId?: string | null;
  titleNl: string;
  titleEn?: string | null;
  subtitleNl?: string | null;
  subtitleEn?: string | null;
  eraLabel?: string | null;
  scenes: CuratedScene[];
}

// The bundled demo uses one narration per scene instead of separate voice beats.
export interface DemoFilm extends Omit<CuratedFilm, 'filmId' | 'scenes'> {
  id: string;
  scenes: {
    id: string;
    type: FilmSceneType;
    titleNl: string;
    titleEn: string;
    narrationNl: string;
    narrationEn: string;
    duration: number;
    year?: number;
    personIds?: string[];
    stops?: CuratedMapStop[];
    imageUrl?: string;
    callouts?: { labelNl: string; labelEn: string; box: FilmFocusBox }[];
  }[];
}

export interface CuratedFilmsFile {
  films: Record<string, CuratedFilm | DemoFilm>;
}

/* ------------------------------------------------------------------ */
/* On-disk format: src/data/filmAudioManifest.json                     */
/* Written by scripts/generate_film_audio_v4.py, keyed by              */
/* `${filmId}/${beatId}`:                                              */
/* { "clips": { "branch-bakker/s01_b1":                                */
/*     { "url": "/audio/films/branch-bakker/s01_b1.mp3",               */
/*       "durationSec": 10.24 } } }                                    */
/* ------------------------------------------------------------------ */

export interface FilmAudioClip {
  url: string;
  /** Exact length in seconds, measured with ffprobe. */
  durationSec: number;
  speaker?: FilmSpeaker;
  voiceName?: string;
  roleNl?: string;
  roleEn?: string;
  model?: string;
}

export interface FilmAudioManifest {
  clips: Record<string, FilmAudioClip>;
}

/* ------------------------------------------------------------------ */
/* Runtime format: composed for one language, ready to play            */
/* ------------------------------------------------------------------ */

export interface FilmBeat {
  id: string;
  speaker: FilmSpeaker;
  text: string;
  emphasis: BeatEmphasis;
  /** Seconds from the start of the scene. */
  start: number;
  duration: number;
  /** Absent when no recording exists; the film then runs on timing alone. */
  audioUrl?: string;
}

export interface FilmPersonRef {
  personId?: string;
  name: string;
  years: string;
  initials: string;
  portrait?: string;
}

export type TreeLinkKind = 'descent' | 'marriage' | 'kin';

export interface FilmTreeNode extends FilmPersonRef {
  role: string;
  /** Higher is younger. The camera climbs from the roots to the crown. */
  generation: number;
  isFocus?: boolean;
}

export interface FilmTreeLink {
  from: number;
  to: number;
  kind: TreeLinkKind;
}

export interface FilmMapStop {
  name: string;
  lat: number;
  lng: number;
  year?: string;
  label: string;
  imageUrl?: string;
}

export interface FilmMilestone {
  year: number;
  yearLabel: string;
  label?: string;
  worldContext?: string;
}

export interface FilmGalleryItem {
  imageUrl: string;
  caption: string;
}

export interface FilmStat {
  value: number;
  label: string;
}

/** Percentages of the scan, taken from a catalogued artifact callout. */
export interface FilmFocusBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface FilmRecordCard {
  title: string;
  repository: string;
  reference?: string;
  year?: number;
}

export interface FilmLegacyNode extends FilmPersonRef {
  role: string;
  ring: 'family' | 'present';
  /** descent = blood line, kin = related through marriage or a side line, none = no proven path */
  link: 'descent' | 'kin' | 'none';
}

export interface FilmScene {
  id: string;
  sceneType: FilmSceneType;
  mood: FilmMood;
  /** Seconds. */
  duration: number;
  chapterLabel: string;
  eyebrow: string;
  headline: string;
  subline?: string;
  imageUrl?: string;
  sourceLabel?: string;
  beats: FilmBeat[];

  yearStart?: number;
  yearEnd?: number;
  portrait?: FilmPersonRef;

  treeNodes?: FilmTreeNode[];
  treeLinks?: FilmTreeLink[];
  mapStops?: FilmMapStop[];

  highlightText?: string;
  focusBox?: FilmFocusBox;
  recordCard?: FilmRecordCard;

  quoteText?: string;
  quoteAuthor?: string;
  quotePortraitUrl?: string;

  left?: FilmPersonRef;
  right?: FilmPersonRef;
  relationBadge?: string;
  relationKind?: 'marriage' | 'former' | 'kin';

  milestones?: FilmMilestone[];
  galleryItems?: FilmGalleryItem[];

  centre?: FilmPersonRef;
  legacyNodes?: FilmLegacyNode[];
  stats?: FilmStat[];
  repositories?: string[];
}

export interface FilmScript {
  id: string;
  kind: 'person' | 'branch';
  title: string;
  subtitle: string;
  branchLabel: string;
  accentHex: string;
  tintHex: string;
  totalDuration: number;
  personId?: string;
  branchId?: LineageBranch;
  /** True for the hand-written documentaries, false for the automatic edit. */
  curated: boolean;
  /** True when at least one beat has a recording. */
  hasVoice: boolean;
  scenes: FilmScene[];
}

/* ------------------------------------------------------------------ */
/* Stage contract                                                      */
/* ------------------------------------------------------------------ */

export interface StageDims {
  w: number;
  h: number;
  /** One stage em in px. All stage typography and spacing scales with it. */
  unit: number;
  /** Portrait phone layout. */
  compact: boolean;
  /** Height in px at the bottom that is reserved for the subtitles. */
  safeBottom: number;
}

export interface StageProps {
  scene: FilmScene;
  /** 0..1 over the whole scene. */
  sceneProgress: number;
  /** Seconds since the scene started. */
  time: number;
  beatIndex: number;
  /** 0..1 over the active beat. */
  beatProgress: number;
  /** 0..1, live loudness of the voice (or of the score when nobody speaks). */
  voiceLevel: number;
  /** 24 bands, 0..1. The buffer is reused between frames. */
  fft: Float32Array;
  dims: StageDims;
  accent: string;
  lang: Lang;
  onOpenPerson?: (personId: string) => void;
}

import React, { useMemo, useRef, useState, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { feature } from 'topojson-client';
import type { Topology, GeometryCollection } from 'topojson-specification';
import countriesAtlas from 'world-atlas/countries-50m.json';
import * as maplibregl from 'maplibre-gl';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import 'maplibre-gl/dist/maplibre-gl.css';

// MapLibre GL JS v6 loads its Web Worker from WORKER_URL; bind Vite's emitted asset URL
// so vector tiles and GeoJSON clustering run cleanly on both dev and Cloudflare Workers.
maplibregl.setWorkerUrl(maplibreWorkerUrl);
import {
  X,
  Search,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  Calendar,
  Compass,
  Layers,
  MapPin,
  Route,
  Sparkles,
  ExternalLink,
  ShieldCheck,
  Globe,
  BookOpen,
} from 'lucide-react';
import { Artifact, LifeEvent, LineageBranch, Person, PlaceNode, TimelineStory } from '../types/genealogy';
import { describeRelationToRoot, getConfidenceCategory } from '../utils/treeLayout';
import { PersonAvatar } from './PersonDrawer';
import { RichStoryText, stripStoryMarkdown } from './RichStoryText';
import { BRANCH_LABELS, BRANCH_PALETTE, TREE_SCOPES, pickLang, useLanguage } from '../utils/i18n';

interface PlacesViewProps {
  places: PlaceNode[];
  peopleById: Map<string, Person>;
  eventsById: Map<string, LifeEvent>;
  artifactsById: Map<string, Artifact>;
  stories?: TimelineStory[];
  rootId: string;
  onSelectPerson: (id: string) => void;
  onDismissPerson?: () => void;
  onOpenArtifact: (id: string) => void;
  zoomPercent: number;
  onZoomChange: (pct: number) => void;
  /** Tells the app shell whether the Place Detail Sheet is open, so shared controls can make room. */
  onPlaceSelectionChange?: (hasSelectedPlace: boolean) => void;
}

type EraFilter = 'all' | '1525-1799' | '1800-1919' | '1920-1949' | '1950-2026';
type RegionPreset = 'nl' | 'europe' | 'world';
type BranchFilter = 'all' | Exclude<LineageBranch, 'core'>;
type MapStyleMode = 'archival' | 'topographic';
type MapProjectionMode = 'globe' | 'mercator';

function getPlaceDominantBranch(place: PlaceNode, peopleById: Map<string, Person>): LineageBranch {
  if (place.primaryBranch) return place.primaryBranch;
  const counts = new Map<LineageBranch, number>();
  for (const pid of place.personIds) {
    const p = peopleById.get(pid);
    if (!p || p.branch === 'core') continue;
    counts.set(p.branch, (counts.get(p.branch) || 0) + 1);
  }
  let best: LineageBranch = 'core';
  let max = -1;
  for (const [b, c] of counts) {
    if (c > max) {
      max = c;
      best = b;
    }
  }
  return best;
}

/** Year span of a place; empty for places that have no dated records. */
function placeYears(place: PlaceNode): string {
  if (place.yearMin && place.yearMax && place.yearMin === place.yearMax) {
    return String(place.yearMin);
  }
  return [place.yearMin, place.yearMax].filter(Boolean).join('–');
}

function buildCurvedArc(
  from: [number, number],
  to: [number, number],
  steps = 32,
): [number, number][] {
  const [x1, y1] = from;
  const [x2, y2] = to;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const dist = Math.hypot(dx, dy);
  if (dist < 0.01) return [from, to];
  const mx = (x1 + x2) / 2;
  const my = (y1 + y2) / 2;
  // Gentle northward curve for visual clarity
  const nx = -dy / dist;
  const ny = dx / dist;
  const offset = Math.min(dist * 0.18, 8.5);
  const cx = mx + nx * offset * (ny >= 0 ? 1 : -1);
  const cy = my + Math.abs(ny) * offset;
  const coords: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const inv = 1 - t;
    coords.push([
      inv * inv * x1 + 2 * inv * t * cx + t * t * x2,
      inv * inv * y1 + 2 * inv * t * cy + t * t * y2,
    ]);
  }
  return coords;
}

// A deployment can point this at a Positron/Liberty styles directory.
// With no tile service configured the globe uses the same local atlas as the chronicle.
const styleBase = import.meta.env.VITE_MAP_STYLE_BASE?.trim().replace(/\/+$/, '');
const countries = styleBase ? null : feature(
  countriesAtlas as unknown as Topology<{ countries: GeometryCollection }>,
  'countries',
);

function getMapStyle(mode: MapStyleMode): string | maplibregl.StyleSpecification {
  const archival = mode === 'archival';
  if (!countries) return styleBase + (archival ? '/positron' : '/liberty');
  return {
    version: 8,
    sources: { atlas: { type: 'geojson', data: countries, attribution: 'Natural Earth' } },
    layers: [
      {
        id: 'water',
        type: 'background',
        paint: { 'background-color': archival ? '#D8E2DF' : '#ADCFDF' },
      },
      {
        id: 'land',
        type: 'fill',
        source: 'atlas',
        paint: { 'fill-color': archival ? '#F6F2E8' : '#E2ECDA' },
      },
      {
        id: 'borders',
        type: 'line',
        source: 'atlas',
        paint: { 'line-color': archival ? '#C3BBAA' : '#90A897', 'line-width': 1 },
      },
      {
        id: 'countries',
        type: 'symbol',
        source: 'atlas',
        minzoom: 3,
        maxzoom: 7,
        layout: {
          'text-field': ['get', 'name'],
          'text-font': ['sans-serif'],
          'text-size': 12,
          'text-letter-spacing': 0.1,
        },
        paint: { 'text-color': '#64675E', 'text-halo-color': '#FAF9F5', 'text-halo-width': 1 },
      },
    ],
  };
}

/** Netherlands framing; phones zoom out so the western and eastern markers stay in view. */
function getNlFraming(): { center: [number, number]; zoom: number } {
  return window.innerWidth < 640
    ? { center: [5.35, 52.2], zoom: 6.05 }
    : { center: [5.35, 52.3], zoom: 6.95 };
}

const PLACE_SEPARATOR = /[/,;·–—→()]/;

function normalizePlaceToken(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/['’`]/g, '')
    .replace(/\s+/g, ' ');
}

/** Extract canonical normalized name tokens for a PlaceNode, including parenthetical aliases. */
function getPlaceNameTokens(place: PlaceNode): Set<string> {
  const tokens = new Set<string>();
  const rawNames = [place.name, place.nameNl, place.nameEn].filter((x): x is string => Boolean(x));
  for (const name of rawNames) {
    const full = normalizePlaceToken(name);
    if (full.length >= 3) tokens.add(full);
    const outsideParens = normalizePlaceToken(name.replace(/\([^)]*\)/g, ''));
    if (outsideParens.length >= 3) tokens.add(outsideParens);
    for (const m of name.matchAll(/\(([^)]+)\)/g)) {
      const inner = normalizePlaceToken(m[1]);
      if (inner.length >= 3) tokens.add(inner);
    }
  }
  return tokens;
}

/** Match archive stories belonging to a specific place cleanly without leaking across nearby cities. */
function matchStoriesForPlace(
  place: PlaceNode,
  stories: TimelineStory[] | undefined,
  branchFilter: BranchFilter,
): TimelineStory[] {
  if (!stories || stories.length === 0) return [];
  const placeTokens = getPlaceNameTokens(place);
  const matched = stories.filter((story) => {
    if (branchFilter !== 'all' && story.branch !== 'core' && story.branch !== branchFilter) {
      return false;
    }
    if (story.place) {
      const segments = story.place
        .split(PLACE_SEPARATOR)
        .map(normalizePlaceToken)
        .filter((seg) => seg.length >= 3);
      const fullStoryPlace = normalizePlaceToken(story.place);
      if (placeTokens.has(fullStoryPlace) || segments.some((seg) => placeTokens.has(seg))) {
        return true;
      }
      return false;
    }
    if (typeof story.lat === 'number' && typeof story.lng === 'number') {
      return Math.hypot(place.lat - story.lat, place.lng - story.lng) < 0.025;
    }
    return false;
  });
  return matched.sort((a, b) => (a.year || 0) - (b.year || 0));
}

function normalizeEventKeyPart(v?: string | number | null): string {
  return String(v ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function formatEventTitle(ev: LifeEvent, lang: 'nl' | 'en'): string {
  const raw = pickLang(lang, ev.titleNl, ev.titleEn, ev.title);
  if (lang !== 'nl' || ev.titleNl) return raw;
  const prefixes: [RegExp, string][] = [
    [/^Birth of /i, 'Geboorte van '],
    [/^Baptism of /i, 'Doop van '],
    [/^Marriage of /i, 'Huwelijk van '],
    [/^Death of /i, 'Overlijden van '],
    [/^Burial of /i, 'Begrafenis van '],
    [/^Marries /i, 'Trouwt met '],
    [/^Born in /i, 'Geboren in '],
    [/^Born /i, 'Geboren '],
    [/^Dies in /i, 'Overleden in '],
    [/^Dies /i, 'Overleden '],
    [/^Residence in /i, 'Woonplaats '],
    [/^Resides in /i, 'Woont in '],
  ];
  for (const [re, rep] of prefixes) {
    if (re.test(raw)) return raw.replace(re, rep);
  }
  return raw;
}

/** Deduplicate identical events per person by (date + title) and case-insensitive (type + date). */
function dedupePersonEvents(events: LifeEvent[], lang: 'nl' | 'en'): LifeEvent[] {
  const kept: LifeEvent[] = [];
  const dateTitleIndex = new Map<string, number>();
  const typeDateIndex = new Map<string, number>();

  const pickBetter = (prev: LifeEvent, next: LifeEvent) => {
    const prevDateLen = String(prev.date || prev.year || '').length;
    const nextDateLen = String(next.date || next.year || '').length;
    if (nextDateLen !== prevDateLen) return nextDateLen > prevDateLen ? next : prev;
    return formatEventTitle(next, lang).length > formatEventTitle(prev, lang).length ? next : prev;
  };

  for (const ev of events) {
    const dateKey = normalizeEventKeyPart(ev.date || ev.year);
    const titleKey = normalizeEventKeyPart(formatEventTitle(ev, lang));
    const typeKey = normalizeEventKeyPart(ev.type);
    const dtKey = `${dateKey}|${titleKey}`;
    const tdKey = dateKey && typeKey ? `${typeKey}|${dateKey}` : '';

    const existingIdx = dateTitleIndex.get(dtKey) ?? (tdKey ? typeDateIndex.get(tdKey) : undefined);
    if (existingIdx !== undefined) {
      kept[existingIdx] = pickBetter(kept[existingIdx], ev);
      continue;
    }
    const idx = kept.length;
    kept.push(ev);
    dateTitleIndex.set(dtKey, idx);
    if (tdKey) typeDateIndex.set(tdKey, idx);
  }
  return kept;
}

/** Deduplicate all events attached to a place so header counts never double-count duplicate records. */
function countDeduplicatedPlaceEvents(
  place: PlaceNode,
  eventsById: Map<string, LifeEvent>,
  lang: 'nl' | 'en',
): number {
  const seen = new Set<string>();
  const seenTypeDate = new Set<string>();
  let count = 0;
  for (const eid of place.eventIds) {
    const ev = eventsById.get(eid);
    if (!ev) continue;
    const peopleKey = [...(ev.personIds || [])].sort().join(',');
    const dateKey = normalizeEventKeyPart(ev.date || ev.year);
    const titleKey = normalizeEventKeyPart(formatEventTitle(ev, lang));
    const typeKey = normalizeEventKeyPart(ev.type);
    const dtKey = `${peopleKey}|${dateKey}|${titleKey}`;
    const tdKey = dateKey && typeKey ? `${peopleKey}|${typeKey}|${dateKey}` : '';
    if (seen.has(dtKey) || (tdKey && seenTypeDate.has(tdKey))) continue;
    seen.add(dtKey);
    if (tdKey) seenTypeDate.add(tdKey);
    count++;
  }
  return count;
}

interface PlaceImage {
  url: string;
  caption: string;
  credit?: string;
  sourceUrl?: string;
  artifactId?: string;
}

/** Fullscreen place photo with caption and source credit. */
const PlaceImagePreview: React.FC<{ image: PlaceImage; onClose: () => void }> = ({ image, onClose }) => {
  const { t } = useLanguage();
  const closeRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    return () => opener?.focus();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={image.caption}
      className="fixed inset-0 z-50 flex flex-col bg-[#141210]/96 text-[#F5F2EA]"
      onClick={onClose}
    >
      <div className="flex shrink-0 justify-end px-4 py-3 sm:px-5 sm:py-4">
        <button
          ref={closeRef}
          onClick={onClose}
          className="rounded-full bg-white/10 p-2.5 text-[#F5F2EA] transition hover:bg-white/25"
          aria-label={t('Sluit foto', 'Close photo')}
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="flex min-h-0 flex-1 items-center justify-center px-4 sm:px-20">
        <img
          src={image.url}
          alt={image.caption}
          onClick={(e) => e.stopPropagation()}
          className="max-h-full max-w-full rounded-sm object-contain"
        />
      </div>
      <div
        className="mx-auto max-h-[30vh] w-full max-w-2xl shrink-0 overflow-y-auto px-6 py-5 text-center"
        onClick={(e) => e.stopPropagation()}
      >
        <p className="font-serif-editorial text-lg leading-snug">{image.caption}</p>
        {(image.credit || image.sourceUrl) && (
          <p className="mt-1.5 text-xs text-[#B9B2A4]">
            {image.credit}
            {image.credit && image.sourceUrl && ' · '}
            {image.sourceUrl && (
              <a
                href={image.sourceUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-[#F5F2EA] hover:underline"
              >
                {t('Bron', 'Source')} <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </p>
        )}
      </div>
    </div>,
    document.body,
  );
};

export const PlacesView: React.FC<PlacesViewProps> = ({
  places,
  peopleById,
  eventsById,
  artifactsById,
  stories,
  rootId,
  onSelectPerson,
  onDismissPerson,
  onOpenArtifact,
  zoomPercent,
  onZoomChange,
  onPlaceSelectionChange,
}) => {
  const { lang, t } = useLanguage();
  const langRef = useRef(lang);
  langRef.current = lang;
  const onDismissPersonRef = useRef(onDismissPerson);
  onDismissPersonRef.current = onDismissPerson;
  const onPlaceSelectionChangeRef = useRef(onPlaceSelectionChange);
  onPlaceSelectionChangeRef.current = onPlaceSelectionChange;
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const popupRef = useRef<maplibregl.Popup | null>(null);
  const internalZoomRef = useRef(false);
  const prevZoomPercentRef = useRef(zoomPercent);
  const styleGenRef = useRef(0);

  const [era, setEra] = useState<EraFilter>('all');
  const [eraOpen, setEraOpen] = useState(false);
  const [branchFilter, setBranchFilter] = useState<BranchFilter>('all');
  const [showOtherBranchesInDrawer, setShowOtherBranchesInDrawer] = useState(false);
  const [preset, setPreset] = useState<RegionPreset>('nl');
  const [mapStyle, setMapStyle] = useState<MapStyleMode>('archival');
  const [projectionMode, setProjectionMode] = useState<MapProjectionMode>('globe');
  const projectionModeRef = useRef<MapProjectionMode>('globe');
  const [showRoutes, setShowRoutes] = useState<boolean>(true);
  const [mapReady, setMapReady] = useState(false);

  const [selectedPlaceId, setSelectedPlaceId] = useState<string | null>(() => {
    const p = new URLSearchParams(window.location.search).get('place');
    return p && places.some((x) => x.id === p) ? p : null;
  });
  const [drawerFilter, setDrawerFilter] = useState('');
  const [storyExpanded, setStoryExpanded] = useState(false);
  const [expandedLinkedStoryId, setExpandedLinkedStoryId] = useState<string | null>(null);
  const [showAllPlaceStories, setShowAllPlaceStories] = useState(false);
  const [heroPreviewOpen, setHeroPreviewOpen] = useState(false);
  const closeHeroPreview = useCallback(() => setHeroPreviewOpen(false), []);

  useEffect(() => {
    setStoryExpanded(false);
    setExpandedLinkedStoryId(null);
    setShowAllPlaceStories(false);
  }, [selectedPlaceId]);

  useEffect(() => {
    onPlaceSelectionChangeRef.current?.(Boolean(selectedPlaceId));
  }, [selectedPlaceId]);
  useEffect(() => () => onPlaceSelectionChangeRef.current?.(false), []);

  // Enrich each place strictly from its actual non-core residents' branches
  const enrichedPlaces = useMemo(() => {
    return places.map((pl) => {
      const domBranch = getPlaceDominantBranch(pl, peopleById);
      const countByGroup = new Map<LineageBranch, number>();
      for (const pid of pl.personIds) {
        const branch = peopleById.get(pid)?.branch;
        if (!branch || branch === 'core') continue;
        countByGroup.set(branch, (countByGroup.get(branch) ?? 0) + 1);
      }
      const groups = new Set(countByGroup.keys());
      if (!groups.size) groups.add(domBranch);
      return {
        place: pl,
        groups,
        countByGroup,
        color: BRANCH_PALETTE[domBranch].accent,
        count: Math.max(pl.personIds.length, pl.eventIds.length),
      };
    });
  }, [places, peopleById]);

  const filteredPlaces = useMemo(() => {
    return enrichedPlaces.filter(({ place, groups }) => {
      if (era !== 'all') {
        const [minY, maxY] = era.split('-').map(Number);
        if (place.yearMax < minY || place.yearMin > maxY) return false;
      }
      if (branchFilter !== 'all' && !groups.has(branchFilter)) {
        return false;
      }
      return true;
    });
  }, [enrichedPlaces, era, branchFilter]);

  // If the currently open place no longer belongs to the active filter, close it cleanly
  useEffect(() => {
    if (selectedPlaceId && !filteredPlaces.some((e) => e.place.id === selectedPlaceId)) {
      setSelectedPlaceId(null);
    }
    setShowOtherBranchesInDrawer(false);
  }, [branchFilter, era, filteredPlaces, selectedPlaceId]);

  const selectedPlace = useMemo(
    () => places.find((p) => p.id === selectedPlaceId) || null,
    [places, selectedPlaceId],
  );

  // Build GeoJSON for places (counts and tint reflect active branchFilter when filtered)
  const placesGeoJson = useMemo(() => {
    return {
      type: 'FeatureCollection' as const,
      features: filteredPlaces.map(({ place, color, count, countByGroup }) => {
        const filteredPeopleCount =
          branchFilter === 'all' ? place.personIds.length : countByGroup.get(branchFilter) || 0;
        const markerCount = branchFilter === 'all' ? count : Math.max(1, filteredPeopleCount);
        const markerColor = branchFilter === 'all' ? color : BRANCH_PALETTE[branchFilter].accent;
        return {
          type: 'Feature' as const,
          geometry: {
            type: 'Point' as const,
            coordinates: [place.lng, place.lat],
          },
          properties: {
            id: place.id,
            name: pickLang(lang, place.nameNl, place.nameEn, place.name),
            region: pickLang(lang, place.regionNl, place.regionEn, place.region),
            country: pickLang(lang, place.countryNl, place.countryEn, place.country),
            years: placeYears(place),
            summary: pickLang(lang, place.summaryNl, place.summaryEn, place.summary || ''),
            count: markerCount,
            peopleCount: filteredPeopleCount,
            eventsCount: place.eventIds.length,
            color: markerColor,
            selected: place.id === selectedPlaceId ? 1 : 0,
          },
        };
      }),
    };
  }, [filteredPlaces, branchFilter, lang, selectedPlaceId]);

  // Connect consecutive stops explicitly listed in a story, without guessing a journey
  // from birthplaces or drawing a shortcut across a filtered-out stop.
  const routesGeoJson = useMemo(() => {
    const byName = new Map<string, PlaceNode>();
    for (const { place } of filteredPlaces) {
      for (const token of getPlaceNameTokens(place)) byName.set(token, place);
    }
    const seen = new Set<string>();
    const features = (stories ?? []).flatMap((story) => {
      if (branchFilter !== 'all' && story.branch !== 'core' && story.branch !== branchFilter) return [];
      const stops = (story.place ?? '')
        .split(/\s*(?:·|→|–|—)\s*/)
        .map((name) => byName.get(normalizePlaceToken(name)));
      return stops.slice(1).flatMap((b, index) => {
        const a = stops[index];
        if (!a || !b || a.id === b.id) return [];
        const key = [a.id, b.id].sort().join('|');
        if (seen.has(key)) return [];
        seen.add(key);
        const connected = a.id === selectedPlaceId || b.id === selectedPlaceId;
        const branch = branchFilter === 'all' ? story.branch : branchFilter;
        return [{
          type: 'Feature' as const,
          geometry: {
            type: 'LineString' as const,
            coordinates: buildCurvedArc([a.lng, a.lat], [b.lng, b.lat]),
          },
          properties: {
            color: BRANCH_PALETTE[branch ?? 'core'].accent,
            highlighted: connected ? 1 : 0,
            dimmed: selectedPlaceId != null && !connected ? 1 : 0,
            label: pickLang(lang, story.titleNl, story.titleEn, story.title),
          },
        }];
      });
    });
    return { type: 'FeatureCollection' as const, features };
  }, [filteredPlaces, stories, branchFilter, selectedPlaceId, lang]);

  // Helper to attach all data sources & layers cleanly (called on load and style toggle)
  const attachDataLayers = useCallback(
    (map: maplibregl.Map, placesData: typeof placesGeoJson, routesData: typeof routesGeoJson, routesVisible: boolean) => {
      if (!map.getSource('routes')) {
        map.addSource('routes', { type: 'geojson', data: routesData });
      }
      if (!map.getLayer('routes-line')) {
        map.addLayer({
          id: 'routes-line',
          type: 'line',
          source: 'routes',
          layout: {
            'line-cap': 'round',
            'line-join': 'round',
            visibility: routesVisible ? 'visible' : 'none',
          },
          paint: {
            'line-color': ['get', 'color'],
            'line-width': ['case', ['==', ['get', 'highlighted'], 1], 2.8, 1.5],
            'line-opacity': [
              'case',
              ['==', ['get', 'highlighted'], 1],
              0.88,
              ['==', ['get', 'dimmed'], 1],
              0.12,
              0.38,
            ],
            'line-dasharray': [2.5, 2.5],
          },
        });
      }

      if (!map.getSource('places')) {
        map.addSource('places', {
          type: 'geojson',
          data: placesData,
          cluster: true,
          clusterMaxZoom: 10,
          clusterRadius: 42,
          clusterProperties: {
            sumCount: ['+', ['get', 'count']],
          },
        });
      }

      // Cluster halo + circle + count
      if (!map.getLayer('clusters')) {
        map.addLayer({
          id: 'clusters',
          type: 'circle',
          source: 'places',
          filter: ['has', 'point_count'],
          paint: {
            'circle-color': BRANCH_PALETTE.core.accent,
            'circle-radius': ['step', ['get', 'sumCount'], 17, 15, 21, 60, 25],
            'circle-stroke-width': 2.5,
            'circle-stroke-color': '#FFFFFF',
            'circle-opacity': 0.94,
          },
        });
      }
      if (!map.getLayer('cluster-count')) {
        map.addLayer({
          id: 'cluster-count',
          type: 'symbol',
          source: 'places',
          filter: ['has', 'point_count'],
          layout: {
            'text-field': [
              'to-string',
              ['case', ['>', ['get', 'sumCount'], 0], ['get', 'sumCount'], ['get', 'point_count']],
            ],
            'text-font': [styleBase ? 'Noto Sans Bold' : 'sans-serif'],
            'text-size': 11.5,
            // Reserves roughly the circle itself, not just the digits
            'text-padding': 14,
            'text-allow-overlap': true,
          },
          paint: {
            'text-color': '#FAF9F5',
          },
        });
      }

      // Individual branch-colored place circles
      if (!map.getLayer('unclustered-point')) {
        map.addLayer({
          id: 'unclustered-point',
          type: 'circle',
          source: 'places',
          filter: ['!', ['has', 'point_count']],
          paint: {
            'circle-color': ['get', 'color'],
            'circle-radius': [
              'case',
              ['==', ['get', 'selected'], 1],
              18,
              ['step', ['get', 'count'], 7, 1, 11, 5, 13.5, 20, 16, 60, 18.5],
            ],
            'circle-stroke-width': ['case', ['==', ['get', 'selected'], 1], 3.2, 2.2],
            'circle-stroke-color': '#FFFFFF',
            'circle-opacity': 0.96,
          },
        });
      }

      // Count inside circle
      if (!map.getLayer('unclustered-count')) {
        map.addLayer({
          id: 'unclustered-count',
          type: 'symbol',
          source: 'places',
          filter: ['!', ['has', 'point_count']],
          layout: {
            // Places known only from their history (no linked people or events) stay a plain dot
            'text-field': ['case', ['>', ['get', 'count'], 0], ['to-string', ['get', 'count']], ''],
            'text-font': [styleBase ? 'Noto Sans Bold' : 'sans-serif'],
            'text-size': 10.5,
            'text-padding': 7,
            'text-allow-overlap': true,
          },
          paint: {
            'text-color': '#FAF9F5',
          },
        });
      }

      // Place labels sit under the markers and are placed after the counts, so they move aside
      // (or drop out) instead of running across a neighbouring marker
      if (!map.getLayer('unclustered-label')) {
        map.addLayer(
          {
            id: 'unclustered-label',
            type: 'symbol',
            source: 'places',
            filter: ['!', ['has', 'point_count']],
            layout: {
              'text-field': ['get', 'name'],
              'text-font': [styleBase ? 'Noto Sans Bold' : 'sans-serif'],
              'text-size': 11.5,
              'text-variable-anchor': ['top', 'bottom', 'left', 'right'],
              'text-radial-offset': 1.85,
              'text-justify': 'auto',
              'text-allow-overlap': false,
              'symbol-sort-key': ['-', 0, ['get', 'count']],
            },
            paint: {
              'text-color': '#1C1A17',
              'text-halo-color': 'rgba(250, 249, 245, 0.94)',
              'text-halo-width': 2.2,
            },
          },
          'clusters',
        );
      }
    },
    [],
  );

  // Apply native MapLibre GL JS v6 3D globe / 2D mercator projection and museum-parchment sky fog
  const applyProjectionAndSky = useCallback((map: maplibregl.Map, mode: MapProjectionMode) => {
    try {
      if (map.getProjection?.()?.type !== mode) {
        map.setProjection({ type: mode });
      }
      if (mode === 'globe') {
        map.setSky({
          'sky-color': '#EAE5D9',
          'horizon-color': '#F6F2E8',
          'fog-color': '#F2EDE2',
          'sky-horizon-blend': 0.55,
          'horizon-fog-blend': 0.72,
          'fog-ground-blend': 0.25,
          'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 0.85, 5, 0.62, 7.5, 0.16],
        });
      } else {
        map.setSky({
          'sky-color': '#E5ECEE',
          'horizon-color': '#F5F2EA',
          'fog-color': '#F5F2EA',
          'atmosphere-blend': 0,
        });
      }
    } catch {
      // Ignore if map style is mid-swap or disposed
    }
  }, []);

  // Initialize MapLibre once.
  useEffect(() => {
    if (!mapContainerRef.current) return;
    const initPlace = selectedPlaceId ? places.find((x) => x.id === selectedPlaceId) : null;
    const nlFraming = getNlFraming();
    let map: maplibregl.Map;
    try {
      map = new maplibregl.Map({
        container: mapContainerRef.current,
        style: getMapStyle('archival'),
        center: initPlace ? [initPlace.lng, initPlace.lat] : nlFraming.center,
        zoom: initPlace ? 8.2 : nlFraming.zoom,
        pitch: projectionModeRef.current === 'globe' ? 14 : 0,
        minZoom: 1.0,
        maxZoom: 16,
        attributionControl: { compact: true },
      });
    } catch {
      // Graceful fallback when WebGL2 is unavailable (keeps Place Detail Drawer usable)
      return;
    }
    mapRef.current = map;

    const popup = new maplibregl.Popup({
      closeButton: false,
      closeOnClick: false,
      offset: 18,
      maxWidth: '280px',
    });
    popupRef.current = popup;

    map.on('style.load', () => {
      applyProjectionAndSky(map, projectionModeRef.current);
    });

    map.on('load', () => {
      applyProjectionAndSky(map, projectionModeRef.current);
      const latest = latestMapDataRef.current;
      attachDataLayers(map, latest.placesGeoJson, latest.routesGeoJson, latest.showRoutes);
      internalZoomRef.current = true;
      onZoomChange(Math.round(map.getZoom() * 14));
      if (initPlace) {
        map.flyTo({
          center: [initPlace.lng, initPlace.lat],
          padding: { right: window.innerWidth >= 768 ? 420 : 0, top: 60, bottom: 60, left: 40 },
          duration: 500,
          essential: true,
        });
      }
      setMapReady(true);
    });

    map.on('zoomend', () => {
      internalZoomRef.current = true;
      onZoomChange(Math.round(map.getZoom() * 14));
    });

    // Click on cluster -> smooth flyTo expansion
    map.on('click', 'clusters', async (e: maplibregl.MapLayerMouseEvent) => {
      const features = map.queryRenderedFeatures(e.point, { layers: ['clusters'] });
      const clusterId = features[0]?.properties?.cluster_id;
      const src = map.getSource('places') as maplibregl.GeoJSONSource | undefined;
      if (!src || clusterId === undefined) return;
      try {
        const expZoom = await src.getClusterExpansionZoom(clusterId);
        const coords = (features[0].geometry as GeoJSON.Point).coordinates as [number, number];
        map.flyTo({
          center: coords,
          zoom: Math.min(13, expZoom + 0.6),
          duration: 680,
          curve: 1.2,
          essential: true,
        });
      } catch {
        // ignore
      }
    });

    // Click on place marker -> dismiss any open PersonDrawer, open Place Detail Drawer & rotate/fly globe smoothly
    map.on('click', 'unclustered-point', (e: maplibregl.MapLayerMouseEvent) => {
      const f = e.features?.[0];
      const pid = f?.properties?.id;
      if (!pid) return;
      onDismissPersonRef.current?.();
      setSelectedPlaceId(String(pid));
      setShowOtherBranchesInDrawer(false);
      setDrawerFilter('');
      const coords = (f.geometry as GeoJSON.Point).coordinates as [number, number];
      map.flyTo({
        center: coords,
        zoom: Math.max(map.getZoom(), 5.8),
        pitch: projectionModeRef.current === 'globe' ? Math.max(map.getPitch(), 14) : 0,
        padding: { right: window.innerWidth >= 768 ? 420 : 0, top: 60, bottom: 60, left: 40 },
        duration: 850,
        curve: 1.25,
        essential: true,
      });
    });

    // Hover popup on individual places
    map.on('mouseenter', 'unclustered-point', (e: maplibregl.MapLayerMouseEvent) => {
      map.getCanvas().style.cursor = 'pointer';
      const f = e.features?.[0];
      if (!f) return;
      const coords = (f.geometry as GeoJSON.Point).coordinates as [number, number];
      const name = String(f.properties?.name || '');
      const years = String(f.properties?.years || '');
      const peopleCnt = Number(f.properties?.peopleCount || 0);
      const peopleLabel =
        peopleCnt === 0
          ? ''
          : langRef.current === 'nl'
          ? `${peopleCnt} ${peopleCnt === 1 ? 'persoon' : 'personen'}`
          : `${peopleCnt} ${peopleCnt === 1 ? 'person' : 'people'}`;
      const summary = String(f.properties?.summary || '');
      const snippet = summary.length > 120 ? `${summary.slice(0, 118).trim()}…` : summary;
      const esc = (s: string) =>
        s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
      popup
        .setLngLat(coords)
        .setHTML(
          `<div style="font-family:Inter,sans-serif">` +
            `<div style="font-family:Newsreader,Georgia,serif;font-size:15px;color:#1C1A17;line-height:1.2">${esc(name)}</div>` +
            `<div style="font-size:11px;color:#7B756A;margin-top:2px">${esc([years, peopleLabel].filter(Boolean).join(' · '))}</div>` +
            (snippet ? `<div style="font-size:11px;color:#4C4840;margin-top:5px;line-height:1.45">${esc(snippet)}</div>` : '') +
          `</div>`,
        )
        .addTo(map);
    });
    map.on('mouseleave', 'unclustered-point', () => {
      map.getCanvas().style.cursor = '';
      popup.remove();
    });
    map.on('mouseenter', 'clusters', () => {
      map.getCanvas().style.cursor = 'pointer';
    });
    map.on('mouseleave', 'clusters', () => {
      map.getCanvas().style.cursor = '';
    });

    return () => {
      popup.remove();
      map.remove();
      mapRef.current = null;
      setMapReady(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keep a live ref of latest GeoJSON & route toggle so style switches never attach stale data
  const latestMapDataRef = useRef({ placesGeoJson, routesGeoJson, showRoutes });
  latestMapDataRef.current = { placesGeoJson, routesGeoJson, showRoutes };

  // Update GeoJSON data reactively when filters/lang/selection change
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const ps = map.getSource('places') as maplibregl.GeoJSONSource | undefined;
    if (ps) ps.setData(placesGeoJson);
    const rs = map.getSource('routes') as maplibregl.GeoJSONSource | undefined;
    if (rs) rs.setData(routesGeoJson);
    if (map.getLayer('routes-line')) {
      map.setLayoutProperty('routes-line', 'visibility', showRoutes ? 'visible' : 'none');
    }
  }, [placesGeoJson, routesGeoJson, showRoutes, mapReady]);

  // Switch basemap style cleanly with style.load + generation guard (zero stale-data race!)
  const switchMapStyle = useCallback(
    (next: MapStyleMode) => {
      setMapStyle(next);
      const map = mapRef.current;
      if (!map) return;
      const gen = ++styleGenRef.current;
      setMapReady(false);
      map.once('style.load', () => {
        if (styleGenRef.current !== gen) return;
        applyProjectionAndSky(map, projectionModeRef.current);
        const latest = latestMapDataRef.current;
        attachDataLayers(map, latest.placesGeoJson, latest.routesGeoJson, latest.showRoutes);
        setMapReady(true);
      });
      map.setStyle(getMapStyle(next), { diff: false });
    },
    [attachDataLayers, applyProjectionAndSky],
  );

  // Toggle between native 3D Globe and 2D flat Mercator projection
  const switchProjection = useCallback(
    (next: MapProjectionMode) => {
      projectionModeRef.current = next;
      setProjectionMode(next);
      const map = mapRef.current;
      if (!map) return;
      applyProjectionAndSky(map, next);
      map.easeTo({
        pitch: next === 'globe' ? (map.getZoom() < 3 ? 0 : 14) : 0,
        duration: 450,
      });
    },
    [applyProjectionAndSky],
  );

  // Sync external +/- zoom pill to MapLibre (only when zoomPercent actually changed externally)
  useEffect(() => {
    if (prevZoomPercentRef.current === zoomPercent) return;
    prevZoomPercentRef.current = zoomPercent;
    if (internalZoomRef.current) {
      internalZoomRef.current = false;
      return;
    }
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const targetZoom = Math.max(1.0, Math.min(15, zoomPercent / 14));
    if (Math.abs(map.getZoom() - targetZoom) > 0.35) {
      map.easeTo({ zoom: targetZoom, duration: 240 });
    }
  }, [zoomPercent, mapReady]);

  // Smooth region flyTo presets (rotates/flies cleanly across the 3D globe)
  const goToPreset = useCallback((target: RegionPreset) => {
    setPreset(target);
    const map = mapRef.current;
    if (!map) return;
    const isGlobe = projectionModeRef.current === 'globe';
    const nl = getNlFraming();
    const cfgs: Record<RegionPreset, { center: [number, number]; zoom: number; pitch: number; bearing: number }> = {
      nl: { ...nl, pitch: isGlobe ? 14 : 0, bearing: 0 },
      europe: { center: [8.0, 49.5], zoom: isGlobe ? 3.8 : 4.5, pitch: isGlobe ? 10 : 0, bearing: 0 },
      world: { center: [24.0, 22.0], zoom: isGlobe ? 1.85 : 1.9, pitch: 0, bearing: 0 },
    };
    map.flyTo({ ...cfgs[target], duration: 1100, curve: 1.35, essential: true });
  }, []);

  // People & events inside selected place drawer (respects active branchFilter & deduplicates events!)
  const { placePeopleList, otherBranchCount, activeBranchPeopleCount, activeBranchEventsCount } = useMemo(() => {
    if (!selectedPlace) {
      return { placePeopleList: [], otherBranchCount: 0, activeBranchPeopleCount: 0, activeBranchEventsCount: 0 };
    }
    const q = drawerFilter.trim().toLowerCase();
    const allEntries = selectedPlace.personIds
      .map((pid) => {
        const p = peopleById.get(pid);
        if (!p) return null;
        const rawEvents = selectedPlace.eventIds
          .map((eid) => eventsById.get(eid))
          .filter((e): e is LifeEvent => !!e && e.personIds.includes(pid));
        return { person: p, events: dedupePersonEvents(rawEvents, lang) };
      })
      .filter((x): x is { person: Person; events: LifeEvent[] } => !!x);

    const inBranch =
      branchFilter === 'all'
        ? allEntries
        : allEntries.filter(({ person }) => person.branch === branchFilter);
    const others = allEntries.length - inBranch.length;
    const baseList = branchFilter === 'all' || showOtherBranchesInDrawer ? allEntries : inBranch;
    const inBranchEvents = countDeduplicatedPlaceEvents(
      { ...selectedPlace, eventIds: inBranch.flatMap(({ events }) => events.map((event) => event.id)) },
      eventsById,
      lang,
    );

    const filtered = baseList
      .filter(({ person, events }) => {
        if (!q) return true;
        const hay = `${person.displayName} ${events
          .map((e) => `${e.date || e.year || ''} ${formatEventTitle(e, lang)}`)
          .join(' ')}`.toLowerCase();
        return hay.includes(q);
      })
      .sort((a, b) => (a.person.birthYear ?? 9999) - (b.person.birthYear ?? 9999));

    return {
      placePeopleList: filtered,
      otherBranchCount: others,
      activeBranchPeopleCount: inBranch.length,
      activeBranchEventsCount: inBranchEvents,
    };
  }, [selectedPlace, peopleById, eventsById, drawerFilter, lang, branchFilter, showOtherBranchesInDrawer]);

  const totalDeduplicatedEvents = useMemo(() => {
    if (!selectedPlace) return 0;
    return countDeduplicatedPlaceEvents(selectedPlace, eventsById, lang);
  }, [selectedPlace, eventsById, lang]);

  const placeArtifacts = useMemo(() => {
    if (!selectedPlace) return [];
    return selectedPlace.artifactIds
      .map((id) => artifactsById.get(id))
      .filter((a): a is Artifact => !!a);
  }, [selectedPlace, artifactsById]);

  const placeStories = useMemo(() => {
    if (!selectedPlace) return [];
    return matchStoriesForPlace(selectedPlace, stories, branchFilter);
  }, [selectedPlace, stories, branchFilter]);

  const heroImage = useMemo((): PlaceImage | null => {
    if (!selectedPlace) return null;
    const url = selectedPlace.heroImageUrl || placeArtifacts[0]?.imageUrl;
    if (!url) return null;
    const artifact = placeArtifacts.find((item) => item.imageUrl === url);
    const title = artifact ? pickLang(lang, artifact.titleNl, artifact.titleEn, artifact.title) : '';
    return {
      url,
      caption: pickLang(
        lang,
        selectedPlace.heroCaptionNl || selectedPlace.photoCaptionNl,
        selectedPlace.heroCaptionEn || selectedPlace.photoCaptionEn,
        title,
      ),
      credit: selectedPlace.heroCredit || artifact?.archiveSource,
      sourceUrl: selectedPlace.heroSourceUrl,
      artifactId: artifact?.id,
    };
  }, [selectedPlace, placeArtifacts, lang]);

  const eraLabels: Record<EraFilter, string> = {
    all: t('Alle jaren', 'All years'),
    '1525-1799': '1525 – 1799',
    '1800-1919': '1800 – 1919',
    '1920-1949': t('1920 – 1949 (WOII)', '1920 – 1949 (WWII)'),
    '1950-2026': '1950 – 2026',
  };

  const branchTabs: { key: BranchFilter; label: string }[] = [
    { key: 'all', label: t('Alle takken', 'All branches') },
    ...TREE_SCOPES.map((key) => ({ key, label: BRANCH_LABELS[key][lang] })),
  ];

  const selectedName = selectedPlace
    ? pickLang(lang, selectedPlace.nameNl, selectedPlace.nameEn, selectedPlace.name)
    : '';
  const selectedRegion = selectedPlace
    ? pickLang(lang, selectedPlace.regionNl, selectedPlace.regionEn, selectedPlace.region)
    : '';
  const selectedCountry = selectedPlace
    ? pickLang(lang, selectedPlace.countryNl, selectedPlace.countryEn, selectedPlace.country)
    : '';
  const selectedLocationStory = useMemo(() => {
    if (!selectedPlace) return '';
    return pickLang(
      lang,
      selectedPlace.historyNl || selectedPlace.summaryNl,
      selectedPlace.historyEn || selectedPlace.summaryEn,
      selectedPlace.summary || '',
    );
  }, [selectedPlace, lang]);

  const branchContextNote = useMemo(() => {
    if (!selectedPlace || branchFilter === 'all') return '';
    const domGroup = getPlaceDominantBranch(selectedPlace, peopleById);
    if (domGroup === branchFilter || activeBranchPeopleCount === 0) return '';
    const bLabel = branchTabs.find((b) => b.key === branchFilter)?.label || '';
    const names = placePeopleList
      .filter(({ person }) => person.branch === branchFilter)
      .slice(0, 5)
      .map(({ person }) =>
        person.birthYear ? `${person.displayName} (${person.birthYear})` : person.displayName,
      )
      .join(', ');
    if (lang === 'nl') {
      const noun = activeBranchPeopleCount === 1 ? 'familielid' : 'familieleden';
      const verb = activeBranchPeopleCount === 1 ? 'is' : 'zijn';
      return `Binnen het actieve filter ${bLabel} ${verb} ${activeBranchPeopleCount} ${noun} verbonden aan ${selectedName}${names ? `, waaronder ${names}` : ''}.`;
    }
    const noun = activeBranchPeopleCount === 1 ? 'family member is' : 'family members are';
    return `Within the active ${bLabel} filter, ${activeBranchPeopleCount} ${noun} connected to ${selectedName}${names ? `, including ${names}` : ''}.`;
  }, [selectedPlace, branchFilter, peopleById, activeBranchPeopleCount, placePeopleList, selectedName, lang]);

  const locationStoryNeedsExpand = useMemo(() => {
    if (!selectedLocationStory) return false;
    const plain = stripStoryMarkdown(selectedLocationStory);
    return plain.length > 230 || selectedLocationStory.includes('\n\n');
  }, [selectedLocationStory]);

  const heroSubtitle = useMemo(() => {
    if (!heroImage?.caption) return '';
    const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
    return norm(heroImage.caption) === norm(selectedName) ? '' : heroImage.caption;
  }, [heroImage, selectedName]);

  const displayedPeopleCount = selectedPlace
    ? branchFilter === 'all' || showOtherBranchesInDrawer
      ? selectedPlace.personIds.length
      : activeBranchPeopleCount
    : 0;
  const displayedEventsCount = selectedPlace
    ? branchFilter === 'all' || showOtherBranchesInDrawer
      ? totalDeduplicatedEvents
      : activeBranchEventsCount
    : 0;

  const selectedBranch = selectedPlace ? getPlaceDominantBranch(selectedPlace, peopleById) : null;

  return (
    <div
      className={`relative h-full w-full overflow-hidden select-none [&_.maplibregl-ctrl-attrib-inner]:pr-4 ${
        projectionMode === 'globe'
          ? 'bg-[radial-gradient(ellipse_at_center,#F6F2E8_0%,#E8E2D4_64%,#DDD5C4_100%)]'
          : 'bg-[#E5ECEE]'
      } ${
        // Keep the map credits clear of the archivist button, the controls row and the open drawer
        selectedPlace
          ? 'sm:max-lg:[&_.maplibregl-ctrl-bottom-right]:bottom-[108px]! lg:[&_.maplibregl-ctrl-bottom-right]:right-[630px]! lg:[&_.maplibregl-ctrl-bottom-right]:bottom-[108px]!'
          : 'sm:[&_.maplibregl-ctrl-bottom-right]:right-[182px]! sm:max-xl:[&_.maplibregl-ctrl-bottom-right]:bottom-[108px]!'
      } ${mapStyle === 'archival' ? 'maplibregl-canvas-warm' : ''}`}
    >
      {/* Top-Center Region + Branch Filter Bar: below the global header until xl, hidden behind the
          Place Drawer below lg. From lg up it shifts clear of the drawer and stays on its own row,
          because the header controls move into the centre while the drawer is open */}
      <div
        className={`fixed top-[58px] left-1/2 z-20 w-max max-w-[calc(100vw-24px)] -translate-x-1/2 flex-col items-center gap-2 transition-transform duration-200 ${
          selectedPlace
            ? 'hidden lg:top-16 lg:flex lg:max-w-[calc(100vw-526px)] lg:-translate-x-[calc(50%+223px)]'
            : 'flex xl:top-4'
        }`}
      >
        <div className="pill-shadow inline-flex items-center rounded-full bg-white/95 p-1 backdrop-blur-md">
          {([
            ['nl', t('Nederland', 'Netherlands')],
            ['europe', t('Europa', 'Europe')],
            ['world', t('Wereld', 'Global')],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              onClick={() => goToPreset(key)}
              className={`rounded-full px-3.5 py-1.5 text-xs font-medium whitespace-nowrap transition ${
                preset === key ? 'bg-[#1C1A17] text-[#FAF9F5]' : 'text-[#5C5850] hover:text-[#1C1A17]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Branch Filter Strip (one line; scrolls sideways on phones) */}
        <div className="pill-shadow no-scrollbar flex max-w-full flex-nowrap items-center gap-1 overflow-x-auto rounded-full bg-white/92 px-1.5 py-1 backdrop-blur-md">
          {branchTabs.map(({ key, label }) => {
            const active = branchFilter === key;
            const display = BRANCH_PALETTE[key === 'all' ? 'core' : key];
            return (
              <button
                key={key}
                onClick={() => setBranchFilter(key)}
                style={active ? { backgroundColor: display.tint, color: display.accent } : undefined}
                aria-pressed={active}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1.5 text-[11px] font-medium whitespace-nowrap transition sm:py-1 ${
                  active ? 'bg-[#EFECE4] text-[#1C1A17]' : 'text-[#6B665D] hover:text-[#1C1A17]'
                }`}
              >
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: display.accent }}
                />
                {label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Live MapLibre GL JS Canvas */}
      <div ref={mapContainerRef} className="h-full w-full" />

      {/* Map Controls (3D/2D, Style, Routes, Era): bottom-left above the nav on phones (the archivist button is on the
          right), bottom-right from sm up. They sit one row above the nav until there is room beside it.
          With the drawer open they also stay left of the zoom pill and the archivist button beside the drawer */}
      <div
        className={`fixed bottom-[4.0rem] left-3 z-20 w-max items-center gap-1.5 transition-[right] duration-200 sm:bottom-[4.25rem] sm:left-auto sm:gap-2 ${
          selectedPlace
            ? 'hidden sm:right-[456px] sm:flex sm:max-w-[calc(100vw-476px)] sm:flex-wrap sm:justify-end lg:right-[634px] lg:max-w-[calc(100vw-654px)] min-[1540px]:bottom-5'
            : 'flex sm:right-48 xl:bottom-5'
        }`}
      >
        {/* 3D Globe / 2D Flat Map Toggle */}
        <div
          role="group"
          aria-label={t('Kaartprojectie', 'Map projection')}
          className="pill-shadow inline-flex h-10 items-center rounded-full bg-white/95 p-0.5 text-[11px] font-medium backdrop-blur-md sm:h-8 sm:text-xs"
        >
          <button
            type="button"
            onClick={() => switchProjection('globe')}
            aria-pressed={projectionMode === 'globe'}
            title={t('3D wereldbol', '3D globe')}
            className={`inline-flex h-full items-center gap-1 rounded-full px-2 transition sm:px-2.5 ${
              projectionMode === 'globe'
                ? 'bg-[#1C1A17] text-[#FAF9F5]'
                : 'text-[#5C5850] hover:text-[#1C1A17]'
            }`}
          >
            <Globe className="h-3 w-3" />
            <span>3D</span>
          </button>
          <button
            type="button"
            onClick={() => switchProjection('mercator')}
            aria-pressed={projectionMode === 'mercator'}
            title={t('2D platte kaart', '2D flat map')}
            className={`inline-flex h-full items-center rounded-full px-2 transition sm:px-2.5 ${
              projectionMode === 'mercator'
                ? 'bg-[#1C1A17] text-[#FAF9F5]'
                : 'text-[#5C5850] hover:text-[#1C1A17]'
            }`}
          >
            2D
          </button>
        </div>

        {/* Map Style Switcher */}
        <button
          onClick={() => switchMapStyle(mapStyle === 'archival' ? 'topographic' : 'archival')}
          className="pill-shadow inline-flex h-10 items-center gap-1.5 rounded-full bg-white/95 px-2.5 text-[11px] font-medium whitespace-nowrap text-[#2A2722] backdrop-blur-md hover:bg-white sm:h-8 sm:px-3 sm:text-xs"
          title={t('Wissel kaartstijl', 'Switch map style')}
        >
          <Layers className="h-3.5 w-3.5 text-[#6B665D]" />
          <span>{mapStyle === 'archival' ? t('Archief', 'Archival') : t('Topografie', 'Topo')}</span>
        </button>

        {/* Migration Routes Toggle */}
        <button
          onClick={() => setShowRoutes((v) => !v)}
          aria-pressed={showRoutes}
          className={`pill-shadow inline-flex h-10 items-center gap-1.5 rounded-full px-2.5 text-[11px] font-medium whitespace-nowrap backdrop-blur-md transition sm:h-8 sm:px-3 sm:text-xs ${
            showRoutes
              ? 'bg-[#1C1A17] text-[#FAF9F5]'
              : 'bg-white/95 text-[#5C5850] hover:bg-white hover:text-[#1C1A17]'
          }`}
        >
          <Route className="h-3.5 w-3.5" />
          <span>{t('Reisroutes', 'Journeys')}</span>
        </button>

        {/* Era Filter */}
        <div className="relative">
          <button
            onClick={() => setEraOpen((v) => !v)}
            aria-expanded={eraOpen}
            className="pill-shadow inline-flex h-10 items-center gap-1.5 rounded-full bg-white/95 px-2.5 text-[11px] font-medium whitespace-nowrap text-[#2A2722] backdrop-blur-md hover:bg-white sm:h-8 sm:px-3 sm:text-xs"
          >
            <Calendar className="hidden h-3.5 w-3.5 text-[#6B665D] min-[380px]:block" />
            {/* Phones drop the bracketed note so the row stays clear of the archivist button */}
            <span className="sm:hidden">{eraLabels[era].replace(/ \(.*\)$/, '')}</span>
            <span className="hidden sm:inline">{eraLabels[era]}</span>
          </button>
          {eraOpen && (
            <div className="pill-shadow absolute right-0 bottom-12 w-44 overflow-hidden rounded-2xl bg-white py-1.5 sm:bottom-12">
              {(Object.keys(eraLabels) as EraFilter[]).map((k) => (
                <button
                  key={k}
                  onClick={() => {
                    setEra(k);
                    setEraOpen(false);
                  }}
                  className={`flex w-full items-center justify-between px-4 py-2 text-left text-xs transition ${
                    era === k ? 'bg-[#F4F2EC] font-semibold text-[#1C1A17]' : 'text-[#5C5850] hover:bg-[#FAF9F5]'
                  }`}
                >
                  {eraLabels[k]}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Bottom-Left Subtle Map Stats Counter (above nav bar on desktop) */}
      <div
        className={`pointer-events-none fixed bottom-[4.4rem] left-5 z-10 hidden items-center gap-2 rounded-full bg-white/85 px-3 py-1 text-[11px] text-[#5C5850] backdrop-blur-md ${
          selectedPlace ? 'xl:inline-flex' : 'md:inline-flex'
        }`}
      >
        <Compass className="h-3 w-3 text-[#3B7A82]" />
        <span>
          {filteredPlaces.length}{' '}
          {filteredPlaces.length === 1
            ? t('locatie in beeld', 'place shown')
            : t('locaties in beeld', 'places shown')}
        </span>
      </div>

      {/* Museum Place Detail Drawer: bottom sheet on phones, right-hand panel from sm up */}
      {selectedPlace && (
        <aside className="drawer-shadow fixed inset-x-0 top-14 bottom-0 z-30 flex flex-col overflow-hidden rounded-t-3xl bg-white sm:inset-auto sm:top-4 sm:right-4 sm:bottom-4 sm:w-[430px] sm:rounded-2xl">
          <span
            aria-hidden="true"
            className={`pointer-events-none absolute top-2 left-1/2 z-10 h-1 w-9 -translate-x-1/2 rounded-full sm:hidden ${
              heroImage ? 'bg-white/70' : 'bg-[#DDD8CC]'
            }`}
          />
          {/* Hero Historical Image Banner (when available) */}
          {heroImage ? (
            <div className="relative h-48 w-full shrink-0 overflow-hidden bg-[#1C1A17]">
              <button
                onClick={() =>
                  heroImage.artifactId ? onOpenArtifact(heroImage.artifactId) : setHeroPreviewOpen(true)
                }
                className="block h-full w-full cursor-pointer"
                aria-label={
                  heroImage.artifactId
                    ? t('Open archiefstuk', 'Open artifact')
                    : t('Foto vergroten', 'Enlarge photo')
                }
              >
                <img
                  src={heroImage.url}
                  alt={heroImage.caption || selectedName}
                  className="h-full w-full object-cover transition duration-500 hover:scale-[1.03]"
                />
              </button>
              <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/85 via-black/45 to-black/10" />
              <button
                onClick={() => setSelectedPlaceId(null)}
                className="absolute top-3 right-3 flex h-10 w-10 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-md transition hover:bg-black/75 sm:h-9 sm:w-9"
                aria-label={t('Sluiten', 'Close')}
              >
                <X className="h-4 w-4" />
              </button>
              <div className="pointer-events-none absolute right-5 bottom-3.5 left-5 text-white">
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-white/90">
                  <MapPin className="h-3 w-3" />
                  <span>
                    {[[selectedRegion, selectedCountry].filter(Boolean).join(', '), placeYears(selectedPlace)]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </div>
                <h2 className="mt-0.5 font-serif-editorial text-[28px] leading-tight font-normal text-white">
                  {selectedName}
                </h2>
                {(heroSubtitle || heroImage.sourceUrl) && (
                  <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-white/90">
                    {heroSubtitle ? (
                      <span title={heroSubtitle} className="truncate">{heroSubtitle}</span>
                    ) : (
                      <span />
                    )}
                    {heroImage.sourceUrl && (
                      <a
                        href={heroImage.sourceUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="pointer-events-auto -my-2 inline-flex shrink-0 items-center gap-0.5 py-2 text-white hover:underline"
                      >
                        {t('Bron', 'Source')} <ExternalLink className="h-2.5 w-2.5" />
                      </a>
                    )}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="flex items-start justify-between border-b border-[#F0EDE6] px-6 pt-5 pb-3.5">
              <div>
                <div className="flex items-center gap-1.5 text-xs text-[#7B756A]">
                  <MapPin className="h-3 w-3" />
                  <span>{[selectedRegion, selectedCountry].filter(Boolean).join(', ')}</span>
                </div>
                <h2 className="mt-0.5 font-serif-editorial text-3xl font-normal text-[#1C1A17]">
                  {selectedName}
                </h2>
                {placeYears(selectedPlace) && (
                  <div className="mt-1 text-xs text-[#5C5850]">{placeYears(selectedPlace)}</div>
                )}
              </div>
              <button
                onClick={() => setSelectedPlaceId(null)}
                className="-mt-1 -mr-2 flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[#6B665D] hover:bg-[#F2F0E9] hover:text-[#1C1A17] sm:h-9 sm:w-9"
                aria-label={t('Sluiten', 'Close')}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          )}

          {/* Quick Stats & Branch Strip */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#F0EDE6] bg-[#FAF9F5] px-6 py-2.5 text-[11px] text-[#6B665D]">
            <span>
              {selectedPlace.personIds.length === 0 && selectedPlace.eventIds.length === 0 ? (
                t('Nog geen personen gekoppeld', 'No people linked yet')
              ) : (
                <>
                  <strong className="font-semibold text-[#1C1A17]">
                    {displayedPeopleCount}
                  </strong>{' '}
                  {displayedPeopleCount === 1 ? t('persoon', 'person') : t('personen', 'people')} ·{' '}
                  <strong className="font-semibold text-[#1C1A17]">{displayedEventsCount}</strong>{' '}
                  {displayedEventsCount === 1 ? t('gebeurtenis', 'event') : t('gebeurtenissen', 'events')}
                </>
              )}
              {placeArtifacts.length > 0 && (
                <>
                  {' · '}
                  <strong className="font-semibold text-[#1C1A17]">{placeArtifacts.length}</strong>{' '}
                  {placeArtifacts.length === 1 ? t('scan', 'artifact') : t('scans', 'artifacts')}
                </>
              )}
            </span>
            {branchFilter !== 'all' ? (
              <span
                className="inline-flex max-w-full items-center gap-1.5 rounded-full px-2 py-0.5 text-[10px] font-medium whitespace-nowrap text-[#2A2722]"
                style={{ backgroundColor: BRANCH_PALETTE[branchFilter].tint }}
              >
                <span
                  className="h-1.5 w-1.5 shrink-0 rounded-full"
                  style={{ backgroundColor: BRANCH_PALETTE[branchFilter].accent }}
                />
                <span className="truncate">
                  {branchTabs.find((b) => b.key === branchFilter)?.label}
                </span>
              </span>
            ) : selectedBranch ? (
              <span
                className="inline-flex max-w-full items-center gap-1.5 rounded-full px-2 py-0.5 text-[10px] font-medium whitespace-nowrap text-[#2A2722]"
                style={{ backgroundColor: BRANCH_PALETTE[selectedBranch].tint }}
              >
                <span
                  className="h-1.5 w-1.5 shrink-0 rounded-full"
                  style={{ backgroundColor: BRANCH_PALETTE[selectedBranch].accent }}
                />
                <span className="truncate">{BRANCH_LABELS[selectedBranch][lang]}</span>
              </span>
            ) : null}
          </div>

          {/* Scrollable Body: Expandable Location Story + Linked Stories + Artifacts + People & Events */}
          <div className="flex-1 overflow-y-auto overscroll-contain">
            {/* Expandable Family History Essay at This Location */}
            {(selectedLocationStory || branchContextNote) && (
              <div className="border-b border-[#ECE8DF] px-6 py-4">
                <div className="mb-1.5 flex items-center gap-1.5 text-[10px] font-semibold tracking-wider text-[#3B7A82] uppercase">
                  <Sparkles className="h-3 w-3" />
                  {t('Onze familiegeschiedenis hier', 'Our family history here')}
                </div>
                {branchContextNote && (
                  <p className="mb-2.5 rounded-lg bg-[#F5F2EA] px-3 py-2 text-[12px] leading-relaxed text-[#4A463E]">
                    {branchContextNote}
                  </p>
                )}
                {selectedLocationStory && (
                  <>
                    <div
                      className={
                        !storyExpanded && locationStoryNeedsExpand
                          ? 'relative max-h-[6.9em] overflow-hidden'
                          : ''
                      }
                    >
                      <RichStoryText
                        text={selectedLocationStory}
                        variant="compact"
                        className="font-serif-editorial text-[14.5px] leading-[1.68] text-[#2E2B26]"
                      />
                      {!storyExpanded && locationStoryNeedsExpand && (
                        <div
                          aria-hidden="true"
                          className="pointer-events-none absolute inset-x-0 bottom-0 h-8 bg-gradient-to-t from-white via-white/85 to-transparent"
                        />
                      )}
                    </div>
                    {locationStoryNeedsExpand && (
                      <button
                        type="button"
                        onClick={() => setStoryExpanded((v) => !v)}
                        aria-expanded={storyExpanded}
                        className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-[#1F514C] transition hover:text-[#143734] focus-visible:underline focus-visible:outline-none"
                      >
                        {storyExpanded
                          ? t('Toon minder ↑', 'Show less ↑')
                          : t('Lees volledig locatieverhaal ↓', 'Read full location story ↓')}
                      </button>
                    )}
                  </>
                )}
              </div>
            )}

            {/* Linked Family Stories from archive.stories for this place */}
            {placeStories.length > 0 && (
              <div className="border-b border-[#ECE8DF] px-6 py-3.5">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-[10px] font-semibold tracking-wider text-[#8C867B] uppercase">
                    <BookOpen className="h-3 w-3 text-[#3B7A82]" />
                    <span>
                      {t('Verhalen van deze plek', 'Stories from this place')} ({placeStories.length})
                    </span>
                  </div>
                </div>
                <div className="space-y-2">
                  {(showAllPlaceStories ? placeStories : placeStories.slice(0, 3)).map((story) => {
                    const isOpen = expandedLinkedStoryId === story.id;
                    const storyTitle = pickLang(lang, story.titleNl, story.titleEn, story.title);
                    const storySummary = stripStoryMarkdown(
                      pickLang(lang, story.summaryNl, story.summaryEn, story.summary),
                    );
                    const storyBody = pickLang(lang, story.bodyNl, story.bodyEn, story.body);
                    return (
                      <div
                        key={story.id}
                        className="overflow-hidden rounded-xl border border-[#ECE8DF] bg-[#FAF9F5] transition hover:border-[#DCD6C9]"
                      >
                        <button
                          type="button"
                          onClick={() => setExpandedLinkedStoryId(isOpen ? null : story.id)}
                          aria-expanded={isOpen}
                          className="flex w-full items-start justify-between gap-2 px-3.5 py-2.5 text-left"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 text-[10.5px] text-[#7B756A]">
                              {story.yearLabel || story.year ? (
                                <span className="font-mono font-medium text-[#3B7A82]">
                                  {story.yearLabel || story.year}
                                </span>
                              ) : null}
                              {story.place && <span className="truncate">· {story.place}</span>}
                            </div>
                            <div className="mt-0.5 font-serif-editorial text-[14.5px] leading-snug font-medium text-[#1C1A17]">
                              {storyTitle}
                            </div>
                            {!isOpen && storySummary && (
                              <p className="mt-1 line-clamp-2 text-[11.5px] leading-relaxed text-[#5C5850]">
                                {storySummary}
                              </p>
                            )}
                          </div>
                          {isOpen ? (
                            <ChevronUp className="mt-1 h-4 w-4 shrink-0 text-[#7B756A]" />
                          ) : (
                            <ChevronDown className="mt-1 h-4 w-4 shrink-0 text-[#7B756A]" />
                          )}
                        </button>
                        {isOpen && (
                          <div className="border-t border-[#ECE8DF] bg-white px-3.5 py-3">
                            <RichStoryText
                              text={storyBody || storySummary}
                              variant="compact"
                              className="font-serif-editorial text-[13.5px] leading-[1.65] text-[#2E2B26]"
                            />
                            {story.artifactId && artifactsById.has(story.artifactId) && (
                              <button
                                type="button"
                                onClick={() => onOpenArtifact(story.artifactId!)}
                                className="mt-2.5 inline-flex items-center gap-1 rounded-full bg-[#F3EFE6] px-2.5 py-1 text-[11px] font-medium text-[#1F514C] transition hover:bg-[#E7E1D4]"
                              >
                                <span>{t('Bekijk gekoppeld archiefstuk', 'View linked artifact')}</span>
                                <ExternalLink className="h-3 w-3" />
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
                {placeStories.length > 3 && (
                  <button
                    type="button"
                    onClick={() => setShowAllPlaceStories((v) => !v)}
                    className="mt-2 text-xs font-medium text-[#1F514C] transition hover:text-[#143734]"
                  >
                    {showAllPlaceStories
                      ? t('Toon minder verhalen', 'Show fewer stories')
                      : t(`Toon alle ${placeStories.length} verhalen`, `Show all ${placeStories.length} stories`)}
                  </button>
                )}
              </div>
            )}

            {/* Artifact Thumbnails Strip */}
            {placeArtifacts.length > 0 && (
              <div className="border-b border-[#ECE8DF] px-6 py-3.5">
                <div className="mb-2 text-[10px] font-semibold tracking-wider text-[#8C867B] uppercase">
                  {t('Archiefstukken & kaarten', 'Archival scans & maps')} ({placeArtifacts.length})
                </div>
                <div className="flex gap-2.5 overflow-x-auto pb-1">
                  {placeArtifacts.map((art) => (
                    <button
                      key={art.id}
                      onClick={() => onOpenArtifact(art.id)}
                      className="group relative h-20 w-28 shrink-0 overflow-hidden rounded-lg border border-[#E6E2D8] bg-[#F5F3ED] hover:border-[#1C1A17]"
                      title={pickLang(lang, art.titleNl, art.titleEn, art.title)}
                    >
                      <img
                        src={art.imageUrl}
                        alt={pickLang(lang, art.titleNl, art.titleEn, art.title)}
                        className="h-full w-full object-cover transition group-hover:scale-105"
                      />
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* People & Events Header + Search (nothing to search in places without linked people) */}
            {selectedPlace.personIds.length > 0 && <div className="px-6 pt-4 pb-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-serif-editorial text-xl text-[#1C1A17]">
                  {t('Personen & gebeurtenissen', 'People & events')}
                </h3>
                {branchFilter !== 'all' && otherBranchCount > 0 && (
                  <button
                    onClick={() => setShowOtherBranchesInDrawer((v) => !v)}
                    className="rounded-full border border-[#E2DDD2] bg-[#FAF9F5] px-2.5 py-1 text-[10.5px] font-medium text-[#5C5850] transition hover:border-[#1C1A17] hover:text-[#1C1A17]"
                  >
                    {showOtherBranchesInDrawer
                      ? t('Alleen gefilterde tak', 'Filtered branch only')
                      : t(`+${otherBranchCount} uit andere takken`, `+${otherBranchCount} from other branches`)}
                  </button>
                )}
              </div>
              <div className="relative mt-2.5">
                <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[#9A958A]" />
                <input
                  type="text"
                  value={drawerFilter}
                  onChange={(e) => setDrawerFilter(e.target.value)}
                  placeholder={t('Filter op naam, jaar of gebeurtenis', 'Filter by name, year or event')}
                  className="w-full rounded-xl bg-[#F3F1EB] py-2 pr-3 pl-9 text-[16px] text-[#1C1A17] placeholder:text-[13px] placeholder:text-[#7B756A] focus:outline-none sm:text-xs sm:placeholder:text-xs focus:ring-1 focus:ring-[#1C1A17]"
                />
              </div>
            </div>}

            {/* People List with REAL Portrait Avatars + Probabilistic Confidence Score */}
            <div className="divide-y divide-[#F0EDE6] px-6 pb-32 lg:pb-8">
              {placePeopleList.map(({ person, events }) => (
                <button
                  key={person.id}
                  onClick={() => onSelectPerson(person.id)}
                  className="flex w-full items-start gap-3 py-3.5 text-left transition hover:bg-[#FAF9F5]"
                >
                  <PersonAvatar
                    person={person}
                    className="mt-0.5 h-10 w-10"
                    textClassName="font-serif-display text-sm font-semibold"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-medium text-[#1C1A17]">
                        {person.displayName}
                      </span>
                      <div className="flex shrink-0 items-center gap-1.5">
                        {typeof person.verificationScore === 'number' && (() => {
                          const conf = getConfidenceCategory(person.verificationScore, lang);
                          return (
                            <span
                              className={`inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[10px] font-medium whitespace-nowrap ${conf.pillCls}`}
                            >
                              <ShieldCheck className="h-2.5 w-2.5" />
                              {conf.label}
                            </span>
                          );
                        })()}
                        <ChevronRight className="h-3.5 w-3.5 text-[#ABA599]" />
                      </div>
                    </div>
                    <div className="text-[11px] text-[#7B756A]">
                      {describeRelationToRoot(rootId, person.id, peopleById, lang)}
                    </div>
                    {events.length > 0 && (
                      <div className="mt-1.5 space-y-1">
                        {events.slice(0, 3).map((ev) => (
                          <div key={ev.id} className="text-xs text-[#3C3933]">
                            <span className="font-medium">{ev.date || ev.year}</span>
                            <span className="text-[#8C867B]">
                              {' · '}
                              {formatEventTitle(ev, lang)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </button>
              ))}
            </div>
          </div>
        </aside>
      )}

      {/* Fullscreen Place Photo (artifacts open in the shared lightbox instead) */}
      {heroPreviewOpen && heroImage && !heroImage.artifactId && (
        <PlaceImagePreview
          image={{ ...heroImage, caption: heroImage.caption || selectedName }}
          onClose={closeHeroPreview}
        />
      )}
    </div>
  );
};

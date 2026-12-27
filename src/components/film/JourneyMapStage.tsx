import React, { useEffect, useMemo, useState } from 'react';
import { geoGraticule, geoMercator, geoPath, interpolateZoom, type GeoPermissibleObjects } from 'd3';
import { feature } from 'topojson-client';
import type { GeometryCollection, Topology } from 'topojson-specification';
import countries50 from 'world-atlas/countries-50m.json';
import countries10Url from 'world-atlas/countries-10m.json?url';
import type { FilmMapStop, StageProps } from '../../types/film';
import { ChapterFallback, FILM, FilmImg, Grain, SceneHeader, clamp01, easeInOut, easeOut, lerp, reveal, spring, stageRoot } from './ArchivalStages';

const SERIF = "'Newsreader', Georgia, serif";
type Atlas = Topology<{ countries: GeometryCollection }>;

/** One country outline with its bounds in degrees, so far-away countries are skipped cheaply. */
interface Shape {
  geo: GeoPermissibleObjects;
  box: [number, number, number, number];
}

function toShape(topo: Atlas, index: number): Shape {
  const geo = feature(topo, topo.objects.countries.geometries[index]);
  const box: Shape['box'] = [180, 90, -180, -90];
  const visit = (c: unknown): void => {
    if (!Array.isArray(c)) return;
    if (typeof c[0] !== 'number') return c.forEach(visit);
    box[0] = Math.min(box[0], c[0]);
    box[1] = Math.min(box[1], c[1]);
    box[2] = Math.max(box[2], c[0]);
    box[3] = Math.max(box[3], c[1]);
  };
  if ('geometry' in geo && geo.geometry && 'coordinates' in geo.geometry) visit(geo.geometry.coordinates);
  return { geo: geo as GeoPermissibleObjects, box };
}

/** Convert an atlas in slices of a few milliseconds, so a playing film never drops a frame for it. */
async function slice(topo: Atlas): Promise<Shape[]> {
  const out: Shape[] = [];
  const total = topo.objects.countries.geometries.length;
  while (out.length < total) {
    const until = performance.now() + 5;
    while (out.length < total && performance.now() < until) out.push(toShape(topo, out.length));
    await new Promise((r) => setTimeout(r, 12));
  }
  return out;
}

const COARSE = countries50 as unknown as Atlas;
const ready: { coarse?: Shape[]; fine?: Shape[] } = {};
let coarseJob: Promise<unknown> | null = null;
let fineJob: Promise<unknown> | null = null;

/** Regional maps get the 10m atlas; it is fetched once, and only when a map is that close. */
const loadFine = () =>
  (fineJob ??= fetch(countries10Url)
    .then((r) => (r.ok ? (r.json() as Promise<Atlas>) : Promise.reject(new Error(String(r.status)))))
    .then(slice)
    .then((shapes) => (ready.fine = shapes))
    .catch(() => {
      fineJob = null;
    }));

const isRegional = (stops: FilmMapStop[]) => {
  const lngs = stops.map((s) => s.lng);
  const lats = stops.map((s) => s.lat);
  return Math.max(...lngs) - Math.min(...lngs) < 9 && Math.max(...lats) - Math.min(...lats) < 6;
};

/** Called by the player while the scene before the map is on screen. */
export function warmJourney(stops: FilmMapStop[]) {
  if (stops.length === 0) return;
  if (isRegional(stops)) void loadFine();
  else if (!ready.coarse) coarseJob ??= slice(COARSE).then((shapes) => (ready.coarse = shapes));
}

const ORIENTATION: [string, string, number, number][] = [
  ['Amsterdam', 'Amsterdam', 52.37, 4.9],
  ['Rotterdam', 'Rotterdam', 51.92, 4.48],
  ['Utrecht', 'Utrecht', 52.09, 5.12],
  ['Groningen', 'Groningen', 53.22, 6.57],
  ['Zwolle', 'Zwolle', 52.52, 6.08],
  ['Arnhem', 'Arnhem', 51.98, 5.91],
  ['Eindhoven', 'Eindhoven', 51.44, 5.47],
  ['Middelburg', 'Middelburg', 51.5, 3.61],
  ['Antwerpen', 'Antwerp', 51.22, 4.4],
  ['Keulen', 'Cologne', 50.94, 6.96],
  ['Londen', 'London', 51.51, -0.13],
  ['Parijs', 'Paris', 48.86, 2.35],
  ['Berlijn', 'Berlin', 52.52, 13.4],
  ['Rome', 'Rome', 41.9, 12.5],
  ['Madrid', 'Madrid', 40.42, -3.7],
  ['Caïro', 'Cairo', 30.04, 31.24],
  ['New York', 'New York', 40.71, -74.0],
  ['Singapore', 'Singapore', 1.35, 103.82],
];
const SEAS: [string, string, number, number][] = [
  ['Noordzee', 'North Sea', 53.1, 3.4],
  ['IJsselmeer', 'IJsselmeer', 52.75, 5.37],
  ['Atlantische Oceaan', 'Atlantic Ocean', 40, -30],
  ['Indische Oceaan', 'Indian Ocean', -8, 78],
];

function kilometres(a: FilmMapStop, b: FilmMapStop): number {
  const rad = Math.PI / 180;
  const s =
    Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lng - a.lng) * rad) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(s));
}

type P2 = [number, number];
const mix = (a: P2, b: P2, t: number): P2 => [lerp(a[0], b[0], t), lerp(a[1], b[1], t)];

/** Base map units: a Mercator world that is 1000 wide. */
const WORLD = 1000;
const projection = geoMercator().scale(WORLD / (2 * Math.PI)).translate([WORLD / 2, WORLD / 2]);
const project = (lat: number, lng: number) => projection([lng, lat]) as P2;

/** The heavy geography; only its transform changes between frames. */
const Geography = React.memo<{ land: string; graticule: string }>(({ land, graticule }) => (
  <>
    <path d={graticule} fill="none" stroke={FILM.inkSoft} strokeOpacity={0.13} strokeWidth={1} vectorEffect="non-scaling-stroke" />
    <path d={land} fill="#F3ECDC" stroke={FILM.gold} strokeOpacity={0.28} strokeWidth={7} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    <path d={land} fill="#F8F3E7" stroke={FILM.ink} strokeOpacity={0.62} strokeWidth={1.1} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
  </>
));
Geography.displayName = 'Geography';

export const JourneyMapStage: React.FC<StageProps> = (props) => {
  const { scene, time, dims } = props;
  const stops = useMemo(() => scene.mapStops ?? [], [scene.mapStops]);
  if (stops.length === 0) return <ChapterFallback scene={scene} time={time} dims={dims} />;
  return <Journey {...props} stops={stops} />;
};

const Journey: React.FC<StageProps & { stops: FilmMapStop[] }> = ({ scene, stops, sceneProgress, time, voiceLevel, dims, lang }) => {
  const { w, h, unit, compact } = dims;
  const points = useMemo(() => stops.map((s) => project(s.lat, s.lng)), [stops]);

  // Free part of the frame, beside the photo card and above the subtitles.
  const view = compact
    ? { x: w * 0.5, y: (h - dims.safeBottom) * 0.74, w: w * 0.74, h: (h - dims.safeBottom) * 0.36 }
    : { x: w * 0.36, y: (h - dims.safeBottom) * 0.58, w: w * 0.5, h: (h - dims.safeBottom) * 0.56 };

  const flight = useMemo(() => {
    const xs = points.map((p) => p[0]);
    const ys = points.map((p) => p[1]);
    const aspect = view.w / view.h;
    // Widths are map units across the free area. One degree of longitude is 2.8 units; the Netherlands is about 10 wide.
    const fit = (list: P2[], floor: number) => {
      const lx = list.map((p) => p[0]);
      const ly = list.map((p) => p[1]);
      return Math.max(floor, Math.max(...lx) - Math.min(...lx), (Math.max(...ly) - Math.min(...ly)) * aspect);
    };
    const wide = fit(points, 8) * 1.22;
    const centre: P2 = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
    const near = Math.max(4.6, Math.min(26, wide * 0.42));
    const overview: [number, number, number] = [centre[0], centre[1], wide];
    const close = points.map((p): [number, number, number] => [p[0], p[1], near]);
    return {
      wide,
      centre,
      intro: interpolateZoom(stops.length === 1 ? [centre[0], centre[1], wide * 3.4] : overview, close[0]),
      legs: close.slice(1).map((c, i) => interpolateZoom(close[i], c)),
      outro: interpolateZoom(close[close.length - 1], stops.length === 1 ? [centre[0], centre[1], near * 0.72] : overview),
    };
    // The free area only depends on the frame size.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [points, stops.length, w, h, compact]);

  const regional = isRegional(stops);
  const [fine, setFine] = useState(ready.fine);
  useEffect(() => {
    if (!regional || fine) return;
    let live = true;
    void loadFine().then(() => live && setFine(ready.fine));
    return () => {
      live = false;
    };
  }, [regional, fine]);

  const geo = useMemo(() => {
    const shapes = (regional && fine) || (ready.coarse ??= COARSE.objects.countries.geometries.map((_, i) => toShape(COARSE, i)));
    const reach = flight.wide * (stops.length === 1 ? 5 : 2.6) + 10;
    const [cx, cy] = flight.centre;
    // Clip to what the camera can ever see; that keeps the path light enough to redraw every frame.
    const local = geoMercator()
      .scale(projection.scale())
      .translate(projection.translate())
      .precision(0.02)
      .clipExtent([
        [cx - reach, cy - reach],
        [cx + reach, cy + reach],
      ]);
    const path = geoPath(local).digits(4);
    const step: [number, number] = regional ? [1, 1] : [10, 10];
    const [west, north] = projection.invert!([cx - reach, cy - reach]) ?? [-180, 85];
    const [east, south] = projection.invert!([cx + reach, cy + reach]) ?? [180, -85];
    const everywhere = reach > WORLD / 3;
    const near = shapes.filter(({ box }) => everywhere || (box[0] <= east && box[2] >= west && box[1] <= north && box[3] >= south));
    return {
      land: near.map((s) => path(s.geo) ?? '').join(''),
      graticule: path(geoGraticule().step(step).extent([[-180, -80], [180, 80.1]])()) ?? '',
    };
  }, [fine, flight, stops.length, regional]);

  /* Camera: intro, dwell on a stop, fly a leg, dwell, ... , pull back. */
  const n = stops.length;
  const INTRO = 0.7;
  const DWELL = 1;
  const LEG = 1.25;
  const OUTRO = 0.8;
  const total = INTRO + n * DWELL + (n - 1) * LEG + OUTRO;
  let c = sceneProgress * total;
  let cam: [number, number, number];
  let leg = 0;
  let along = 0;
  if (c < INTRO) {
    cam = flight.intro(easeInOut(c / INTRO));
  } else {
    c -= INTRO;
    const cycle = DWELL + LEG;
    leg = Math.min(n - 1, Math.floor(c / cycle));
    const inside = c - leg * cycle;
    if (leg < n - 1) {
      along = easeInOut((inside - DWELL) / LEG);
      cam = flight.legs[leg](along);
    } else {
      cam = flight.outro(easeInOut((inside - DWELL) / OUTRO));
    }
  }
  const active = along > 0.6 ? leg + 1 : leg;
  const k = (view.w / cam[2]) * (1 + Math.sin(sceneProgress * Math.PI) * 0.02);
  const toScreen = (p: P2): P2 => [view.x + (p[0] - cam[0]) * k, view.y + (p[1] - cam[1]) * k];
  const screen = points.map(toScreen);

  /* Route: arcs in screen space, so dash lengths stay constant while the camera zooms. */
  const arcs = screen.slice(1).map((q, i) => {
    const p = screen[i];
    const bend = (i % 2 ? -1 : 1) * 0.2;
    const ctrl: P2 = [(p[0] + q[0]) / 2 + (q[1] - p[1]) * bend, (p[1] + q[1]) / 2 - (q[0] - p[0]) * bend];
    const drawn = i < leg ? 1 : i === leg ? along : 0;
    const c1 = mix(p, ctrl, drawn);
    const tip = mix(c1, mix(ctrl, q, drawn), drawn);
    return { p, q, ctrl, c1, tip, drawn };
  });
  const lengths = useMemo(() => stops.slice(1).map((s, i) => kilometres(stops[i], s)), [stops]);
  const travelled = lengths.reduce((sum, km, i) => sum + km * (i < leg ? 1 : i === leg ? along : 0), 0);
  const traveller = arcs[leg] && along > 0 && along < 1 ? arcs[leg].tip : screen[Math.min(leg, n - 1)];

  const yearOf = (s: FilmMapStop | undefined) => Number(/\d{4}/.exec(s?.year ?? '')?.[0]) || null;
  const y0 = yearOf(stops[leg]);
  const y1 = yearOf(stops[leg + 1]);
  const year = y0 && y1 && y1 >= y0 ? Math.round(lerp(y0, y1, along)) : along > 0.6 ? y1 : y0;

  /* Names: the active stop always, the others only where they do not touch. */
  const shown: P2[] = [screen[active]];
  const labelled = stops.map((_, i) => {
    if (i === active) return true;
    const free = shown.every((p) => Math.abs(p[0] - screen[i][0]) > unit * 8 || Math.abs(p[1] - screen[i][1]) > unit * 2.2);
    if (free) shown.push(screen[i]);
    return free;
  });
  const names = (list: typeof ORIENTATION, sea: boolean) =>
    list.map(([nl, en, lat, lng]) => {
      const [x, y] = toScreen(project(lat, lng));
      if (x < 0 || x > w || y < 0 || y > h) return null;
      if (shown.some((p) => Math.abs(p[0] - x) < unit * 7 && Math.abs(p[1] - y) < unit * 2.4)) return null;
      return (
        <div key={en} style={{ position: 'absolute', left: x, top: y, transform: 'translate(-50%, -50%)', fontSize: sea ? '1em' : '0.72em', fontFamily: sea ? SERIF : undefined, fontStyle: sea ? 'italic' : undefined, letterSpacing: sea ? '0.16em' : undefined, color: sea ? '#6F8F8C' : '#8A7F6D', whiteSpace: 'nowrap' }}>
          {!sea && <span style={{ position: 'absolute', left: '50%', top: '-0.5em', width: 3, height: 3, borderRadius: 3, background: '#8A7F6D' }} />}
          <span style={{ position: 'relative', top: sea ? 0 : '0.45em' }}>{lang === 'nl' ? nl : en}</span>
        </div>
      );
    });

  const stop = stops[active];
  const arrived = active === 0 ? time - 0.7 : ((sceneProgress * total - INTRO - active * (DWELL + LEG) + LEG * 0.35) / total) * scene.duration;
  const card = spring(arrived, 0.9, 5);

  return (
    <div style={stageRoot(unit, 'linear-gradient(160deg, #D5DFD9, #C3D2CD)', FILM.ink)}>
      <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} style={{ position: 'absolute', inset: 0 }}>
        <g transform={`translate(${view.x - cam[0] * k} ${view.y - cam[1] * k}) scale(${k})`}>
          <Geography land={geo.land} graticule={geo.graticule} />
        </g>
      </svg>
      <div style={{ position: 'absolute', inset: 0, background: 'radial-gradient(ellipse at 40% 50%, rgba(247,244,238,0) 45%, rgba(163,140,95,0.35))', pointerEvents: 'none' }} />
      <Grain time={time} opacity={0.18} />
      {names(SEAS, true)}
      {names(ORIENTATION, false)}

      <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} style={{ position: 'absolute', inset: 0 }}>
        {arcs.map((r, i) =>
          r.drawn > 0 ? (
            <g key={i} fill="none" strokeLinecap="round">
              <path d={`M${r.p}Q${r.ctrl} ${r.q}`} stroke={FILM.gold} strokeOpacity={0.35 + voiceLevel * 0.2} strokeWidth={unit * 0.62} pathLength={1} strokeDasharray={1} strokeDashoffset={1 - r.drawn} />
              <path d={`M${r.p}Q${r.c1} ${r.tip}`} stroke={FILM.terracotta} strokeWidth={unit * 0.2} strokeDasharray={`${unit * 0.05} ${unit * 0.46}`} strokeDashoffset={-time * unit * 0.5} />
            </g>
          ) : null
        )}
        {screen.map(([x, y], i) => {
          const on = i === active;
          const visited = i <= active;
          const pulse = (time * 0.7 + i * 0.3) % 1;
          return (
            <g key={i} transform={`translate(${x} ${y})`} opacity={reveal(time, 0.2 + i * 0.12, 0.6)}>
              {on && <circle r={unit * (0.5 + pulse * 2.6)} fill="none" stroke={FILM.terracotta} strokeWidth={1.5} opacity={(1 - pulse) * 0.8} />}
              {on && (
                <g transform={`rotate(${time * 14}) scale(${unit})`}>
                  {[0, 90, 180, 270].map((a) => (
                    <path key={a} d="M0 -1.75L0.24 -1.05L-0.24 -1.05Z" fill={FILM.green} transform={`rotate(${a})`} />
                  ))}
                  <circle r={0.98} fill="none" stroke={FILM.green} strokeWidth={0.07} />
                </g>
              )}
              <circle r={unit * (on ? 0.52 : 0.34)} fill={visited ? FILM.terracotta : FILM.paper} stroke={FILM.paper} strokeWidth={unit * 0.14} />
            </g>
          );
        })}
        {along > 0 && along < 1 && (
          <g transform={`translate(${traveller})`}>
            <circle r={unit * (1.1 + voiceLevel * 0.6)} fill={FILM.gold} opacity={0.35} />
            <circle r={unit * 0.42} fill={FILM.ink} stroke={FILM.paper} strokeWidth={unit * 0.12} />
          </g>
        )}
      </svg>
      {stops.map((s, i) =>
        labelled[i] ? (
          <div key={i} style={{ position: 'absolute', left: Math.max(unit * 4.5, Math.min(w - unit * 4.5, screen[i][0])), top: screen[i][1] + unit * (i === active ? 2 : 0.8), transform: 'translateX(-50%)', opacity: reveal(time, 0.4 + i * 0.12), fontFamily: SERIF, fontSize: i === active ? '1.2em' : '0.95em', whiteSpace: 'nowrap', background: 'rgba(248,243,231,0.9)', padding: '0.05em 0.5em', borderRadius: '0.25em' }}>
            {s.name}
          </div>
        ) : null
      )}

      {/* Title plate */}
      <div style={{ position: 'absolute', left: compact ? 0 : '2.6em', top: compact ? 0 : '2.6em', right: compact ? 0 : undefined, maxWidth: compact ? undefined : '30em', padding: compact ? '1.3em 1.5em 1em' : '1.1em 1.6em 1.2em', background: 'rgba(247,244,238,0.95)' }}>
        <SceneHeader scene={{ ...scene, subline: compact ? undefined : scene.subline }} time={time} color={FILM.ink} accent={FILM.terracotta} muted={FILM.inkSoft} big={compact ? 1.6 : 2.2} small={1.3} />
      </div>

      {/* Photo card of the active stop, with the distance and year counter below it */}
      <div style={compact ? undefined : { position: 'absolute', right: '2.6em', top: '2.6em', width: '21em' }}>
      <div
        key={active}
        style={{
          ...(compact ? { position: 'absolute', left: '1.2em', right: '1.2em', top: '7.4em' } : undefined),
          background: FILM.paper,
          padding: compact ? '0.5em' : '0.7em 0.7em 1em',
          boxShadow: '0 1.2em 3em rgba(27,25,23,0.26)',
          display: compact ? 'flex' : 'block',
          gap: '0.9em',
          alignItems: 'center',
          opacity: clamp01(card * 1.3),
          transform: `translate3d(${compact ? 0 : (1 - card) * 5}em, ${compact ? (1 - card) * -2 : 0}em, 0) rotate(${compact ? 0 : lerp(4, 0.8, card)}deg)`,
        }}
      >
        <div style={{ overflow: 'hidden', width: compact ? '9.5em' : '100%', height: compact ? '7.4em' : '12.5em', flexShrink: 0, background: FILM.paperDeep, display: stop.imageUrl ? 'block' : 'none' }}>
          <FilmImg src={stop.imageUrl} alt={stop.name} style={{ width: '100%', height: '100%', objectFit: 'cover', transform: `scale(${1.05 + clamp01(arrived / 8) * 0.12})` }} />
        </div>
        <div style={{ minWidth: 0, padding: compact ? 0 : '0.8em 0.4em 0' }}>
          <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: '0.8em', flexWrap: 'wrap' }}>
            <span style={{ fontFamily: SERIF, fontSize: compact ? '1.2em' : '1.45em', lineHeight: 1.15 }}>{stop.name}</span>
            {stop.year && <span style={{ fontSize: '0.86em', color: FILM.terracotta, fontWeight: 600 }}>{stop.year}</span>}
          </div>
          {stop.label && <div style={{ marginTop: '0.3em', fontSize: '0.82em', lineHeight: 1.4, color: FILM.inkSoft }}>{stop.label}</div>}
        </div>
      </div>

      {n > 1 && (
        <div style={{ ...(compact ? { position: 'absolute', left: '1.2em', top: `calc(100% - ${dims.safeBottom}px - 3.4em)` } : { marginTop: '0.9em', justifyContent: 'space-between' }), display: 'flex', gap: '1.4em', padding: '0.5em 0.9em', background: FILM.green, color: FILM.paper, fontSize: '0.85em', fontVariantNumeric: 'tabular-nums', opacity: easeOut((time - 0.8) / 0.8) }}>
          <span>{Math.round(travelled).toLocaleString(lang === 'nl' ? 'nl-NL' : 'en-GB')} km {lang === 'nl' ? 'hemelsbreed' : 'as the crow flies'}</span>
          {year && <span style={{ color: FILM.goldLight }}>{year}</span>}
        </div>
      )}
      </div>
    </div>
  );
};

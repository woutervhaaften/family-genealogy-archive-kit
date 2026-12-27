import { useArchiveConfig } from '../../utils/archiveConfig';
import React, { useEffect, useMemo, useState } from 'react';
import type { FilmLegacyNode, FilmMilestone, FilmPersonRef, StageProps } from '../../types/film';

/* ------------------------------------------------------------------ */
/* Motion kit, shared by every stage                                   */
/* ------------------------------------------------------------------ */

export const FILM = {
  paper: '#F7F4EE',
  paperDeep: '#EAE3D3',
  green: '#1F514C',
  greenDeep: '#143733',
  terracotta: '#A3583B',
  ink: '#1B1917',
  inkSoft: '#5B5347',
  gold: '#C49A45',
  goldLight: '#E6CB8D',
} as const;

const SERIF = "'Newsreader', Georgia, serif";
const DISPLAY = "'Cormorant Garamond', Georgia, serif";

export const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const easeOut = (x: number) => 1 - Math.pow(1 - clamp01(x), 3);
export const easeInOut = (x: number) => {
  const t = clamp01(x);
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
};
/** Damped spring from 0 to 1 with a small overshoot; `t` in seconds. */
export const spring = (t: number, hz = 1.15, damping = 5.2) =>
  t <= 0 ? 0 : 1 - Math.exp(-damping * t) * (Math.cos(2 * Math.PI * hz * t) + (damping / (2 * Math.PI * hz)) * Math.sin(2 * Math.PI * hz * t));
/** Eased 0..1 that starts at `delay` seconds and takes `length` seconds. */
export const reveal = (time: number, delay: number, length = 0.8) => easeOut((time - delay) / length);

export const stageRoot = (unit: number, background: string, color: string): React.CSSProperties => ({
  position: 'absolute',
  inset: 0,
  overflow: 'hidden',
  fontSize: unit,
  background,
  color,
});

/** An image that steps aside when it is missing or outside the viewer's branches. */
export const FilmImg: React.FC<{
  src?: string;
  style?: React.CSSProperties;
  alt?: string;
  fallback?: React.ReactNode;
  onReady?: (img: HTMLImageElement) => void;
  onMissing?: () => void;
}> = ({ src, style, alt = '', fallback = null, onReady, onMissing }) => {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  if (!src || failed) return <>{fallback}</>;
  return (
    <img
      src={src}
      alt={alt}
      draggable={false}
      decoding="async"
      style={style}
      onError={() => {
        setFailed(true);
        onMissing?.();
      }}
      onLoad={(e) => onReady?.(e.currentTarget)}
    />
  );
};

let grainUrl: string | null = null;
function getGrain(): string {
  if (grainUrl !== null) return grainUrl;
  const c = document.createElement('canvas');
  c.width = c.height = 160;
  const g = c.getContext('2d');
  if (!g) return (grainUrl = '');
  const d = g.createImageData(160, 160);
  for (let i = 0; i < d.data.length; i += 4) {
    const v = Math.random() * 255;
    d.data[i] = d.data[i + 1] = d.data[i + 2] = v;
    d.data[i + 3] = 46;
  }
  g.putImageData(d, 0, 0);
  return (grainUrl = `url(${c.toDataURL()})`);
}

/** Film grain at twelve frames a second, like a projected print. */
export const Grain: React.FC<{ time: number; opacity?: number }> = ({ time, opacity = 0.35 }) => {
  const f = Math.floor(time * 12);
  return (
    <div
      style={{
        position: 'absolute',
        inset: -160,
        opacity,
        backgroundImage: getGrain(),
        transform: `translate3d(${((f * 67) % 160) - 80}px, ${((f * 41) % 160) - 80}px, 0)`,
        pointerEvents: 'none',
      }}
    />
  );
};

export const Vignette: React.FC<{ strength?: number }> = ({ strength = 0.6 }) => (
  <div
    style={{
      position: 'absolute',
      inset: 0,
      pointerEvents: 'none',
      background: `radial-gradient(ellipse at 50% 44%, rgba(27,25,23,0) 42%, rgba(27,25,23,${strength}) 100%)`,
    }}
  />
);

/** Words glide in one after the other. */
export const KineticText: React.FC<{
  text: string;
  time: number;
  delay?: number;
  stagger?: number;
  style?: React.CSSProperties;
  as?: 'h2' | 'p' | 'div';
}> = ({ text, time, delay = 0, stagger = 0.075, style, as: Tag = 'div' }) => {
  const words = useMemo(() => text.split(/\s+/).filter(Boolean), [text]);
  return (
    <Tag style={{ margin: 0, textWrap: 'balance', overflowWrap: 'break-word', ...style }}>
      {words.map((w, i) => {
        const p = reveal(time, delay + i * stagger, 0.75);
        return (
          <React.Fragment key={i}>
            <span
              style={{
                display: 'inline-block',
                maxWidth: '100%',
                opacity: p,
                transform: p < 1 ? `translate3d(0, ${(1 - p) * 0.62}em, 0) rotate(${(1 - p) * 2.4}deg)` : undefined,
              }}
            >
              {w}
            </span>{' '}
          </React.Fragment>
        );
      })}
    </Tag>
  );
};

/** Headline size that keeps long archive titles inside their column. */
const fitSize = (text: string, big: number, small: number, from = 18, to = 80) =>
  lerp(big, small, clamp01((text.length - from) / (to - from)));

export const Eyebrow: React.FC<{ text: string; time: number; color: string; centered?: boolean }> = ({ text, time, color, centered }) => {
  if (!text) return null;
  const p = reveal(time, 0.1, 0.9);
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: centered ? 'center' : undefined, gap: '0.8em', opacity: p }}>
      <span style={{ height: 1, width: `${p * 2.6}em`, background: color, flexShrink: 0 }} />
      <span style={{ fontSize: '0.72em', letterSpacing: `${lerp(0.34, 0.16, p)}em`, textTransform: 'uppercase', color, fontWeight: 500, lineHeight: 1.45, textWrap: 'balance' }}>
        {text}
      </span>
      {centered && <span style={{ height: 1, width: `${p * 2.6}em`, background: color, flexShrink: 0 }} />}
    </div>
  );
};

export const SceneHeader: React.FC<{
  scene: StageProps['scene'];
  time: number;
  color: string;
  accent: string;
  muted: string;
  big?: number;
  small?: number;
}> = ({ scene, time, color, accent, muted, big = 2.7, small = 1.6 }) => (
  <>
    <Eyebrow text={scene.eyebrow} time={time} color={accent} />
    {scene.headline && (
      <KineticText
        as="h2"
        text={scene.headline}
        time={time}
        delay={0.2}
        style={{ fontFamily: SERIF, fontWeight: 400, fontSize: `${fitSize(scene.headline, big, small)}em`, lineHeight: 1.1, color, marginTop: '0.3em' }}
      />
    )}
    {scene.subline && (
      <div style={{ marginTop: '0.6em', fontSize: '0.95em', lineHeight: 1.45, color: muted, opacity: reveal(time, 0.6) }}>{scene.subline}</div>
    )}
  </>
);

export const Medallion: React.FC<{
  person: Pick<FilmPersonRef, 'portrait' | 'initials' | 'name'>;
  size: string;
  ring: string;
  zoom?: number;
  radius?: string;
  tint?: string;
  style?: React.CSSProperties;
}> = ({ person, size, ring, zoom = 1, radius = '50%', tint = FILM.paperDeep, style }) => (
  <div
    style={{
      width: size,
      height: size,
      borderRadius: radius,
      overflow: 'hidden',
      background: tint,
      border: `0.16em solid ${ring}`,
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
      ...style,
    }}
  >
    <FilmImg
      src={person.portrait}
      alt={person.name}
      style={{ width: '100%', height: '100%', objectFit: 'cover', objectPosition: '50% 22%', transform: `scale(${zoom})` }}
      fallback={<span style={{ fontFamily: DISPLAY, fontSize: '2.3em', color: FILM.green, letterSpacing: '0.04em' }}>{person.initials}</span>}
    />
  </div>
);

/* ------------------------------------------------------------------ */
/* 1. Chapter title                                                    */
/* ------------------------------------------------------------------ */

/** Mechanical counter: every wheel turns only while the wheel below it passes nine. */
const Odometer: React.FC<{ value: number; style?: React.CSSProperties }> = ({ value, style }) => (
  <div style={{ display: 'flex', lineHeight: 1, fontVariantNumeric: 'tabular-nums lining-nums', ...style }} aria-hidden>
    {[1000, 100, 10, 1].map((unit) => {
      const whole = Math.floor(value / unit);
      const below = unit === 1 ? value - Math.floor(value) : (value % unit) / unit;
      const threshold = unit === 1 ? 0 : 1 - 1 / unit;
      const turn = below <= threshold ? 0 : (below - threshold) / (1 - threshold);
      const pos = (whole % 10) + turn;
      return (
        <div key={unit} style={{ height: '1em', width: '0.56em', overflow: 'hidden', position: 'relative' }}>
          <div style={{ transform: `translate3d(0, ${-pos}em, 0)` }}>
            {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 0].map((d, i) => (
              <div key={i} style={{ height: '1em', textAlign: 'center' }}>
                {d}
              </div>
            ))}
          </div>
        </div>
      );
    })}
  </div>
);

export const ChapterTitleStage: React.FC<StageProps> = ({ scene, sceneProgress, time, dims, accent, voiceLevel }) => {
  const { yearStart, yearEnd, portrait } = scene;
  const count = yearStart && yearEnd ? lerp(yearStart, yearEnd, easeInOut((time - 0.25) / Math.min(4.2, scene.duration * 0.6))) : null;
  const line = reveal(time, 0.35, 1.7);
  const side = portrait && !dims.compact;
  return (
    <div style={stageRoot(dims.unit, FILM.ink, FILM.paper)}>
      <FilmImg
        src={scene.imageUrl}
        style={{
          position: 'absolute',
          inset: 0,
          width: '100%',
          height: '100%',
          objectFit: 'cover',
          opacity: 0.8,
          filter: 'sepia(0.35) saturate(0.85)',
          transform: `scale(${1.05 + sceneProgress * 0.13}) translate3d(${lerp(1.2, -1.2, sceneProgress)}%, ${lerp(0.8, -0.8, sceneProgress)}%, 0)`,
        }}
      />
      <div style={{ position: 'absolute', inset: 0, background: `linear-gradient(180deg, rgba(27,25,23,0.34), rgba(27,25,23,0.62) 55%, rgba(27,25,23,0.92)), radial-gradient(circle at ${20 + sceneProgress * 45}% 30%, ${accent}66, transparent 58%)` }} />
      <Grain time={time} opacity={0.28} />
      <Vignette />
      <div
        style={{
          position: 'absolute',
          left: dims.compact ? '1.5em' : '5em',
          right: dims.compact ? '1.5em' : '5em',
          top: dims.compact ? '1.5em' : '2em',
          bottom: dims.safeBottom,
          display: 'flex',
          flexDirection: side ? 'row' : 'column',
          alignItems: side ? 'center' : dims.compact ? 'center' : 'flex-start',
          justifyContent: 'center',
          gap: side ? '4em' : '1.4em',
          textAlign: dims.compact ? 'center' : 'left',
        }}
      >
        {portrait && (
          <div style={{ position: 'relative', transform: `translate3d(0, ${(1 - spring(time - 0.15)) * 2}em, 0) scale(${0.86 + 0.14 * spring(time - 0.15)})`, opacity: reveal(time, 0.1, 0.5) }}>
            <Medallion
              person={portrait}
              size={side ? '15em' : '8.5em'}
              ring={FILM.gold}
              zoom={1 + sceneProgress * 0.1}
              radius={side ? '8em 8em 0.6em 0.6em' : '50%'}
              style={{ height: side ? '19em' : '8.5em', boxShadow: `0 1.4em 3.4em rgba(0,0,0,0.5), 0 0 ${1 + voiceLevel * 2.4}em rgba(196,154,69,${0.16 + voiceLevel * 0.3})` }}
            />
          </div>
        )}
        <div style={{ minWidth: 0, maxWidth: side ? '34em' : '48em' }}>
          {count !== null && (
            <Odometer value={count} style={{ fontFamily: DISPLAY, fontSize: dims.compact ? '3.6em' : '5.4em', color: FILM.goldLight, marginBottom: '0.22em', opacity: reveal(time, 0.05), justifyContent: dims.compact ? 'center' : 'flex-start' }} />
          )}
          <Eyebrow text={scene.eyebrow} time={time} color={FILM.goldLight} centered={dims.compact} />
          <KineticText
            as="h2"
            text={scene.headline}
            time={time}
            delay={0.35}
            stagger={0.11}
            style={{ marginTop: '0.32em', fontFamily: SERIF, fontWeight: 400, fontSize: `${dims.compact ? fitSize(scene.headline, 2.5, 1.6) : fitSize(scene.headline, 4, 2.3)}em`, lineHeight: 1.06 }}
          />
          <div style={{ height: 1, background: `linear-gradient(90deg, ${FILM.gold}, rgba(196,154,69,0.1))`, transform: `scaleX(${line})`, transformOrigin: dims.compact ? '50% 50%' : '0 50%', margin: '1.2em 0 1em' }} />
          {scene.subline && <KineticText text={scene.subline} time={time} delay={0.95} stagger={0.03} style={{ fontSize: dims.compact ? '1em' : '1.15em', lineHeight: 1.5, color: '#DDD3C1', maxWidth: '38em' }} />}
          {scene.sourceLabel && <div style={{ marginTop: '1em', fontSize: '0.75em', lineHeight: 1.45, color: '#B9AE9B', opacity: reveal(time, 1.6) }}>{scene.sourceLabel}</div>}
        </div>
      </div>
    </div>
  );
};

/* ------------------------------------------------------------------ */
/* 2. Archival zoom                                                    */
/* ------------------------------------------------------------------ */

/** Amber marker that sweeps along the text, line after line. */
const MarkedText: React.FC<{ text: string; progress: number; style?: React.CSSProperties }> = ({ text, progress, style }) => {
  const words = useMemo(() => text.split(/\s+/).filter(Boolean), [text]);
  return (
    <p style={{ margin: 0, ...style }}>
      {words.map((w, i) => {
        const p = clamp01(progress * words.length - i);
        return (
          <span
            key={i}
            style={{
              backgroundImage: 'linear-gradient(180deg, transparent 14%, rgba(224,170,62,0.62) 14%, rgba(196,154,69,0.55) 88%, transparent 88%)',
              backgroundRepeat: 'no-repeat',
              backgroundSize: `${p * 100}% 100%`,
              padding: '0.06em 0',
            }}
          >
            {w}{' '}
          </span>
        );
      })}
    </p>
  );
};

/** Part of a scan that carries the document, in fractions of the image; blank page margins are left out. */
interface Trim {
  x: number;
  y: number;
  w: number;
  h: number;
}
const FULL_SCAN: Trim = { x: 0, y: 0, w: 1, h: 1 };

function trimScan(img: HTMLImageElement): Trim {
  const N = 72;
  try {
    const c = document.createElement('canvas');
    c.width = c.height = N;
    const g = c.getContext('2d', { willReadFrequently: true });
    if (!g) return FULL_SCAN;
    g.drawImage(img, 0, 0, N, N);
    const { data } = g.getImageData(0, 0, N, N);
    let [x0, y0, x1, y1] = [N, N, -1, -1];
    for (let i = 0; i < N * N; i++) {
      if (Math.min(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]) > 243) continue;
      const x = i % N;
      const y = Math.floor(i / N);
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
    const box = { x: x0 / N, y: y0 / N, w: (x1 - x0 + 1) / N, h: (y1 - y0 + 1) / N };
    // Only cut clearly empty margins; an ordinary sheet keeps its own edges.
    return box.w > 0.2 && box.h > 0.15 && box.w * box.h < 0.72 ? box : FULL_SCAN;
  } catch {
    return FULL_SCAN;
  }
}

export const ArchivalZoomStage: React.FC<StageProps> = ({ scene, sceneProgress, time, dims, lang }) => {
  const [scan, setScan] = useState({ ratio: 0.75, trim: FULL_SCAN });
  const { ratio, trim } = scan;
  const { unit, compact } = dims;
  const card = !scene.imageUrl ? scene.recordCard : undefined;

  // The scan fills its box without cropping: evidence stays complete until the camera pushes in.
  const boxW = compact ? dims.w - unit * 3 : dims.w * 0.52;
  const boxH = compact ? (dims.h - dims.safeBottom) * 0.46 : dims.h - dims.safeBottom - unit * 3.2;
  const w = Math.min(boxW, boxH * ratio);
  const h = w / ratio;

  const box = scene.focusBox && {
    x: (scene.focusBox.x - trim.x * 100) / trim.w,
    y: (scene.focusBox.y - trim.y * 100) / trim.h,
    w: scene.focusBox.w / trim.w,
    h: scene.focusBox.h / trim.h,
  };
  const push = easeInOut((sceneProgress - 0.14) / 0.6);
  const zoom = box ? Math.min(2.3, Math.max(1.25, 74 / Math.max(box.w, box.h * 1.4))) : 1.32;
  const fx = box ? box.x + box.w / 2 : 50;
  const fy = box ? box.y + box.h / 2 : 42;
  const scale = lerp(1, zoom, push);
  // Centre the detail, but never slide past the edge of the scan.
  const slide = (at: number) => Math.max(-1, Math.min(1, ((50 - at) * zoom) / (50 * (zoom - 1)))) * 50 * (scale - 1);
  const tx = slide(fx);
  const ty = slide(fy);
  const arrive = spring(time - 0.1);
  const tilt = 1 - push * 0.55;
  const sweep = easeInOut((time - 1.3) / Math.min(4.2, Math.max(2, scene.duration * 0.42)));
  const stamp = spring(time - 1.1, 1.8, 8);

  return (
    <div style={stageRoot(unit, `radial-gradient(ellipse at 34% 34%, #3A332A, ${FILM.ink} 72%)`, FILM.paper)}>
      <Grain time={time} opacity={0.26} />
      <div style={{ position: 'absolute', inset: '-20%', background: 'radial-gradient(circle at 50% 50%, rgba(230,203,141,0.2), transparent 42%)', transform: `translate3d(${lerp(-26, 6, sceneProgress)}%, ${lerp(-12, 4, sceneProgress)}%, 0)` }} />
      <div
        style={{
          position: 'absolute',
          inset: 0,
          bottom: dims.safeBottom,
          display: 'flex',
          flexDirection: compact ? 'column' : 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: compact ? '1.2em' : '3em',
          padding: compact ? '1.2em 1.4em 0' : '1.6em 3em 0',
        }}
      >
        <div style={{ width: boxW, height: compact ? boxH : '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', perspective: '75em', flexShrink: 0 }}>
          <div
            style={{
              position: 'relative',
              transform: `translate3d(0, ${(1 - arrive) * 7}em, 0) rotateY(${lerp(-15, 6, sceneProgress) * tilt}deg) rotateX(${lerp(9, -3, sceneProgress) * tilt}deg) scale(${0.94 + 0.06 * arrive})`,
              opacity: reveal(time, 0, 0.5),
              boxShadow: '0 2.2em 4.4em rgba(0,0,0,0.55)',
            }}
          >
            {card ? (
              <div style={{ width: Math.min(boxW, unit * 31), background: FILM.paper, color: FILM.ink, padding: '2em 2.1em 2.2em', borderTop: `0.35em solid ${FILM.terracotta}`, transform: `scale(${1 + push * 0.05})` }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.72em', letterSpacing: '0.14em', textTransform: 'uppercase', color: FILM.terracotta, borderBottom: '1px solid #CFC3AC', paddingBottom: '0.7em' }}>
                  <span>{lang === 'nl' ? 'Bronkaart' : 'Source card'}</span>
                  {card.year && <span>{card.year}</span>}
                </div>
                <div style={{ marginTop: '1em', fontFamily: SERIF, fontSize: `${fitSize(card.title, 1.5, 1.1, 40, 130)}em`, lineHeight: 1.25 }}>{card.title}</div>
                {card.repository && <div style={{ marginTop: '0.9em', fontSize: '0.86em', lineHeight: 1.45, color: FILM.inkSoft }}>{card.repository}</div>}
              </div>
            ) : (
              <div style={{ width: w, height: h, overflow: 'hidden', background: FILM.paperDeep, border: `0.4em solid ${FILM.paper}`, boxSizing: 'content-box' }}>
                <div style={{ position: 'relative', width: '100%', height: '100%', transform: `translate3d(${tx}%, ${ty}%, 0) scale(${scale})` }}>
                  <FilmImg src={scene.imageUrl} alt={scene.headline} onReady={(img) => {
                      const cut = trimScan(img);
                      setScan({ trim: cut, ratio: (img.naturalWidth * cut.w) / Math.max(1, img.naturalHeight * cut.h) });
                    }} style={{ position: 'absolute', left: `${(-trim.x / trim.w) * 100}%`, top: `${(-trim.y / trim.h) * 100}%`, width: `${100 / trim.w}%`, height: `${100 / trim.h}%`, maxWidth: 'none', display: 'block' }} fallback={<div style={{ padding: '2em', color: FILM.ink, fontFamily: SERIF, fontSize: '1.2em' }}>{scene.headline}</div>} />
                  {box && (
                    <div style={{ position: 'absolute', left: `${box.x}%`, top: `${box.y}%`, width: `${box.w}%`, height: `${box.h}%`, background: 'rgba(224,170,62,0.32)', boxShadow: `inset 0 0 0 1px rgba(163,88,59,${push * 0.7})`, transform: `scaleX(${easeInOut((sceneProgress - 0.34) / 0.3)})`, transformOrigin: '0 50%' }} />
                  )}
                </div>
              </div>
            )}
            <div
              style={{
                position: 'absolute',
                right: '-1em',
                top: '-1em',
                padding: '0.5em 0.85em',
                border: `0.14em solid ${FILM.terracotta}`,
                color: '#F2CDBB',
                background: 'rgba(80,36,22,0.88)',
                fontSize: '0.72em',
                letterSpacing: '0.16em',
                fontWeight: 600,
                textTransform: 'uppercase',
                transform: `rotate(6deg) scale(${lerp(1.9, 1, stamp)})`,
                opacity: clamp01((time - 1.1) * 6),
              }}
            >
              {lang === 'nl' ? 'Archief' : 'Archive'}
            </div>
          </div>
        </div>
        <div style={{ flex: compact ? undefined : 1, minWidth: 0, maxWidth: compact ? '100%' : '25em' }}>
          <SceneHeader scene={scene} time={time} color={FILM.paper} accent={FILM.goldLight} muted="#CFC4B0" big={compact ? 1.7 : 2.3} small={compact ? 1.15 : 1.4} />
          {scene.highlightText && (
            <div style={{ marginTop: compact ? '0.8em' : '1.3em', background: FILM.paper, color: FILM.ink, padding: compact ? '0.7em 0.9em' : '1em 1.2em', borderLeft: `0.22em solid ${FILM.gold}`, opacity: reveal(time, 0.8), transform: `translate3d(${(1 - reveal(time, 0.8)) * 2}em, 0, 0)` }}>
              <MarkedText text={scene.highlightText} progress={sweep} style={{ fontFamily: SERIF, fontSize: `${fitSize(scene.highlightText, compact ? 1.05 : 1.25, compact ? 0.88 : 1, 60, 170)}em`, lineHeight: 1.45 }} />
            </div>
          )}
          {scene.sourceLabel && <div style={{ marginTop: '0.9em', fontSize: '0.75em', lineHeight: 1.45, color: '#B9AE9B', opacity: reveal(time, 1.5) }}>{lang === 'nl' ? 'Bron' : 'Source'}: {scene.sourceLabel}</div>}
        </div>
      </div>
    </div>
  );
};

/* ------------------------------------------------------------------ */
/* 3. Voice quote                                                      */
/* ------------------------------------------------------------------ */

const Waveform: React.FC<{ fft: Float32Array; level: number; color: string; height: string }> = ({ fft, level, color, height }) => {
  // Mirror around the centre: low, strong bands in the middle.
  const bars = Array.from({ length: 24 }, (_, i) => {
    const d = Math.abs(i - 11.5);
    return fft[Math.min(23, Math.floor(d * 1.7))] * (1 - d * 0.028);
  });
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: '0.24em', height }} aria-hidden>
      {bars.map((v, i) => (
        <span key={i} style={{ width: '0.26em', height: '100%', borderRadius: '0.2em', background: color, transform: `scaleY(${Math.max(0.05, Math.min(1, v * (0.55 + level * 0.65)))})`, opacity: 0.5 + v * 0.5 }} />
      ))}
    </div>
  );
};

export const VoiceQuoteStage: React.FC<StageProps> = ({ scene, sceneProgress, time, beatIndex, beatProgress, voiceLevel, fft, dims, lang }) => {
  const { compact } = dims;
  const quote = scene.quoteText ?? '';
  const words = useMemo(() => quote.replace(/^[“"‘]|[”"’]$/g, '').split(/\s+/).filter(Boolean), [quote]);
  const dark = scene.mood !== 'warm';
  const fg = dark ? FILM.paper : FILM.ink;
  const accent = dark ? FILM.goldLight : FILM.terracotta;
  // The words light up while the quoted voice speaks them; an introduction leaves them dimmed.
  const reader = scene.beats.findIndex((b) => b.speaker === 'elder_male' || b.speaker === 'witness_female');
  const own = reader === -1 && scene.beats.length <= 1 ? 0 : reader;
  const read = own === -1 ? clamp01(sceneProgress * 1.35) : beatIndex === own ? beatProgress : beatIndex > own ? 1 : 0;
  const spoken = clamp01(read * 1.12) * words.length;
  const recorded = scene.beats.some((b) => b.audioUrl);
  const badge = [scene.quoteAuthor, scene.sourceLabel].filter(Boolean);
  const size = fitSize(quote, compact ? 1.75 : 2.9, compact ? 1.12 : 1.65, 40, 210);

  return (
    <div style={stageRoot(dims.unit, dark ? `linear-gradient(140deg, ${FILM.ink}, #2A2621)` : FILM.paper, fg)}>
      {scene.quotePortraitUrl && (
        <FilmImg src={scene.quotePortraitUrl} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', objectPosition: '50% 25%', opacity: 0.1, filter: 'grayscale(1)', transform: `scale(${1.15 + sceneProgress * 0.12})` }} />
      )}
      <div style={{ position: 'absolute', left: '50%', top: '44%', width: '46em', height: '46em', marginLeft: '-23em', marginTop: '-23em', borderRadius: '50%', background: `radial-gradient(circle, rgba(196,154,69,${0.1 + voiceLevel * 0.2}), transparent 66%)`, transform: `scale(${1 + voiceLevel * 0.14})` }} />
      <Grain time={time} opacity={dark ? 0.32 : 0.18} />
      <div
        style={{
          position: 'absolute',
          inset: 0,
          bottom: dims.safeBottom,
          padding: compact ? '1.4em 1.5em 0' : '2em 5em 0',
          display: 'flex',
          flexDirection: compact ? 'column' : 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: compact ? '1.3em' : '4em',
        }}
      >
        <div style={{ position: 'relative', flexShrink: 0, opacity: reveal(time, 0.1), transform: `scale(${0.88 + spring(time - 0.1) * 0.12})` }}>
          {[1, 2].map((r) => (
            <span key={r} style={{ position: 'absolute', inset: `${-0.5 * r - voiceLevel * 1.1 * r}em`, borderRadius: '50%', border: `1px solid rgba(196,154,69,${0.42 / r})` }} />
          ))}
          <div style={{ width: compact ? '7.5em' : '14em', height: compact ? '7.5em' : '14em', borderRadius: '50%', overflow: 'hidden', border: `0.16em solid ${FILM.gold}`, background: FILM.green, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <FilmImg
              src={scene.quotePortraitUrl}
              alt={scene.quoteAuthor}
              style={{ width: '100%', height: '100%', objectFit: 'cover', objectPosition: '50% 22%', transform: `scale(${1.02 + sceneProgress * 0.1})` }}
              fallback={<span style={{ fontFamily: DISPLAY, fontSize: compact ? '6em' : '11em', lineHeight: 1, height: '0.55em', color: FILM.goldLight }}>“</span>}
            />
          </div>
        </div>
        <div style={{ minWidth: 0, maxWidth: '37em', textAlign: compact ? 'center' : 'left' }}>
          <Eyebrow text={scene.eyebrow} time={time} color={accent} centered={compact} />
          <blockquote style={{ margin: '0.55em 0 0', fontFamily: SERIF, fontStyle: 'italic', fontSize: `${size}em`, lineHeight: 1.28, textWrap: 'balance' }}>
            {words.map((w, i) => {
              const p = easeOut((spoken - i) / 1.6);
              return (
                <span key={i} style={{ opacity: 0.16 + p * 0.84, display: 'inline-block', transform: `translate3d(0, ${(1 - p) * 0.14}em, 0)`, whiteSpace: 'pre' }}>
                  {i === 0 ? '“' : ''}
                  {w}
                  {i === words.length - 1 ? '”' : ' '}
                </span>
              );
            })}
          </blockquote>
          <div style={{ marginTop: '1.2em', display: 'flex', flexDirection: compact ? 'column' : 'row', alignItems: 'center', gap: compact ? '0.7em' : '1.6em', opacity: reveal(time, 0.6) }}>
            <Waveform fft={fft} level={voiceLevel} color={FILM.gold} height={compact ? '2.4em' : '3.4em'} />
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: '0.95em', lineHeight: 1.4, fontWeight: 500 }}>{badge.join(' · ')}</div>
              {recorded && (
                <div style={{ marginTop: '0.15em', fontSize: '0.75em', color: dark ? '#B9AE9B' : FILM.inkSoft }}>
                  {lang === 'nl' ? 'Citaat, nagesproken met een AI-stem' : 'Quotation, read by an AI voice'}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

/* ------------------------------------------------------------------ */
/* 4. Portrait duet                                                    */
/* ------------------------------------------------------------------ */

export const PortraitDuetStage: React.FC<StageProps> = ({ scene, sceneProgress, time, dims, voiceLevel, onOpenPerson }) => {
  const { compact } = dims;
  const arrive = spring(time - 0.2, 0.75, 4.2);
  const drift = Math.sin(sceneProgress * Math.PI) * 0.6;
  const ring = clamp01((time - 1.15) / 1.3);
  const bloom = spring(time - 1.5, 1.3, 5);
  const width = compact ? 9.4 : 12.8;
  const apart = compact ? 1.1 : 3.6;

  const half = (person: FilmPersonRef | undefined, dir: -1 | 1) =>
    person && (
      <button
        type="button"
        disabled={!person.personId || !onOpenPerson}
        onClick={() => person.personId && onOpenPerson?.(person.personId)}
        style={{ width: `${width + 1}em`, textAlign: 'center', transform: `translate3d(${dir * ((1 - arrive) * 16 + drift)}em, 0, 0)`, opacity: reveal(time, 0.15, 0.7), cursor: person.personId && onOpenPerson ? 'pointer' : 'default', color: 'inherit' }}
      >
        <Medallion
          person={person}
          size={`${width}em`}
          ring={FILM.gold}
          zoom={1.02 + sceneProgress * 0.09}
          radius={`${width / 2}em ${width / 2}em 0.5em 0.5em`}
          style={{ height: `${width * 1.24}em`, margin: '0 auto', boxShadow: '0 1.4em 2.8em rgba(27,25,23,0.24)' }}
        />
        <div style={{ marginTop: '0.75em', fontFamily: SERIF, fontSize: `${fitSize(person.name, compact ? 1.15 : 1.4, compact ? 0.9 : 1.05, 16, 42)}em`, lineHeight: 1.2, color: FILM.ink, opacity: reveal(time, 0.9) }}>{person.name}</div>
        <div style={{ marginTop: '0.25em', fontSize: '0.86em', color: FILM.inkSoft, opacity: reveal(time, 1.1) }}>{person.years}</div>
      </button>
    );

  return (
    <div style={stageRoot(dims.unit, FILM.paper, FILM.ink)}>
      <div style={{ position: 'absolute', inset: '0 50% 0 0', background: 'linear-gradient(120deg, #E3EAE4, #F7F4EE 80%)', transform: `translate3d(${(1 - reveal(time, 0, 1)) * -100}%, 0, 0)` }} />
      <div style={{ position: 'absolute', inset: '0 0 0 50%', background: 'linear-gradient(240deg, #F0DFD3, #F7F4EE 80%)', transform: `translate3d(${(1 - reveal(time, 0, 1)) * 100}%, 0, 0)` }} />
      <Grain time={time} opacity={0.16} />
      <div style={{ position: 'absolute', inset: 0, bottom: dims.safeBottom, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: compact ? '1.6em' : '1.1em', padding: '1.2em 1em 0' }}>
        <div style={{ textAlign: 'center' }}>
          <Eyebrow text={scene.eyebrow} time={time} color={FILM.terracotta} centered />
          <KineticText as="h2" text={scene.headline} time={time} delay={0.25} style={{ fontFamily: SERIF, fontWeight: 400, fontSize: `${fitSize(scene.headline, compact ? 1.9 : 2.3, 1.4)}em`, lineHeight: 1.15, marginTop: '0.2em' }} />
        </div>
        <div style={{ position: 'relative', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', gap: `${apart}em` }}>
          {half(scene.left, -1)}
          {half(scene.right, 1)}
          {scene.left && scene.right && (
            <svg viewBox="-60 -60 120 120" style={{ position: 'absolute', left: '50%', top: `${width * 0.62}em`, width: compact ? '6em' : '8.4em', height: compact ? '6em' : '8.4em', marginLeft: compact ? '-3em' : '-4.2em', marginTop: compact ? '-3em' : '-4.2em', overflow: 'visible', pointerEvents: 'none' }}>
              <circle r={40 + voiceLevel * 9} fill={FILM.paper} opacity={0.94 * bloom} />
              <circle r={41} fill="none" stroke={FILM.gold} strokeWidth={2.4} pathLength={1} strokeDasharray={scene.relationKind === 'former' ? '0.03 0.02' : 1} strokeDashoffset={scene.relationKind === 'former' ? 0 : 1 - easeInOut(ring)} opacity={scene.relationKind === 'former' ? ring : 1} transform="rotate(-90)" />
              {Array.from({ length: 12 }, (_, i) => {
                const a = (i / 12) * Math.PI * 2 + time * 0.12;
                return <line key={i} x1={Math.cos(a) * 47} y1={Math.sin(a) * 47} x2={Math.cos(a) * (47 + 9 * bloom)} y2={Math.sin(a) * (47 + 9 * bloom)} stroke={FILM.gold} strokeWidth={1.4} opacity={0.75 * clamp01(bloom)} />;
              })}
              {scene.relationKind === 'kin' ? (
                <text textAnchor="middle" y={14} fontSize={42} fill={FILM.green} fontFamily={DISPLAY} opacity={clamp01(bloom)}>
                  &amp;
                </text>
              ) : (
                <g fill="none" stroke={FILM.green} strokeWidth={3.2} transform={`scale(${Math.max(0, bloom)})`} opacity={scene.relationKind === 'former' ? 0.5 : 1}>
                  <circle cx={-9.5} r={14} />
                  <circle cx={9.5} r={14} />
                </g>
              )}
            </svg>
          )}
        </div>
        {scene.relationBadge && (
          <div style={{ padding: '0.45em 1.2em', borderRadius: '2em', background: FILM.green, color: FILM.paper, fontSize: compact ? '0.85em' : '0.92em', opacity: reveal(time, 1.7), transform: `translate3d(0, ${(1 - reveal(time, 1.7)) * 1}em, 0)` }}>{scene.relationBadge}</div>
        )}
      </div>
    </div>
  );
};

/* ------------------------------------------------------------------ */
/* 5. Timeline rush                                                    */
/* ------------------------------------------------------------------ */

/** Distances follow the years, squeezed so neighbours stay legible and centuries still feel long. */
function rulerOf(items: FilmMilestone[], minGap: number) {
  const pos: number[] = [];
  items.forEach((m, i) => pos.push(i === 0 ? 0 : pos[i - 1] + Math.max(minGap, Math.min(minGap * 3.4, (m.year - items[i - 1].year) * 0.62))));
  const xOf = (year: number) => {
    const last = items.length - 1;
    if (year <= items[0].year) return pos[0] - (items[0].year - year) * 0.62;
    if (year >= items[last].year) return pos[last] + (year - items[last].year) * 0.62;
    const i = items.findIndex((m, k) => k < last && year >= m.year && year < items[k + 1].year);
    return lerp(pos[i], pos[i + 1], (year - items[i].year) / (items[i + 1].year - items[i].year));
  };
  const first = Math.floor(items[0].year / 10) * 10 - 40;
  const end = Math.ceil(items[items.length - 1].year / 10) * 10 + 40;
  const ticks: { year: number; x: number }[] = [];
  let lastX = -Infinity;
  for (let y = first; y <= end; y += end - first > 260 ? 10 : 5) {
    const x = xOf(y);
    if (x - lastX < 0.7) continue;
    ticks.push({ year: y, x });
    lastX = x;
  }
  return { pos, ticks };
}

export const TimelineRushStage: React.FC<StageProps> = ({ scene, sceneProgress, time, dims, voiceLevel }) => {
  const { compact } = dims;
  const items = useMemo(() => scene.milestones ?? [], [scene.milestones]);
  const ruler = useMemo(() => (items.length ? rulerOf(items, compact ? 13 : 17) : null), [items, compact]);
  if (!ruler) return <ChapterFallback scene={scene} time={time} dims={dims} />;

  // Camera: rest on each milestone, rush between them.
  const n = items.length;
  const f = clamp01((sceneProgress - 0.05) / 0.9) * n;
  const at = Math.min(n - 1, Math.floor(f));
  const u = easeInOut((f - at - 0.5) / 0.5);
  const cam = at < n - 1 ? lerp(ruler.pos[at], ruler.pos[at + 1], u) : ruler.pos[at] + (f - at) * 1.2;
  const intro = (1 - easeOut(time / 1.6)) * -26;
  const x = cam + intro;
  const focus = Math.min(n - 1, at + (u > 0.5 ? 1 : 0));
  const half = dims.w / dims.unit / 2;
  const mid = (dims.h - dims.safeBottom) / dims.unit;
  const axis = mid * 0.64;
  const century = Math.floor(items[focus].year / 100) * 100;
  const turned = Math.abs(cam - ruler.pos[focus]);

  return (
    <div style={stageRoot(dims.unit, `linear-gradient(180deg, ${FILM.greenDeep}, ${FILM.green} 70%, ${FILM.greenDeep})`, FILM.paper)}>
      {/* One century at a time, far behind the ruler. */}
      <div style={{ position: 'absolute', left: 0, right: 0, top: `${axis - (compact ? 6 : 8.6)}em`, textAlign: 'center', opacity: 0.09 * clamp01(1.15 - turned / 9) }}>
        <span style={{ display: 'inline-block', fontFamily: DISPLAY, fontVariantNumeric: 'lining-nums', fontSize: compact ? '11em' : '20em', lineHeight: 0.8, transform: `translate3d(${(ruler.pos[focus] - x) * 0.03}em, 0, 0)` }}>{century}</span>
      </div>
      <Grain time={time} opacity={0.2} />
      <div style={{ position: 'absolute', left: compact ? '1.5em' : '3.4em', right: compact ? '1.5em' : '3.4em', top: compact ? '1.6em' : '2em' }}>
        <SceneHeader scene={scene} time={time} color={FILM.paper} accent={FILM.goldLight} muted="#C9D3CB" big={compact ? 1.9 : 2.3} small={1.4} />
      </div>

      <div style={{ position: 'absolute', left: 0, right: 0, top: `${axis}em`, height: 1, background: 'rgba(230,203,141,0.55)' }} />
      <div style={{ position: 'absolute', left: '50%', top: `${axis}em`, transform: `translate3d(${-x}em, 0, 0)` }}>
        {ruler.ticks.map((tk) => {
          if (Math.abs(tk.x - x) > half + 3) return null;
          const major = tk.year % 50 === 0;
          return (
            <span key={tk.year} style={{ position: 'absolute', left: `${tk.x}em`, top: major ? '-0.9em' : '-0.45em', width: 1, height: major ? '1.8em' : '0.9em', background: `rgba(230,203,141,${major ? 0.8 : 0.4})` }}>
              {major && <span style={{ position: 'absolute', top: '2.4em', left: 0, transform: 'translateX(-50%)', fontSize: '0.72em', color: 'rgba(247,244,238,0.5)' }}>{tk.year}</span>}
            </span>
          );
        })}
        {items.map((m, i) => {
          const dist = Math.abs(ruler.pos[i] - x);
          if (dist > half + 12) return null;
          const near = clamp01(1 - dist / (compact ? 10 : 13));
          const click = easeOut(near);
          const world = !m.label;
          const cardW = compact ? 15 : 17;
          const color = world ? FILM.terracotta : FILM.gold;
          const family = m.label && (
            <div style={{ position: 'absolute', bottom: '1.6em', left: 0, width: `${cardW}em`, marginLeft: `${-cardW / 2}em`, textAlign: 'center', transformOrigin: '50% 100%', transform: `scale(${0.72 + click * 0.28})`, opacity: 0.22 + click * 0.78 }}>
              <div style={{ fontFamily: DISPLAY, fontVariantNumeric: 'lining-nums', fontSize: compact ? '3.2em' : '4.4em', lineHeight: 1, color: FILM.goldLight }}>{m.yearLabel}</div>
              <div style={{ marginTop: '0.4em', fontFamily: SERIF, fontSize: `${fitSize(m.label, 1.3, 1.05, 24, 62)}em`, lineHeight: 1.25 }}>{m.label}</div>
            </div>
          );
          const flag = m.worldContext && (
            <div style={{ position: 'absolute', top: world ? undefined : '2em', bottom: world ? '1.6em' : undefined, left: 0, width: `${cardW}em`, marginLeft: `${-cardW / 2}em`, textAlign: 'center', opacity: 0.18 + click * 0.82, transform: `translate3d(0, ${(1 - click) * (world ? 0.8 : -0.8)}em, 0)` }}>
              {world && <div style={{ fontFamily: DISPLAY, fontVariantNumeric: 'lining-nums', fontSize: compact ? '2.3em' : '2.8em', lineHeight: 1, color: '#F0C9B5' }}>{m.yearLabel}</div>}
              <span style={{ display: 'inline-block', marginTop: world ? '0.5em' : 0, padding: '0.4em 0.9em', background: FILM.terracotta, color: FILM.paper, fontSize: '0.86em', lineHeight: 1.35, clipPath: 'polygon(0 0, 100% 0, calc(100% - 0.6em) 50%, 100% 100%, 0 100%)', paddingRight: '1.4em' }}>{m.worldContext}</span>
            </div>
          );
          return (
            <div key={i} style={{ position: 'absolute', left: `${ruler.pos[i]}em`, top: 0 }}>
              <span style={{ position: 'absolute', left: '-0.45em', top: '-0.45em', width: '0.9em', height: '0.9em', borderRadius: '50%', background: i <= focus ? color : FILM.green, border: `0.14em solid ${color}`, transform: `scale(${0.8 + click * 0.6})` }} />
              {family}
              {flag}
            </div>
          );
        })}
      </div>
      <div style={{ position: 'absolute', left: '50%', top: `${axis}em`, width: 0, height: 0 }}>
        <span style={{ position: 'absolute', left: '-3em', top: '-3em', width: '6em', height: '6em', borderRadius: '50%', background: `radial-gradient(circle, rgba(230,203,141,${0.42 + voiceLevel * 0.35}), transparent 68%)`, transform: `scale(${1 + voiceLevel * 0.4})` }} />
        <span style={{ position: 'absolute', left: '-0.06em', top: '-1.2em', width: '0.12em', height: '2.4em', background: FILM.paper }} />
      </div>
      <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', background: `linear-gradient(90deg, ${FILM.greenDeep}, transparent 16%, transparent 84%, ${FILM.greenDeep})` }} />
    </div>
  );
};

/** Shown when a curated scene arrives without usable data, for example outside the member's branches. */
export const ChapterFallback: React.FC<Pick<StageProps, 'scene' | 'time' | 'dims'>> = ({ scene, time, dims }) => (
  <div style={stageRoot(dims.unit, `linear-gradient(150deg, ${FILM.paper}, ${FILM.paperDeep})`, FILM.ink)}>
    <Grain time={time} opacity={0.16} />
    <div style={{ position: 'absolute', inset: 0, bottom: dims.safeBottom, padding: '0 2em', display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'center', textAlign: 'center' }}>
      <SceneHeader scene={scene} time={time} color={FILM.ink} accent={FILM.terracotta} muted={FILM.inkSoft} big={dims.compact ? 2.2 : 3.4} />
    </div>
  </div>
);

/* ------------------------------------------------------------------ */
/* 6. Photo wall                                                       */
/* ------------------------------------------------------------------ */

/** Centre of each frame in % of the wall, with its depth layer (0 = far, 2 = near). */
const WALL_WIDE = [
  { x: 15, y: 58, d: 1 },
  { x: 47, y: 30, d: 0 },
  { x: 85, y: 60, d: 2 },
  { x: 33, y: 72, d: 2 },
  { x: 73, y: 27, d: 1 },
  { x: 64, y: 72, d: 0 },
];
const WALL_TALL = [
  { x: 24, y: 38, d: 1 },
  { x: 76, y: 32, d: 0 },
  { x: 76, y: 64, d: 2 },
  { x: 24, y: 68, d: 2 },
  { x: 50, y: 27, d: 1 },
  { x: 52, y: 72, d: 0 },
];

export const PhotoWallStage: React.FC<StageProps> = ({ scene, sceneProgress, time, dims }) => {
  const { compact } = dims;
  const [missing, setMissing] = useState<string[]>([]);
  const items = (scene.galleryItems ?? []).filter((g) => !missing.includes(g.imageUrl));
  if (items.length === 0) return <ChapterFallback scene={scene} time={time} dims={dims} />;
  const slots = compact ? WALL_TALL : WALL_WIDE;
  const n = items.length;
  const f = clamp01((time - 0.9) / Math.max(1, scene.duration - 1.3)) * n;
  const sway = lerp(1, -1, sceneProgress);
  const frontH = compact ? 18.5 : 21.5;

  return (
    <div style={stageRoot(dims.unit, 'linear-gradient(180deg, #EFE8DA, #DDD2BD)', FILM.ink)}>
      <div style={{ position: 'absolute', inset: '-10%', background: 'repeating-linear-gradient(90deg, rgba(91,83,71,0.07) 0 1px, transparent 1px 6em)', transform: `translate3d(${sway * 1.2}em, 0, 0)` }} />
      <Grain time={time} opacity={0.16} />
      {items.map((g, i) => {
        const s = slots[i % slots.length];
        // Each photo owns one n-th of the scene: come forward, hold, step back.
        const local = f - i;
        const last = i === n - 1;
        const front = local <= 0 || (local >= 1 && !last) ? 0 : easeInOut(local / 0.24) * (last ? 1 : easeInOut((1 - local) / 0.24));
        const depth = [0.62, 0.8, 1][s.d];
        const driftX = sway * [1.4, 3, 5.4][s.d];
        const enter = spring(time - 0.1 - i * 0.12);
        const x = lerp(s.x, 50, front);
        const y = lerp(s.y, 50, front);
        const height = lerp((compact ? 8.6 : 10.5) * depth, frontH, front);
        return (
          <figure
            key={g.imageUrl}
            style={{
              position: 'absolute',
              margin: 0,
              left: `${x}%`,
              top: compact ? `calc(${y}% - ${lerp(1, 1.6, front)}em)` : `calc(${y}% - ${lerp(3, 5.2, front)}em)`,
              zIndex: Math.round(front * 100) + s.d,
              transform: `translate(-50%, -50%) translate3d(${driftX * (1 - front)}em, ${(1 - enter) * 5}em, 0) rotate(${(i % 2 ? 1.1 : -1.1) * (1 - front)}deg)`,
              opacity: clamp01(enter) * lerp([0.66, 0.84, 1][s.d], 1, front),
              filter: s.d === 0 && front < 0.2 ? 'saturate(0.6)' : undefined,
            }}
          >
            <div style={{ background: FILM.paper, padding: `${lerp(0.4, 0.75, front)}em`, boxShadow: `0 ${lerp(0.5 + s.d * 0.5, 2.4, front)}em ${lerp(1.2 + s.d, 5, front)}em rgba(27,25,23,${lerp(0.22, 0.42, front)})`, border: '1px solid rgba(91,83,71,0.2)' }}>
              <FilmImg
                src={g.imageUrl}
                alt={g.caption}
                style={{ display: 'block', height: `${height}em`, width: 'auto', maxWidth: compact ? `${lerp(9, 21, front)}em` : `${lerp(15, 36, front)}em`, objectFit: 'cover', objectPosition: '50% 30%' }}
                onMissing={() => setMissing((m) => [...m, g.imageUrl])}
              />
            </div>
            <figcaption
              style={{
                position: 'absolute',
                top: '100%',
                left: '50%',
                width: compact ? '22em' : '34em',
                transform: `translate(-50%, ${0.7 + (1 - front) * 0.6}em)`,
                textAlign: 'center',
                fontFamily: SERIF,
                fontSize: '1em',
                lineHeight: 1.35,
                color: FILM.ink,
                opacity: clamp01(front * 2 - 1),
              }}
            >
              <span style={{ background: 'rgba(247,244,238,0.94)', padding: '0.25em 0.7em', boxDecorationBreak: 'clone', WebkitBoxDecorationBreak: 'clone' }}>{g.caption}</span>
            </figcaption>
          </figure>
        );
      })}
      <div style={{ position: 'absolute', zIndex: 200, left: compact ? '1.5em' : '3.4em', right: '1.5em', top: compact ? '1.5em' : '1.9em', pointerEvents: 'none', opacity: compact ? 1 : 1 - clamp01((time - 4.4) / 0.8) }}>
        <div style={{ display: 'inline-block', background: 'rgba(247,244,238,0.93)', padding: '0.8em 1.2em 0.9em' }}>
          <SceneHeader scene={compact ? { ...scene, subline: undefined } : scene} time={time} color={FILM.ink} accent={FILM.terracotta} muted={FILM.inkSoft} big={compact ? 1.4 : 2} small={1.2} />
        </div>
      </div>
    </div>
  );
};

/* ------------------------------------------------------------------ */
/* 7. Legacy constellation                                             */
/* ------------------------------------------------------------------ */

export const LegacyConstellationStage: React.FC<StageProps> = ({ scene, sceneProgress, time, dims, voiceLevel, lang, onOpenPerson }) => {
  const { site } = useArchiveConfig();
  const { compact } = dims;
  const nodes = scene.legacyNodes ?? [];
  const present = nodes.filter((n) => n.ring === 'present');
  const family = nodes.filter((n) => n.ring === 'family').slice(0, compact ? 5 : 6);
  const areaW = (compact ? dims.w : dims.w * 0.56) / dims.unit;
  const areaH = compact ? ((dims.h - dims.safeBottom) / dims.unit) * 0.56 : (dims.h - dims.safeBottom) / dims.unit;
  const cx = areaW / 2;
  const cy = areaH * (compact ? 0.5 : 0.52);
  const rx = areaW / 2 - (compact ? 3.4 : 5);
  const ry = areaH * (compact ? 0.44 : 0.4) - 1.4;
  const swing = Math.sin(time * 0.22) * 0.02;

  const place = (list: FilmLegacyNode[], from: number, to: number, k: number) =>
    list.map((node, i) => {
      const a = lerp(from, to, list.length === 1 ? 0.5 : i / (list.length - 1)) + swing;
      return { node, x: cx + Math.cos(a) * rx * k, y: cy + Math.sin(a) * ry * k };
    });
  // The present crowns the figure, the family fans out below it.
  const stars = [
    ...place(present, -Math.PI * 0.79, -Math.PI * 0.21, 1),
    ...place(family, Math.PI * 0.96, Math.PI * 0.04, 1),
  ];
  const nodeSize = compact ? 2.9 : 3.9;
  const closing = reveal(time, Math.max(2, scene.duration - 3.4), 1.6);

  return (
    <div style={stageRoot(dims.unit, `radial-gradient(ellipse at ${compact ? '50% 34%' : '70% 45%'}, #2D3B36, ${FILM.ink} 70%)`, FILM.paper)}>
      <Grain time={time} opacity={0.24} />
      <div style={{ position: 'absolute', right: 0, top: 0, width: `${areaW}em`, height: `${areaH}em`, transform: `scale(${lerp(0.96, 1.02, easeOut(sceneProgress))})` }}>
        <svg viewBox={`0 0 ${areaW} ${areaH}`} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', overflow: 'visible' }}>
          {[0.45, 0.72, 1].map((r, i) => (
            <ellipse key={r} cx={cx} cy={cy} rx={rx * r} ry={ry * r} fill="none" stroke={FILM.gold} strokeWidth={0.05} opacity={0.24 * reveal(time, 0.2 + i * 0.25, 1.2)} />
          ))}
          {stars.map(({ node, x, y }, i) => {
            const p = easeInOut((time - 0.5 - i * 0.16) / 1.1);
            if (node.link === 'none' || p <= 0) return null;
            const isNow = node.ring === 'present';
            const mx = (cx + x) / 2 + (y - cy) * 0.14;
            const my = (cy + y) / 2 - (x - cx) * 0.14;
            // Blood lines are solid; relations through marriage or a side line are dashed.
            return node.link === 'descent' ? (
              <path key={i} d={`M${cx} ${cy}Q${mx} ${my} ${x} ${y}`} fill="none" stroke={isNow ? FILM.goldLight : '#7FA79C'} strokeWidth={isNow ? 0.15 : 0.09} pathLength={1} strokeDasharray={1} strokeDashoffset={1 - p} opacity={isNow ? 0.75 + voiceLevel * 0.25 : 0.75} />
            ) : (
              <path key={i} d={`M${cx} ${cy}Q${mx} ${my} ${x} ${y}`} fill="none" stroke={isNow ? FILM.goldLight : '#7FA79C'} strokeWidth={0.09} strokeDasharray="0.35 0.32" strokeDashoffset={-time * 0.25} opacity={p * 0.7} />
            );
          })}
        </svg>
        {scene.centre && (
          <div style={{ position: 'absolute', left: `${cx}em`, top: `${cy}em`, transform: `translate(-50%, -50%) scale(${spring(time - 0.1)})` }}>
            <div style={{ borderRadius: '50%', boxShadow: `0 0 ${2 + voiceLevel * 3}em rgba(196,154,69,${0.35 + voiceLevel * 0.35})` }}>
              <Medallion person={scene.centre} size={compact ? '5em' : '7.4em'} ring={FILM.gold} zoom={1 + sceneProgress * 0.06} />
            </div>
          </div>
        )}
        {stars.map(({ node, x, y }, i) => {
          const s = spring(time - 0.9 - i * 0.16);
          const isNow = node.ring === 'present';
          return (
            <button
              key={i}
              type="button"
              disabled={!node.personId || !onOpenPerson}
              onClick={() => node.personId && onOpenPerson?.(node.personId)}
              title={node.name}
              style={{ position: 'absolute', left: `${x}em`, top: `${y}em`, width: compact ? '6em' : '8.6em', marginLeft: compact ? '-3em' : '-4.3em', marginTop: `${-nodeSize / 2}em`, textAlign: 'center', color: 'inherit', transform: `scale(${s})`, opacity: clamp01(s), cursor: node.personId && onOpenPerson ? 'pointer' : 'default' }}
            >
              <div style={{ width: `${nodeSize}em`, height: `${nodeSize}em`, margin: '0 auto', borderRadius: '50%', boxShadow: isNow ? '0 0 1.4em rgba(230,203,141,0.45)' : undefined }}>
                <div style={{ fontSize: '0.56em' }}>
                  <Medallion person={node} size={`${nodeSize / 0.56}em`} ring={isNow ? FILM.goldLight : '#7FA79C'} />
                </div>
              </div>
              <div style={{ marginTop: '0.3em', display: 'inline-block', maxWidth: '100%', padding: '0.1em 0.45em 0.2em', borderRadius: '0.4em', background: 'rgba(30,34,31,0.78)' }}>
                <div style={{ fontSize: compact ? '0.7em' : '0.78em', lineHeight: 1.2, fontWeight: isNow ? 600 : 400, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{node.name}</div>
                {!compact && <div style={{ fontSize: '0.66em', lineHeight: 1.3, color: '#B9AE9B' }}>{node.role}</div>}
              </div>
            </button>
          );
        })}
      </div>
      <div
        style={{
          position: 'absolute',
          left: compact ? '1.5em' : '3.4em',
          width: compact ? undefined : dims.w * 0.38 - dims.unit * 3.4,
          right: compact ? '1.5em' : undefined,
          top: compact ? `${areaH + 1.6}em` : 0,
          bottom: dims.safeBottom,
          display: 'flex',
          flexDirection: 'column',
          justifyContent: compact ? 'flex-start' : 'center',
          textAlign: compact ? 'center' : 'left',
        }}
      >
        <Eyebrow text={scene.eyebrow} time={time} color={FILM.goldLight} centered={compact} />
        <KineticText as="h2" text={scene.headline} time={time} delay={0.3} style={{ marginTop: '0.3em', fontFamily: SERIF, fontWeight: 400, fontSize: `${fitSize(scene.headline, compact ? 1.7 : 2.6, compact ? 1.25 : 1.7)}em`, lineHeight: 1.12 }} />
        {scene.subline && <div style={{ marginTop: '0.5em', fontSize: '0.92em', lineHeight: 1.45, color: '#CFC4B0', opacity: reveal(time, 0.8) }}>{scene.subline}</div>}
        {!!scene.stats?.length && (
          <div style={{ marginTop: compact ? '0.8em' : '1.5em', display: 'flex', gap: compact ? '2em' : '2.2em', justifyContent: compact ? 'center' : 'flex-start' }}>
            {scene.stats.map((st, i) => (
              <div key={st.label} style={{ opacity: reveal(time, 0.9 + i * 0.15) }}>
                <div style={{ fontFamily: DISPLAY, fontSize: compact ? '1.9em' : '2.7em', lineHeight: 1, color: FILM.goldLight, fontVariantNumeric: 'tabular-nums lining-nums' }}>{Math.round(st.value * easeOut((time - 0.9 - i * 0.15) / 1.6))}</div>
                <div style={{ marginTop: '0.3em', fontSize: '0.76em', color: '#CFC4B0' }}>{st.label}</div>
              </div>
            ))}
          </div>
        )}
        {!compact && !!scene.repositories?.length && (
          <div style={{ marginTop: '1.5em', fontSize: '0.78em', lineHeight: 1.6, color: '#B9AE9B', opacity: reveal(time, 1.6) }}>{scene.repositories.join(' · ')}</div>
        )}
        <div style={{ marginTop: compact ? '0.7em' : '1.5em', opacity: closing }}>
          {!compact && <div style={{ height: 1, width: '100%', background: FILM.gold, transform: `scaleX(${closing})`, transformOrigin: '0 50%', marginBottom: '0.8em' }} />}
          <div style={{ fontFamily: SERIF, fontStyle: 'italic', fontSize: '1em', color: FILM.paper }}>{lang === 'nl' ? site.titleNl : site.titleEn}</div>
        </div>
      </div>
    </div>
  );
};

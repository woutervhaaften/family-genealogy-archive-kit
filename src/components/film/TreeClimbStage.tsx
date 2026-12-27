import React, { useMemo } from 'react';
import type { StageProps } from '../../types/film';
import { ChapterFallback, FILM, Grain, Medallion, SceneHeader, clamp01, easeInOut, lerp, reveal, spring, stageRoot } from './ArchivalStages';

const SERIF = "'Newsreader', Georgia, serif";
const LEVEL = 17.5;
const DISC = 7.4;

/** A camera flight through the real family tree: roots at the bottom, the youngest generation in the crown. */
export const TreeClimbStage: React.FC<StageProps> = (props) => {
  const { scene, sceneProgress, time, voiceLevel, dims, lang, onOpenPerson } = props;
  const { compact } = dims;
  const nodes = useMemo(() => scene.treeNodes ?? [], [scene.treeNodes]);
  const links = scene.treeLinks ?? [];

  const layout = useMemo(() => {
    const gap = compact ? 11.6 : 14.5;
    const rows = new Map<number, number[]>();
    nodes.forEach((n, i) => rows.set(n.generation, [...(rows.get(n.generation) ?? []), i]));
    const pos: { x: number; y: number }[] = [];
    rows.forEach((row, gen) => {
      // Single nodes sway left and right, so the climb is never a straight elevator ride.
      const bend = row.length === 1 && nodes.length > 2 ? (gen % 2 ? 1 : -1) * (compact ? 2.6 : 4.4) : 0;
      row.forEach((idx, k) => (pos[idx] = { x: bend + (k - (row.length - 1) / 2) * gap, y: -gen * LEVEL }));
    });
    const order = nodes.map((_, i) => i).sort((a, b) => nodes[a].generation - nodes[b].generation || a - b);
    const widest = Math.max(1, ...[...rows.values()].map((r) => r.length));
    return { pos, order, widest };
  }, [nodes, compact]);

  if (nodes.length === 0) return <ChapterFallback scene={scene} time={time} dims={dims} />;

  const n = layout.order.length;
  const f = clamp01((sceneProgress - 0.04) / 0.84) * n;
  const step = Math.min(n - 1, Math.floor(f));
  const glide = step < n - 1 ? easeInOut((f - step - 0.45) / 0.55) : 0;
  const a = layout.pos[layout.order[step]];
  const b = layout.pos[layout.order[Math.min(n - 1, step + 1)]];
  const sideways = compact ? (layout.widest > 2 ? 0.8 : 0.2) : 0.45;
  const active = layout.order[glide > 0.5 ? Math.min(n - 1, step + 1) : step];
  // Last beat: pull back so the whole climb is seen once.
  const outro = easeInOut((sceneProgress - 0.88) / 0.12);
  const camX = lerp(lerp(a.x, b.x, glide) * sideways, 0, outro);
  const camY = lerp(a.y, b.y, glide) + outro * LEVEL * 0.35;
  const travel = Math.sin(glide * Math.PI);
  const scale = lerp((compact ? 0.98 : 1.1) - travel * 0.13, compact ? 0.72 : 0.78, outro) * lerp(0.86, 1, reveal(time, 0, 1.6));

  const centreX = compact ? dims.w / 2 : dims.w * 0.64;
  const centreY = (dims.h - dims.safeBottom) * (compact ? 0.62 : 0.54);
  const nodeW = compact ? 11.2 : 13.6;

  /** Moment (in "node steps") at which a node springs open: just before the camera arrives. */
  const opens = (i: number) => (Math.max(0, layout.order.indexOf(i) - 0.55) / n) * 0.84 * scene.duration + 0.25;

  // Short scenes open their nodes faster, so nobody is still unfolding when the camera has left.
  const brisk = Math.max(1, 8 / scene.duration);

  return (
    <div style={stageRoot(dims.unit, `radial-gradient(ellipse at 62% 40%, #FFFDF8, ${FILM.paper} 45%, ${FILM.paperDeep})`, FILM.ink)}>
      {/* Growth rings drift slower than the tree and give the climb its depth. */}
      <svg viewBox="-50 -50 100 100" style={{ position: 'absolute', left: centreX - dims.unit * 42, top: centreY - dims.unit * 42, width: '84em', height: '84em', transform: `translate3d(${-camX * 0.25}em, ${-camY * 0.16 - 4}em, 0) rotate(${sceneProgress * 9}deg)` }}>
        {Array.from({ length: 11 }, (_, i) => (
          <ellipse key={i} rx={5 + i * 4.3} ry={4.4 + i * 4.1} cx={Math.sin(i) * 0.8} fill="none" stroke={FILM.gold} strokeWidth={i % 3 ? 0.09 : 0.18} opacity={0.32} />
        ))}
      </svg>
      <Grain time={time} opacity={0.16} />

      <div style={{ position: 'absolute', left: centreX, top: centreY, perspective: '80em' }}>
        <div style={{ position: 'absolute', transformStyle: 'preserve-3d', transform: `rotateX(${lerp(11, 5, sceneProgress) + travel * 5}deg) rotateY(${lerp(-6, 5, sceneProgress)}deg) scale(${scale}) translate3d(${-camX}em, ${-camY}em, 0)` }}>
          <svg width="1" height="1" viewBox={`0 0 ${1 / dims.unit} ${1 / dims.unit}`} style={{ position: 'absolute', left: 0, top: 0, overflow: 'visible' }}>
            {links.map((l, i) => {
              const p = layout.pos[l.from];
              const q = layout.pos[l.to];
              const at = Math.max(opens(l.from), opens(l.to)) - 0.35;
              const grow = easeInOut(((time - at) * brisk) / 1.15);
              if (grow <= 0) return null;
              const d =
                p.y === q.y
                  ? `M${p.x} ${p.y}L${q.x} ${q.y}`
                  : `M${p.x} ${p.y}C${p.x} ${lerp(p.y, q.y, 0.55)} ${q.x} ${lerp(p.y, q.y, 0.45)} ${q.x} ${q.y}`;
              const lit = active === l.from || active === l.to;
              if (l.kind === 'kin') return <path key={i} d={d} fill="none" stroke={FILM.inkSoft} strokeWidth={0.1} strokeDasharray="0.4 0.4" opacity={grow * 0.6} />;
              return (
                <g key={i} fill="none" strokeLinecap="round">
                  <path d={d} stroke={FILM.gold} strokeWidth={lit ? 0.62 + voiceLevel * 0.35 : 0.4} opacity={lit ? 0.34 : 0.16} pathLength={1} strokeDasharray={1} strokeDashoffset={1 - grow} />
                  <path d={d} stroke={l.kind === 'marriage' ? FILM.gold : FILM.green} strokeWidth={0.2} pathLength={1} strokeDasharray={1} strokeDashoffset={1 - grow} />
                </g>
              );
            })}
          </svg>
          {nodes.map((node, i) => {
            const { x, y } = layout.pos[i];
            const s = spring((time - opens(i)) * brisk);
            if (s <= 0) return null;
            const on = i === active && outro < 0.5;
            const clickable = !!node.personId && !!onOpenPerson;
            return (
              <button
                key={node.personId ?? i}
                type="button"
                disabled={!clickable}
                onClick={() => clickable && onOpenPerson!(node.personId!)}
                aria-label={`${node.name}${node.years ? `, ${node.years}` : ''}`}
                title={clickable ? (lang === 'nl' ? `Open ${node.name}` : `Open ${node.name}`) : undefined}
                style={{
                  position: 'absolute',
                  left: `${x}em`,
                  top: `${y}em`,
                  width: `${nodeW}em`,
                  marginLeft: `${-nodeW / 2}em`,
                  marginTop: `${-DISC / 2}em`,
                  textAlign: 'center',
                  color: FILM.ink,
                  cursor: clickable ? 'pointer' : 'default',
                  transform: `translate3d(0, ${(1 - s) * 2.4}em, ${on ? 2 : 0}em) scale(${s * (on ? 1.1 : 1)})`,
                  transformOrigin: `50% ${DISC / 2}em`,
                  transition: 'transform 90ms linear',
                  opacity: clamp01(s * 1.4),
                }}
              >
                <div style={{ position: 'relative', width: `${DISC}em`, height: `${DISC}em`, margin: '0 auto' }}>
                  <span
                    style={{
                      position: 'absolute',
                      inset: `${-0.55 - voiceLevel * 0.5}em`,
                      borderRadius: '50%',
                      border: `0.12em solid ${FILM.gold}`,
                      boxShadow: `0 0 ${1.6 + voiceLevel * 2}em rgba(196,154,69,0.65)`,
                      opacity: on ? 1 : 0,
                      transition: 'opacity 320ms ease-out',
                    }}
                  />
                  <Medallion person={node} size={`${DISC}em`} ring={node.isFocus || on ? FILM.gold : FILM.green} tint="#E3E9E1" style={{ position: 'relative', boxShadow: '0 0.7em 1.6em rgba(27,25,23,0.2)' }} />
                </div>
                <div style={{ marginTop: '0.7em', display: 'inline-block', maxWidth: '100%', background: 'rgba(255,253,248,0.95)', borderRadius: '0.5em', padding: '0.4em 0.7em 0.5em' }}>
                  <div style={{ fontFamily: SERIF, fontSize: node.name.length > 30 ? '0.98em' : '1.14em', lineHeight: 1.18 }}>{node.name}</div>
                  {node.years && <div style={{ marginTop: '0.2em', fontSize: '0.78em', color: FILM.inkSoft, fontVariantNumeric: 'tabular-nums' }}>{node.years}</div>}
                  {node.role && <div style={{ marginTop: '0.25em', fontSize: '0.72em', lineHeight: 1.3, color: FILM.terracotta, fontWeight: 500 }}>{node.role}</div>}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* The passed generations sink away behind the subtitles. */}
      <div style={{ position: 'absolute', inset: 'auto 0 0', height: dims.safeBottom * 1.5, background: `linear-gradient(0deg, ${FILM.paper} 58%, rgba(247,244,238,0))`, pointerEvents: 'none' }} />

      <div
        style={
          compact
            ? { position: 'absolute', left: 0, right: 0, top: 0, padding: '1.5em 1.5em 2.2em', background: `linear-gradient(180deg, ${FILM.paper} 72%, rgba(247,244,238,0))`, pointerEvents: 'none' }
            : { position: 'absolute', left: 0, top: 0, bottom: 0, width: '25em', padding: `0 3em ${dims.safeBottom}px 3.4em`, display: 'flex', flexDirection: 'column', justifyContent: 'center', background: `linear-gradient(90deg, ${FILM.paper} 62%, rgba(247,244,238,0))`, pointerEvents: 'none' }
        }
      >
        <SceneHeader scene={scene} time={time} color={FILM.ink} accent={FILM.terracotta} muted={FILM.inkSoft} big={compact ? 1.8 : 2.7} small={compact ? 1.3 : 1.6} />
      </div>
    </div>
  );
};

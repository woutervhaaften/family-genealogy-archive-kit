import { useArchiveConfig } from '../utils/archiveConfig';
import React, { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import * as d3 from 'd3';
import { ArrowRight, GitBranch, MapPin, X } from 'lucide-react';
import { Artifact, Lang, Person, SourceRecord } from '../types/genealogy';
import {
  Box,
  buildFanNodes,
  buildTreeLayout,
  cardName,
  cardNameLines,
  collateralKey,
  CollateralPill,
  compactName,
  computeLineageIds,
  countDescendants,
  estimateTextWidth,
  FanNode,
  findAllAncestralPaths,
  findDescendantPath,
  findProgenitors,
  fitWedgeLabel,
  formatLifespan,
  formatLifespanWithAge,
  getBranchColor,
  getDescendantLabel,
  getInitials,
  getLinkedSources,
  getQuadrantColor,
  getRelationshipLabel,
  localizePlace,
  TreeCell,
  TreeChildGroupTag,
  TreeLayoutResult,
  TreeOrientation,
  TreeUnit,
  truncateToWidth,
  wrapToTwoLines,
} from '../utils/treeLayout';
import { AnchoredPopover, PersonAvatar, VerificationBadge } from './PersonDrawer';
import { getBranchStyle, useLanguage } from '../utils/i18n';

const INK = '#1C1A17';
const TEAL = '#265D5A';
const HIGHLIGHT = '#1F514C';
const GOLD_RING = '#C39B5A';
const SANS = "'Inter', sans-serif";
const SERIF = "'Newsreader', Georgia, serif";
const MIN_ZOOM = 0.1;
const MAX_ZOOM = 8;
/** Width the open person drawer occupies on the right-hand side. */
const DRAWER_INSET = 446;

type HoverHandler = (person: Person, label: string, e: React.PointerEvent<SVGGElement>) => void;

interface FanChartViewProps {
  rootId: string;
  peopleById: Map<string, Person>;
  sourcesById: Map<string, SourceRecord>;
  artifactsById: Map<string, Artifact>;
  maxGenerations: number;
  viewMode: 'fan' | 'pedigree' | 'descendants';
  orientation: TreeOrientation;
  selectedPersonId: string | null;
  highlightedPersonId?: string | null;
  rightDrawerOpen?: boolean;
  onBackgroundClick?: () => void;
  onSelectPerson: (personId: string) => void;
  onPlayPersonFilm?: (personId: string) => void;
  /** Re-root the current view without leaving it. */
  onViewFrom: (personId: string) => void;
  onZoomChange: (pct: number) => void;
  /** Zoom-button clicks; a new object per click. */
  zoomCommand: { factor: number } | null;
  focusTrigger: { personId: string; ts: number } | null;
}

type TreeNavigation = Pick<FanChartViewProps, 'rootId' | 'viewMode' | 'maxGenerations'> & {
  pedigreeGenerations: number;
};

/** Choose the nearest view that contains the target without changing unrelated depth settings. */
export function planShowInTreeNavigation({
  targetId, rootId, viewMode, maxGenerations, pedigreeGenerations, peopleById,
}: TreeNavigation & { targetId: string; peopleById: Map<string, Person> }): TreeNavigation {
  const current = { rootId, viewMode, maxGenerations, pedigreeGenerations };
  if (targetId === rootId) return current;

  const paths = findAllAncestralPaths(rootId, targetId, peopleById);
  if (paths.length) {
    const minDepth = Math.min(...paths.map((path) => path.length - 1));
    return viewMode === 'pedigree'
      ? { ...current, pedigreeGenerations: Math.min(17, Math.max(pedigreeGenerations, minDepth)) }
      : { ...current, viewMode: 'fan', maxGenerations: Math.min(17, Math.max(maxGenerations, minDepth)) };
  }
  const path = findDescendantPath(rootId, targetId, peopleById);
  if (path.length) {
    return { ...current, viewMode: 'descendants', maxGenerations: Math.min(17, Math.max(maxGenerations, path.length)) };
  }
  return { ...current, rootId: targetId, viewMode: 'pedigree', pedigreeGenerations: Math.max(3, pedigreeGenerations) };
}

/** Inner and outer radius per generation; outer rings are deep enough for a full radial name. */
const RING_RADII: { inner: number; outer: number }[] = (() => {
  const widths = [76, 60, 60, 62, 82, 84, 84, 82, 80, 78, 76, 74, 72, 70, 70, 70, 70, 70, 70, 70];
  let cur = 0;
  return widths.map((w) => {
    const ring = { inner: cur, outer: cur + w };
    cur += w;
    return ring;
  });
})();

/** Portrait (or branch-tinted initials) as an SVG circle. */
const SvgAvatar: React.FC<{ person: Person; cx: number; cy: number; r: number; fontSize: number }> = ({
  person,
  cx,
  cy,
  r,
  fontSize,
}) => {
  const { branches } = useArchiveConfig();
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  return (
    <>
      <circle cx={cx} cy={cy} r={r} fill={getBranchColor(person.branch, branches)} fillOpacity={0.2} />
      {person.portrait && failedSrc !== person.portrait ? (
        <image
          href={person.portrait}
          x={cx - r}
          y={cy - r}
          width={r * 2}
          height={r * 2}
          preserveAspectRatio="xMidYMid slice"
          clipPath="url(#clip-avatar)"
          onError={() => setFailedSrc(person.portrait ?? null)}
        />
      ) : (
        <text
          x={cx}
          y={cy + fontSize * 0.35}
          textAnchor="middle"
          fill="#3C3730"
          fontSize={fontSize}
          fontWeight={500}
          fontFamily={SANS}
        >
          {getInitials(cardName(person))}
        </text>
      )}
    </>
  );
};

/* ------------------------------------------------------------------ */
/* Fan chart                                                           */
/* ------------------------------------------------------------------ */

interface LayerProps {
  selectedPersonId: string | null;
  lineage: Set<string>;
  /** Whether the lineage is visible in this view, i.e. whether to dim everything else. */
  dimOthers: boolean;
  onSelectPerson: (id: string) => void;
  onPlayPersonFilm?: (id: string) => void;
  onHover: HoverHandler;
  onHoverEnd: () => void;
}

const FanLayer = memo<LayerProps & { nodes: FanNode[]; labelScale: number }>(
  ({ nodes, labelScale, selectedPersonId, lineage, dimOthers, onSelectPerson, onHover, onHoverEnd }) => {
    const { branches } = useArchiveConfig();
    const wedges = useMemo(() => {
      const arc = d3.arc<FanNode>();
      return nodes
        .filter((n) => n.generation >= 1 && RING_RADII[n.generation])
        .map((node) => {
          const ring = RING_RADII[node.generation];
          return {
            node,
            ring,
            d:
              arc({
                innerRadius: ring.inner + 0.7,
                outerRadius: ring.outer - 0.7,
                startAngle: node.startAngle,
                endAngle: node.endAngle,
              } as unknown as FanNode) || '',
          };
        });
    }, [nodes]);

    const labels = useMemo(
      () =>
        wedges.map(({ node, ring }) =>
          fitWedgeLabel(
            node.person,
            { ...ring, startAngle: node.startAngle, endAngle: node.endAngle },
            labelScale
          )
        ),
      [wedges, labelScale]
    );

    const root = nodes[0]?.person;
    const maxDepth = nodes.reduce((m, n) => Math.max(m, n.generation), 0);

    return (
      <>
        <defs>
          {wedges.map(({ node, d }) => (
            <clipPath key={node.ahnentafel} id={`clip-wedge-${node.ahnentafel}`}>
              <path d={d} />
            </clipPath>
          ))}
        </defs>

        {/* Subtle generation guide rings */}
        {RING_RADII.slice(1, maxDepth + 1).map((r, i) => (
          <circle
            key={i}
            r={r.outer}
            fill="none"
            stroke="#EAE6DC"
            strokeWidth={0.5}
            strokeDasharray="2 4"
            opacity={0.45}
          />
        ))}

        {wedges.map(({ node, d }, i) => {
          const { person } = node;
          const isSel = selectedPersonId === person.id;
          const onPath = dimOthers && lineage.has(person.id);
          const isBridge = person.confidence === 'unverified_bridge';
          const label = labels[i];
          return (
            <g
              key={node.ahnentafel}
              data-wedge={node.ahnentafel}
              data-person={person.id}
              data-selected={isSel ? 'true' : undefined}
              className="fan-node cursor-pointer"
              style={{ opacity: dimOthers && !onPath ? 0.38 : 1 }}
              onClick={(e) => {
                e.stopPropagation();
                onSelectPerson(person.id);
              }}
              onPointerMove={(e) => onHover(person, node.relationshipLabel, e)}
              onPointerLeave={onHoverEnd}
            >
              <path
                data-anchor
                d={d}
                fill={
                  isBridge ? '#EFECE4' : getQuadrantColor(node.quadrant, node.generation, onPath, isSel, person.branch, branches)
                }
                stroke={isSel ? HIGHLIGHT : isBridge ? '#A47D5B' : '#F9F8F4'}
                strokeDasharray={isBridge ? '4 2.5' : undefined}
                strokeWidth={0.9}
              />
              {label && (
                <g clipPath={`url(#clip-wedge-${node.ahnentafel})`} pointerEvents="none">
                  <g
                    className="fan-label"
                    transform={`translate(${label.cx}, ${label.cy}) rotate(${label.rotateDeg})`}
                    textAnchor="middle"
                    fontFamily={SANS}
                  >
                    <text
                      y={label.fontSize * (label.years ? -0.2 : 0.35)}
                      fill="#23201C"
                      fillOpacity={label.opacity}
                      fontSize={label.fontSize}
                      fontWeight={node.generation <= 2 || onPath ? 500 : 400}
                    >
                      {label.name}
                    </text>
                    {label.years && (
                      <text y={label.fontSize * 0.92} fill="#5C5850" fontSize={label.fontSize * 0.78}>
                        {label.years}
                      </text>
                    )}
                  </g>
                </g>
              )}
            </g>
          );
        })}

        {/* Lineage outline, drawn last so neighbouring wedges cannot cover it */}
        {dimOthers && (
          <g pointerEvents="none" fill="none" strokeLinejoin="round">
            {wedges
              .filter(({ node }) => lineage.has(node.person.id))
              .sort(
                (a, b) =>
                  Number(a.node.person.id === selectedPersonId) -
                  Number(b.node.person.id === selectedPersonId)
              )
              .map(({ node, d }) => (
                <path
                  key={node.ahnentafel}
                  data-lineage={node.person.id}
                  d={d}
                  stroke={node.person.id === selectedPersonId ? HIGHLIGHT : INK}
                  strokeWidth={node.person.id === selectedPersonId ? 2.6 : 1.5}
                  vectorEffect="non-scaling-stroke"
                />
              ))}
          </g>
        )}

        {root && (
          <RootMedallion
            person={root}
            zoomedOut={labelScale < 0.8}
            emphasis={selectedPersonId === root.id ? 'selected' : dimOthers ? 'path' : 'none'}
            onSelectPerson={onSelectPerson}
            onHover={onHover}
            onHoverEnd={onHoverEnd}
          />
        )}
      </>
    );
  }
);

const RootMedallion: React.FC<
  Pick<LayerProps, 'onSelectPerson' | 'onHover' | 'onHoverEnd'> & {
    person: Person;
    /** Drops the dates in favour of a larger name while the chart is small on screen. */
    zoomedOut: boolean;
    emphasis: 'selected' | 'path' | 'none';
  }
> = ({ person, zoomedOut, emphasis, onSelectPerson, onHover, onHoverEnd }) => {
  const { lang, t } = useLanguage();
  const R = 66;
  /** Safe horizontal chord width inside the r=66 medallion at vertical offset `y`, keeping generous margin from the stroke. */
  const safeChord = (y: number, pad = 10) =>
    Math.max(40, 2 * Math.sqrt(Math.max(0, R * R - y * y)) - pad * 2);

  const avatarCy = zoomedOut ? -23 : -22;
  const avatarR = zoomedOut ? 27 : 26;
  const nameStartY = zoomedOut ? 20 : 19;
  const lineH = zoomedOut ? 14 : 11.2;
  const wrapWidth = safeChord(nameStartY + lineH, 10);
  const lines = wrapToTwoLines(compactName(person.displayName), wrapWidth, zoomedOut ? 12.5 : 9.5);
  const nameSize = Math.min(
    zoomedOut ? 13.5 : 10.5,
    ...lines.map((l, i) => {
      const lineY = nameStartY + i * lineH;
      return safeChord(lineY + 2, 10) / Math.max(1, estimateTextWidth(l, 1));
    })
  );

  const rawDateText =
    (person.isLiving
      ? formatLifespanWithAge(person, lang, true)
      : formatLifespan(person, lang)) || t('Startpunt', 'Root');
  const dateY = nameStartY + lines.length * lineH + 1.5;
  const dateMaxW = safeChord(dateY + 2, 9);
  const dateUnits = Math.max(1, estimateTextWidth(rawDateText, 1), rawDateText.length * 0.58);
  const dateSize = Math.min(8.2, Math.max(6.2, dateMaxW / dateUnits));
  const dateText = truncateToWidth(rawDateText, dateMaxW + 0.5, dateSize, 4) || rawDateText;

  return (
    <g
      data-person={person.id}
      data-selected={emphasis === 'selected' ? 'true' : undefined}
      className="cursor-pointer"
      onClick={(e) => {
        e.stopPropagation();
        onSelectPerson(person.id);
      }}
      onPointerMove={(e) => onHover(person, t('Startpersoon', 'Root person'), e)}
      onPointerLeave={onHoverEnd}
    >
      <circle
        data-anchor
        r={R}
        fill="#FFFFFF"
        stroke={emphasis === 'selected' ? HIGHLIGHT : emphasis === 'path' ? INK : '#E2DDD2'}
        strokeWidth={emphasis === 'selected' ? 2.6 : emphasis === 'path' ? 1.8 : 1}
      />
      <SvgAvatar person={person} cx={0} cy={avatarCy} r={avatarR} fontSize={15} />
      <text textAnchor="middle" fontFamily={SANS}>
        {lines.map((l, i) => (
          <tspan key={i} x={0} y={nameStartY + i * lineH} fill={INK} fontSize={nameSize} fontWeight={500}>
            {l}
          </tspan>
        ))}
        {!zoomedOut && (
          <tspan x={0} y={dateY} fill="#6B665D" fontSize={dateSize}>
            {dateText}
          </tspan>
        )}
      </text>
    </g>
  );
};

/* ------------------------------------------------------------------ */
/* Pedigree / descendants                                              */
/* ------------------------------------------------------------------ */

const PILL_H = 20;
const PILL_FONT = 10.5;
const pillWidth = (text: string) => estimateTextWidth(text, PILL_FONT) + 16;

/** Small button inside the chart; `x` is its left edge. */
const SvgPill: React.FC<{
  x: number;
  y: number;
  text: string;
  ariaLabel: string;
  tone: 'plain' | 'open' | 'jump';
  expanded?: boolean;
  onActivate: () => void;
}> = ({ x, y, text, ariaLabel, tone, expanded, onActivate }) => {
  const w = pillWidth(text);
  return (
    <g
      data-pill={tone}
      role="button"
      tabIndex={0}
      aria-label={ariaLabel}
      aria-expanded={expanded}
      className="tree-pill cursor-pointer"
      onClick={(e) => {
        e.stopPropagation();
        onActivate();
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault();
        onActivate();
      }}
    >
      {/* Generous transparent hit area for comfortable mobile tapping */}
      <rect x={x - 6} y={y - 8} width={w + 12} height={PILL_H + 16} fill="transparent" />
      <rect
        className="tree-pill-body"
        x={x}
        y={y}
        width={w}
        height={PILL_H}
        rx={PILL_H / 2}
        fill={tone === 'open' ? '#E4EEEF' : '#FFFFFF'}
        stroke={tone === 'plain' ? '#D5CFC2' : TEAL}
        strokeWidth={0.9}
      />
      <text
        x={x + w / 2}
        y={y + PILL_H / 2 + PILL_FONT * 0.35}
        textAnchor="middle"
        fill={tone === 'plain' ? '#5C5850' : '#2C626A'}
        fontSize={PILL_FONT}
        fontWeight={500}
        fontFamily={SANS}
      >
        {text}
      </text>
    </g>
  );
};

/** Interlocking golden wedding rings centered on married/current couple connectors. */
const MarriageRings: React.FC<{ highlighted?: boolean }> = ({ highlighted = false }) => (
  <g pointerEvents="none">
    <rect
      x={-14}
      y={-9}
      width={28}
      height={18}
      rx={9}
      fill="#FFFFFF"
      stroke={highlighted ? '#B28A48' : '#E0D8C8'}
      strokeWidth={highlighted ? 1.15 : 0.9}
    />
    <circle cx={-3.4} cy={0} r={4.5} fill="none" stroke={GOLD_RING} strokeWidth={1.45} />
    <circle cx={3.4} cy={0} r={4.5} fill="none" stroke={GOLD_RING} strokeWidth={1.45} />
  </g>
);

/**
 * Current partner badge: interlocking golden rings, plus a subtle localized "partner" / "gehuwd"
 * label whenever the same person also has a divorced/former spouse so current vs. former is instant.
 */
const CurrentPartnerBadge: React.FC<{
  lang: Lang;
  showLabel?: boolean;
  isLivingCouple?: boolean;
  highlighted?: boolean;
}> = ({ lang, showLabel = false, isLivingCouple = true, highlighted = false }) => {
  if (!showLabel) return <MarriageRings highlighted={highlighted} />;
  const text = isLivingCouple ? 'partner' : lang === 'en' ? 'married' : 'gehuwd';
  const textW = estimateTextWidth(text, 9);
  const w = Math.max(66, Math.round(textW + 30));
  const ringsCx = -w / 2 + 13.5;
  const textX = -w / 2 + 24;
  return (
    <g pointerEvents="none">
      <rect
        x={-w / 2}
        y={-9.5}
        width={w}
        height={19}
        rx={9.5}
        fill="#F2F8F6"
        stroke={highlighted ? TEAL : '#B3CDC8'}
        strokeWidth={highlighted ? 1.2 : 0.95}
      />
      <circle cx={ringsCx - 2.6} cy={0} r={3.6} fill="none" stroke={GOLD_RING} strokeWidth={1.35} />
      <circle cx={ringsCx + 2.6} cy={0} r={3.6} fill="none" stroke={GOLD_RING} strokeWidth={1.35} />
      <text
        x={textX}
        y={3.1}
        textAnchor="start"
        fill={highlighted ? '#1B4B48' : '#265D5A'}
        fontSize={9}
        fontWeight={500}
        fontFamily={SANS}
      >
        {text}
      </text>
    </g>
  );
};

/** Rounded top-only rectangle path for portrait card branch header tint. */
function topRoundedRectPath(x: number, y: number, w: number, h: number, r: number): string {
  return `M${x},${y + r} Q${x},${y} ${x + r},${y} L${x + w - r},${y} Q${x + w},${y} ${x + w},${y + r} L${x + w},${y + h} L${x},${y + h} Z`;
}

/** Strictly localized "gescheiden" / "divorced" pill on the dashed connector between former spouses. */
const DivorcedTag: React.FC<{ lang: Lang; highlighted?: boolean }> = ({ lang, highlighted = false }) => {
  const text = lang === 'en' ? 'divorced' : 'gescheiden';
  const w = lang === 'en' ? 60 : 68;
  return (
    <g pointerEvents="none">
      <rect
        x={-w / 2}
        y={-9}
        width={w}
        height={18}
        rx={9}
        fill="#FBF5F0"
        stroke={highlighted ? '#9F6B4F' : '#D9C2B3'}
        strokeWidth={highlighted ? 1.15 : 0.9}
      />
      <text
        y={3.1}
        textAnchor="middle"
        fill={highlighted ? '#6E452F' : '#855840'}
        fontSize={9}
        fontFamily={SANS}
        fontStyle="italic"
      >
        {text}
      </text>
    </g>
  );
};

/** Subtle attribution pill on partner-grouped child rails when a person has children across 2+ partners. */
const ChildGroupPill: React.FC<{ tag: TreeChildGroupTag; highlighted: boolean }> = ({ tag, highlighted }) => {
  const w = Math.max(54, Math.round(estimateTextWidth(tag.label, 9) + 18));
  const fill = tag.former ? '#FBF6F2' : '#F2F8F6';
  const stroke = tag.former
    ? highlighted
      ? '#9F6B4F'
      : '#DEC9BA'
    : highlighted
    ? TEAL
    : '#BDD2CE';
  const textColor = tag.former
    ? highlighted
      ? '#6B422D'
      : '#825943'
    : highlighted
    ? '#1D4D4A'
    : '#2C615D';
  return (
    <g pointerEvents="none">
      <rect
        x={-w / 2}
        y={-9}
        width={w}
        height={18}
        rx={9}
        fill={fill}
        stroke={stroke}
        strokeWidth={highlighted ? 1.1 : 0.85}
      />
      <text y={3.1} textAnchor="middle" fill={textColor} fontSize={9} fontWeight={500} fontFamily={SANS}>
        {tag.label}
      </text>
    </g>
  );
};

const FORMER_LINE = {
  stroke: '#B2856B',
  strokeWidth: 1.55,
  strokeDasharray: '5 4',
  strokeLinecap: 'round' as const,
};
const FORMER_LINE_ACTIVE = {
  stroke: '#8A5A40',
  strokeWidth: 2,
  strokeDasharray: '5 4',
  strokeLinecap: 'round' as const,
};
const CURRENT_LINE = {
  stroke: '#B4A488',
  strokeWidth: 1.75,
  strokeLinecap: 'round' as const,
};
const CURRENT_MULTI_LINE = {
  stroke: '#5E8883',
  strokeWidth: 1.9,
  strokeLinecap: 'round' as const,
};
const CURRENT_LINE_ACTIVE = {
  stroke: TEAL,
  strokeWidth: 2.25,
  strokeLinecap: 'round' as const,
};

/** Positions units through CSS so they can glide when a branch opens. */
const at = (x: number, y: number): React.CSSProperties => ({ transform: `translate(${x}px, ${y}px)` });

const TreeLayer = memo<
  LayerProps & {
    layout: TreeLayoutResult;
    mode: 'pedigree' | 'descendants';
    /** Animate towards the new layout; only wanted when a side branch opens or closes. */
    glide: boolean;
    onTogglePill: (unit: TreeUnit, pill: CollateralPill) => void;
    onViewBranch: (personId: string) => void;
  }
>(
  ({
    layout,
    mode,
    glide,
    selectedPersonId,
    lineage,
    dimOthers,
    onSelectPerson,
    onPlayPersonFilm,
    onHover,
    onHoverEnd,
    onTogglePill,
    onViewBranch,
  }) => {
    const { lang } = useLanguage();
    const { branches } = useArchiveConfig();
    const { cellW, cellH, stacked } = layout;
    const pedigree = mode === 'pedigree';

    const links = layout.links
      .map((l) => ({ ...l, onPath: dimOthers && lineage.has(l.sourceId) && lineage.has(l.targetId) }))
      .sort((a, b) => Number(a.onPath) - Number(b.onPath));

    // Partners who co-parent a child on the active lineage path stay prominent so the lineage never looks broken.
    const coParentOfLineageChild = new Set<string>();
    for (const l of links) {
      if (l.onPath && l.coParentId) coParentOfLineageChild.add(l.coParentId);
    }

    /** Coordinates are relative to the unit, which is translated as a whole. */
    const renderCell = (cell: TreeCell, unit: TreeUnit) => {
      const { person: p } = cell;
      const { depth } = unit;
      const x = cell.x - unit.x;
      const y = cell.y - unit.y;
      const isCollateral = cell.role === 'collateral';
      const isSel = selectedPersonId === p.id;
      const onPath = dimOthers && lineage.has(p.id);
      const unitOnPath = dimOthers && unit.cells.some((c) => lineage.has(c.person.id));
      const isCoParentOnPath = dimOthers && !onPath && cell.role === 'partner' && coParentOfLineageChild.has(p.id);
      const isCurrentPartnerContext =
        dimOthers && !onPath && cell.role === 'partner' && !cell.former && unitOnPath;
      const isFormerPartnerContext =
        dimOthers && !onPath && cell.role === 'partner' && cell.former && unitOnPath;

      // Clear 3-tier hierarchy: active lineage (1.0) > current partner / co-parent context (0.88–0.92) > former context (0.74) > background (0.46)
      const cardOpacity =
        !dimOthers || onPath
          ? 1
          : isCoParentOnPath
          ? 0.92
          : isCurrentPartnerContext
          ? 0.88
          : isFormerPartnerContext
          ? 0.74
          : 0.46;

      const pal = getBranchStyle(p.branch, branches);
      const cardStroke = isSel
        ? HIGHLIGHT
        : onPath
        ? INK
        : isCoParentOnPath
        ? '#635C52'
        : isCurrentPartnerContext
        ? '#B8C9C5'
        : pal.border;
      const cardStrokeWidth = isSel ? 2.4 : onPath ? 1.8 : isCoParentOnPath ? 1.45 : isCurrentPartnerContext ? 1.3 : 1.05;

      const lifespan = p.isLiving ? formatLifespanWithAge(p, lang) : formatLifespan(p, lang);
      const lifespanDash = lifespan ? lifespan.replace('–', ' — ') : '';
      const shortBirthPlace = p.birthPlace
        ? localizePlace(p.birthPlace.split('(')[0].split(',')[0].trim(), lang)
        : '';
      const birthLine = shortBirthPlace
        ? `${lang === 'nl' ? 'Geboren in' : 'Born in'} ${shortBirthPlace}`
        : isCollateral && cell.relation
        ? cell.relation
        : '';

      const label = isCollateral
        ? `${cell.relation} ${lang === 'nl' ? 'van' : 'of'} ${unit.collateral!.hostName}`
        : cell.role === 'partner'
        ? lang === 'nl'
          ? `${cell.former ? 'Voormalig partner (gescheiden)' : 'Partner'} van ${unit.cells[0].person.displayName}`
          : `${cell.former ? 'Former spouse (divorced)' : cell.married ? 'Spouse / partner' : 'Partner'} of ${
              unit.cells[0].person.displayName
            }`
        : depth === 0
        ? lang === 'nl'
          ? 'Startpersoon'
          : 'Root person'
        : pedigree
        ? getRelationshipLabel(depth, p.gender, lang)
        : getDescendantLabel(depth, p.gender, lang);

      // ===== VERTICAL PORTRAIT-CARD STYLE (matches museum editorial aesthetic) =====
      if (stacked) {
        const headerH = Math.round(cellH * 0.29);
        const avatarR = cellH >= 160 ? 31 : 26;
        const avatarCy = y + headerH - 2;
        const avatarCx = x + cellW / 2;
        const textW = cellW - 22;
        const nameLines = cardNameLines(p, textW, 13.2);
        const nameTop = avatarCy + avatarR + 18;
        const lifeY = nameTop + nameLines.length * 16 + 1;
        const placeY = lifeY + 15;
        const watchText = lang === 'nl' ? 'Bekijk verhaal' : 'Watch story';
        const watchW = lang === 'nl' ? 106 : 96;

        return (
          <g
            key={p.id}
            data-person={p.id}
            data-cell={cell.role}
            data-selected={isSel ? 'true' : undefined}
            className="fan-node portrait-card cursor-pointer"
            style={{ opacity: cardOpacity }}
            onClick={(e) => {
              e.stopPropagation();
              onSelectPerson(p.id);
            }}
            onPointerMove={(e) => onHover(p, label, e)}
            onPointerLeave={onHoverEnd}
          >
            <g className="portrait-card-shell">
              {/* Card white body */}
              <rect
                data-anchor
                x={x}
                y={y}
                width={cellW}
                height={cellH}
                rx={16}
                fill={isCollateral ? '#FCFBF7' : '#FFFFFF'}
              />
              {/* Soft heritage branch-tinted top header band */}
              <path
                d={topRoundedRectPath(x + 0.5, y + 0.5, cellW - 1, headerH, 15.5)}
                fill={pal.tint}
                fillOpacity={isCollateral ? 0.55 : 0.85}
              />
              {/* Crisp border */}
              <rect
                className="portrait-card-border"
                x={x}
                y={y}
                width={cellW}
                height={cellH}
                rx={16}
                fill="none"
                stroke={cardStroke}
                strokeWidth={cardStrokeWidth}
              />
            </g>

            {/* Centered circular portrait with crisp white halo ring */}
            <circle cx={avatarCx} cy={avatarCy} r={avatarR + 3} fill="#FFFFFF" />
            <SvgAvatar
              person={p}
              cx={avatarCx}
              cy={avatarCy}
              r={avatarR}
              fontSize={avatarR >= 30 ? 15 : 13}
            />
            <circle
              cx={avatarCx}
              cy={avatarCy}
              r={avatarR}
              fill="none"
              stroke="rgba(28,26,23,0.08)"
              strokeWidth={1}
            />

            {/* Small play badge tucked on portrait rim — directly launches person film */}
            {onPlayPersonFilm && (
              <g
                role="button"
                aria-label={`${watchText}: ${p.displayName}`}
                className="cursor-pointer"
                onClick={(e) => {
                  e.stopPropagation();
                  onPlayPersonFilm(p.id);
                }}
              >
                <circle
                  cx={avatarCx + avatarR * 0.72}
                  cy={avatarCy + avatarR * 0.72}
                  r={10.5}
                  fill={TEAL}
                  stroke="#FFFFFF"
                  strokeWidth={2}
                />
                <polygon
                  points={`${avatarCx + avatarR * 0.72 - 2.6},${avatarCy + avatarR * 0.72 - 4} ${avatarCx + avatarR * 0.72 - 2.6},${avatarCy + avatarR * 0.72 + 4} ${avatarCx + avatarR * 0.72 + 4.4},${avatarCy + avatarR * 0.72}`}
                  fill="#FFFFFF"
                />
              </g>
            )}

            {/* Editorial Serif Name + Lifespan + Italic Birthplace */}
            <text textAnchor="middle">
              {nameLines.map((l, i) => (
                <tspan
                  key={i}
                  x={avatarCx}
                  y={nameTop + i * 16}
                  fill={INK}
                  fontFamily={SERIF}
                  fontSize={13.5}
                  fontWeight={500}
                >
                  {l}
                </tspan>
              ))}
              {lifespanDash && (
                <tspan
                  x={avatarCx}
                  y={lifeY}
                  fill="#787267"
                  fontFamily={SANS}
                  fontSize={10.5}
                >
                  {truncateToWidth(lifespanDash, textW, 10.5)}
                </tspan>
              )}
              {birthLine && placeY <= y + cellH - 12 && (
                <tspan
                  x={avatarCx}
                  y={placeY}
                  fill="#3A6A64"
                  fontFamily={SERIF}
                  fontStyle="italic"
                  fontSize={10.5}
                >
                  {truncateToWidth(birthLine, textW, 10.5)}
                </tspan>
              )}
            </text>

            {/* Floating "▶ Bekijk verhaal / Watch story" button on hover or selection */}
            {onPlayPersonFilm && (
              <g
                className="watch-story-pill cursor-pointer"
                role="button"
                aria-label={`${watchText}: ${p.displayName}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onPlayPersonFilm(p.id);
                }}
              >
                <rect
                  x={avatarCx - watchW / 2}
                  y={y + cellH - 13}
                  width={watchW}
                  height={26}
                  rx={13}
                  fill={TEAL}
                  stroke="#FFFFFF"
                  strokeWidth={2.2}
                />
                <polygon
                  points={`${avatarCx - watchW / 2 + 13},${y + cellH - 4.2} ${avatarCx - watchW / 2 + 13},${y + cellH + 4.2} ${avatarCx - watchW / 2 + 19.5},${y + cellH}`}
                  fill="#FFFFFF"
                />
                <text
                  x={avatarCx + 6}
                  y={y + cellH + 3.6}
                  textAnchor="middle"
                  fill="#FFFFFF"
                  fontFamily={SANS}
                  fontSize={10.5}
                  fontWeight={600}
                >
                  {watchText}
                </text>
              </g>
            )}
          </g>
        );
      }

      // ===== HORIZONTAL COMPACT CARD STYLE =====
      const textW = cellW - 72;
      const nameLines = cardNameLines(p, textW, 11.5);
      const detail = isCollateral
        ? [cell.relation, lifespan].filter(Boolean).join(' · ')
        : lifespan || (p.birthPlace && localizePlace(p.birthPlace, lang)) || p.occupation || '';
      const blockH = nameLines.length * 13.5 + (detail ? 13 : 0);
      const lift = blockH > 30 && (isCollateral || unit.pills.length > 0) ? 3 : 0;
      const textX = x + 52;
      const top = y + (cellH - blockH) / 2 + 10 - lift;
      return (
        <g
          key={p.id}
          data-person={p.id}
          data-cell={cell.role}
          data-selected={isSel ? 'true' : undefined}
          className="fan-node portrait-card cursor-pointer"
          style={{ opacity: cardOpacity }}
          onClick={(e) => {
            e.stopPropagation();
            onSelectPerson(p.id);
          }}
          onPointerMove={(e) => onHover(p, label, e)}
          onPointerLeave={onHoverEnd}
        >
          <g className="portrait-card-shell">
            <rect
              data-anchor
              className="portrait-card-border"
              x={x}
              y={y}
              width={cellW}
              height={cellH}
              rx={13}
              fill={isCollateral ? '#FCFBF7' : '#FFFFFF'}
              stroke={cardStroke}
              strokeWidth={cardStrokeWidth}
            />
          </g>
          <SvgAvatar person={p} cx={x + 27} cy={y + cellH / 2} r={17} fontSize={10.5} />
          <text fontFamily={SERIF} textAnchor="start">
            {nameLines.map((l, i) => (
              <tspan key={i} x={textX} y={top + i * 13.5} fill={INK} fontSize={12} fontWeight={500}>
                {l}
              </tspan>
            ))}
            {detail && (
              <tspan x={textX} y={top + nameLines.length * 13.5 + 1} fill="#7B756A" fontFamily={SANS} fontSize={9.5}>
                {truncateToWidth(detail, textW, 9.5)}
              </tspan>
            )}
          </text>
          {onPlayPersonFilm && (
            <g
              role="button"
              aria-label={`${lang === 'nl' ? 'Bekijk verhaal' : 'Watch story'}: ${p.displayName}`}
              className="cursor-pointer opacity-80 hover:opacity-100"
              onClick={(e) => {
                e.stopPropagation();
                onPlayPersonFilm(p.id);
              }}
            >
              <circle cx={x + cellW - 14} cy={y + 15} r={9} fill={TEAL} fillOpacity={0.14} />
              <polygon
                points={`${x + cellW - 16.2},${y + 11.8} ${x + cellW - 16.2},${y + 18.2} ${x + cellW - 10.8},${y + 15}`}
                fill={TEAL}
              />
            </g>
          )}
        </g>
      );
    };

    // In vertical portrait-card mode, keep collateral pills neatly at the top rim so the bottom stays clean for Watch Story!
    const pillY = stacked ? -PILL_H / 2 - 2 : cellH - PILL_H / 2;

    const renderPills = (u: TreeUnit) => {
      if (u.collateral) {
        const { person } = u.cells[0];
        const text = lang === 'nl' ? 'Bekijk tak →' : 'View branch →';
        const w = pillWidth(text);
        return (
          <SvgPill
            x={stacked ? (cellW - w) / 2 : cellW - 8 - w}
            y={pillY}
            text={text}
            ariaLabel={
              lang === 'nl'
                ? `Bekijk de tak van ${cardName(person)}`
                : `View ${cardName(person)}'s branch`
            }
            tone="jump"
            onActivate={() => onViewBranch(person.id)}
          />
        );
      }
      const pillGap = 4;
      const total = (texts: string[]) =>
        texts.reduce((sum, t) => sum + pillWidth(t), (texts.length - 1) * pillGap);
      // Vertical cards have open space on either side, so pills may run slightly past the edge.
      const maxPillsW = stacked ? cellW + 16 : cellW - 6;
      let texts = u.pills.map((p) => `${p.open ? '−' : '+'}${p.label}`);
      if (total(texts) > maxPillsW) {
        texts = texts.map((t) =>
          t
            .replace('broers/zussen', 'br./zus.')
            .replace('broer/zus', 'br./zus.')
            .replace('siblings', 'sibl.')
            .replace('sibling', 'sibl.')
        );
      }
      if (total(texts) > maxPillsW) {
        texts = texts.map((t) =>
          t
            .replace('kinderen', 'kind.')
            .replace('children', 'ch.')
            .replace('brothers', 'br.')
            .replace('sisters', 'sis.')
            .replace('broers', 'br.')
            .replace('zussen', 'zus.')
        );
      }
      if (total(texts) > maxPillsW) {
        texts = texts.map((t) =>
          t
            .replace('1 partner', 'partner')
            .replace('1 ex-partner', 'ex')
            .replace('1 former', 'former')
            .replace('1 child', '1 ch.')
            .replace('1 kind', '1 k.')
        );
      }
      let x = stacked ? (cellW - total(texts)) / 2 : cellW - 8 - total(texts);
      return u.pills.map((pill, i) => {
        const left = x;
        x += pillWidth(texts[i]) + pillGap;
        return (
          <SvgPill
            key={pill.kind}
            x={left}
            y={pillY}
            text={texts[i]}
            ariaLabel={
              lang === 'nl'
                ? `${pill.open ? 'Verberg' : 'Toon'} ${pill.label} van ${cardName(u.cells[0].person)}`
                : `${pill.open ? 'Hide' : 'Show'} ${pill.label} of ${cardName(u.cells[0].person)}`
            }
            tone={pill.open ? 'open' : 'plain'}
            expanded={pill.open}
            onActivate={() => onTogglePill(u, pill)}
          />
        );
      });
    };

    return (
      <g className={glide ? 'tree-glide' : undefined}>
        {layout.brackets.map((b) => (
          <path
            key={b.key}
            data-bracket={b.half ? 'half' : 'full'}
            d={b.d}
            fill="none"
            className="fan-node tree-reveal"
            stroke="#CFC9BB"
            strokeWidth={1.3}
            strokeDasharray={b.half ? '2 3' : undefined}
            style={{ opacity: dimOthers ? 0.38 : 1 }}
          />
        ))}
        {layout.couples.map((c) => {
          const coupleFull = dimOthers && c.personIds.every((id) => lineage.has(id));
          const coupleTouched = dimOthers && c.personIds.some((id) => lineage.has(id));
          const lineStyle = c.former
            ? coupleFull
              ? FORMER_LINE_ACTIVE
              : FORMER_LINE
            : coupleFull
            ? CURRENT_LINE_ACTIVE
            : c.showStatusLabel
            ? CURRENT_MULTI_LINE
            : CURRENT_LINE;
          return (
            <path
              key={c.key}
              data-couple={c.former ? 'former' : 'married'}
              d={c.d}
              fill="none"
              className={c.collateral ? 'fan-node tree-reveal' : 'fan-node'}
              {...lineStyle}
              style={{ opacity: !dimOthers || coupleFull ? 1 : coupleTouched ? 0.9 : 0.42 }}
            />
          );
        })}
        {links.map((l) => {
          const isSelectedPartnerChild =
            dimOthers && !l.onPath && selectedPersonId !== null && l.coParentId === selectedPersonId;
          return (
            <path
              key={l.key}
              data-link={l.onPath ? 'path' : 'plain'}
              d={l.d}
              fill="none"
              className="fan-node"
              stroke={l.onPath ? INK : isSelectedPartnerChild ? '#9A8E7D' : '#C5BEB0'}
              strokeWidth={l.onPath ? 2.5 : isSelectedPartnerChild ? 1.6 : 1.35}
              style={{ opacity: !dimOthers || l.onPath ? 1 : isSelectedPartnerChild ? 0.78 : 0.42 }}
            />
          );
        })}
        {layout.units.map((u) => {
          const line = u.cells[0];
          const unitOnPath = u.cells.some((c) => lineage.has(c.person.id));
          const lineCenterX = line.x - u.x + cellW / 2;
          return (
            <g
              key={u.key}
              data-unit={u.depth}
              className={u.collateral ? 'tree-unit tree-reveal' : 'tree-unit'}
              style={at(u.x, u.y)}
            >
              {u.hasMore && (
                <path
                  d={
                    !stacked
                      ? `M${u.w},${u.h / 2} h20`
                      : pedigree
                      ? `M${lineCenterX},0 v-18`
                      : `M${lineCenterX},${u.h} v18`
                  }
                  stroke="#B4AD9E"
                  strokeWidth={1.4}
                  strokeDasharray="2 3"
                  opacity={dimOthers && !unitOnPath ? 0.42 : 1}
                >
                  <title>{lang === 'nl' ? 'Meer generaties bekend' : 'More generations recorded'}</title>
                </path>
              )}
              {/* Partner connector paths (drawn under cards so line ends tuck cleanly behind borders) */}
              {u.bonds.map((b) => {
                const bothOnPath = dimOthers && lineage.has(b.personId) && lineage.has(b.partnerId);
                const carriesPathChild =
                  dimOthers && links.some((l) => l.onPath && l.sourceId === b.personId && l.coParentId === b.partnerId);
                const bondActive = bothOnPath || carriesPathChild;
                const bondOpacity =
                  !dimOthers || bondActive
                    ? 1
                    : unitOnPath && !b.former
                    ? 0.94
                    : unitOnPath && b.former
                    ? 0.82
                    : 0.48;
                const lineStyle = b.former
                  ? bondActive
                    ? FORMER_LINE_ACTIVE
                    : FORMER_LINE
                  : bondActive
                  ? CURRENT_LINE_ACTIVE
                  : b.showStatusLabel
                  ? CURRENT_MULTI_LINE
                  : CURRENT_LINE;
                return (
                  <path
                    key={`${b.key}-line`}
                    data-couple={b.former ? 'former' : 'current'}
                    d={b.d}
                    fill="none"
                    className="fan-node"
                    {...lineStyle}
                    style={{ opacity: bondOpacity }}
                  />
                );
              })}
              {/* Person & partner cards */}
              {u.cells.map((c) => renderCell(c, u))}
              {/* Partner bond badges (drawn above bond lines & child stems so badges sit crisp and uncrossed) */}
              {u.bonds.map((b) => {
                const bothOnPath = dimOthers && lineage.has(b.personId) && lineage.has(b.partnerId);
                const carriesPathChild =
                  dimOthers && links.some((l) => l.onPath && l.sourceId === b.personId && l.coParentId === b.partnerId);
                const bondActive = bothOnPath || carriesPathChild;
                const badgeOpacity =
                  !dimOthers || bondActive
                    ? 1
                    : unitOnPath && !b.former
                    ? 0.96
                    : unitOnPath && b.former
                    ? 0.84
                    : 0.52;
                return (
                  <g
                    key={`${b.key}-badge`}
                    data-couple-badge={b.former ? 'former' : 'current'}
                    className="fan-node"
                    transform={`translate(${b.badge.x}, ${b.badge.y})`}
                    style={{ opacity: badgeOpacity }}
                  >
                    {b.former ? (
                      <DivorcedTag lang={lang} highlighted={bondActive} />
                    ) : (
                      <CurrentPartnerBadge
                        lang={lang}
                        showLabel={b.showStatusLabel}
                        isLivingCouple={b.isLivingCouple}
                        highlighted={bondActive}
                      />
                    )}
                  </g>
                );
              })}
              {(u.collateral || u.pills.length > 0) && (
                <g className="fan-node" style={{ opacity: dimOthers && !unitOnPath ? 0.58 : 1 }}>
                  {renderPills(u)}
                </g>
              )}
            </g>
          );
        })}
        {/* Partner-grouped child attribution pills (Vertical Descendants when a person has 2+ partners) */}
        {layout.childGroupTags.map((tag) => {
          const tagHighlighted =
            dimOthers &&
            (tag.childIds.some((id) => lineage.has(id)) || selectedPersonId === tag.partnerId);
          const parentOnPath = dimOthers && lineage.has(tag.parentId);
          const tagOpacity = !dimOthers || tagHighlighted ? 1 : parentOnPath ? 0.82 : 0.45;
          return (
            <g
              key={tag.key}
              data-child-group={tag.partnerId}
              className="tree-unit fan-node"
              pointerEvents="none"
              style={{ ...at(tag.x, tag.y), opacity: tagOpacity }}
            >
              <ChildGroupPill tag={tag} highlighted={tagHighlighted} />
            </g>
          );
        })}
        {/* Pedigree couple badges (interlocking rings in both vertical & horizontal, or localized divorced pill) */}
        {layout.couples.map((c) => {
          const coupleFull = dimOthers && c.personIds.every((id) => lineage.has(id));
          const coupleTouched = dimOthers && c.personIds.some((id) => lineage.has(id));
          return (
            <g
              key={`${c.key}-tag`}
              className={c.collateral ? 'tree-unit tree-reveal' : 'tree-unit'}
              pointerEvents="none"
              style={{
                ...at(c.tag.x, c.tag.y),
                opacity: !dimOthers || coupleFull ? 1 : coupleTouched ? 0.92 : 0.48,
              }}
            >
              {c.former ? (
                <DivorcedTag lang={lang} highlighted={coupleFull || coupleTouched} />
              ) : (
                <CurrentPartnerBadge
                  lang={lang}
                  showLabel={Boolean(c.showStatusLabel)}
                  isLivingCouple={Boolean(c.isLivingCouple)}
                  highlighted={coupleFull || coupleTouched}
                />
              )}
            </g>
          );
        })}
      </g>
    );
  }
);

const LEVEL_NAMES = {
  nl: {
    pedigree: ['Start', 'Ouders', 'Grootouders', 'Overgrootouders'],
    descendants: ['Start', 'Kinderen', 'Kleinkinderen', 'Achterkleinkinderen'],
  },
  en: {
    pedigree: ['Root', 'Parents', 'Grandparents', 'Great-grandparents'],
    descendants: ['Root', 'Children', 'Grandchildren', 'Great-grandchildren'],
  },
};

/** Generation headers that stay on screen while the tree pans underneath. */
const GenerationRail: React.FC<{
  layout: TreeLayoutResult;
  mode: 'pedigree' | 'descendants';
  orientation: TreeOrientation;
  view: d3.ZoomTransform;
}> = ({ layout, mode, orientation, view }) => {
  const { lang, t } = useLanguage();
  const horizontal = orientation === 'horizontal';
  return (
    <>
      {/* Cards panned under the headers fade out instead of colliding with them. */}
      {horizontal && (
        <div
          className={`pointer-events-none absolute inset-x-0 top-0 bg-linear-to-b from-[#F9F8F4] from-80% to-transparent ${
            mode === 'pedigree' ? 'h-[146px] sm:h-28' : 'h-28'
          }`}
        />
      )}
      <div
        className={`pointer-events-none absolute overflow-hidden ${
          horizontal
            ? `inset-x-0 h-8 ${mode === 'pedigree' ? 'top-[110px] sm:top-16' : 'top-16'}`
            : `top-16 bottom-20 left-0 w-44 ${mode === 'pedigree' ? 'max-sm:[clip-path:inset(44px_0_0)]' : ''}`
        }`}
      >
        {layout.levels.map((lv) => {
          const mid = lv.start + lv.size / 2;
          const name = lv.depth < 0 ? t('Kinderen', 'Children') : LEVEL_NAMES[lang][mode][lv.depth];
          // Without room for the long form, show just the number.
          const roomy = !horizontal || (lv.size + 70) * view.k > 165;
          return (
            <div
              key={lv.depth}
              data-gen={lv.depth + 1}
              className={`absolute rounded-full border border-[#E5DFD3]/70 bg-[#F4F1EA]/88 whitespace-nowrap text-[#7B756A] backdrop-blur-xs ${
                horizontal ? 'px-2.5 py-0.5 text-[11px]' : 'px-1.5 py-0.5 text-[11px] sm:px-2 sm:text-[11px]'
              }`}
              style={
                horizontal
                  ? { left: view.applyX(mid), top: 2, transform: 'translateX(-50%)' }
                  : // In the gap above its row, so it never covers a name.
                    { left: 10, top: view.applyY(lv.start - 10) - 64 - 3, transform: 'translateY(-100%)' }
              }
            >
              {lv.depth < 0 ? (
                name
              ) : horizontal ? (
                <>
                  <span className="font-medium text-[#1C1A17]">Gen {lv.depth + 1}</span>
                  {name && roomy ? ` · ${name}` : ''}
                </>
              ) : (
                <>
                  <span className="font-medium text-[#1C1A17] sm:hidden">G{lv.depth + 1}</span>
                  <span className="hidden sm:inline">
                    <span className="font-medium text-[#1C1A17]">Gen {lv.depth + 1}</span>
                    {name ? ` · ${name}` : ''}
                  </span>
                </>
              )}
            </div>
          );
        })}
      </div>
    </>
  );
};

/* ------------------------------------------------------------------ */
/* Overlays                                                            */
/* ------------------------------------------------------------------ */

const PersonHoverCard: React.FC<{
  person: Person;
  label: string;
  sourcesById: Map<string, SourceRecord>;
  artifactsById: Map<string, Artifact>;
}> = ({ person, label, sourcesById, artifactsById }) => {
  const { lang, t } = useLanguage();
  const sources = getLinkedSources(person, sourcesById);
  const artifactCount = person.artifactIds.filter((id) => artifactsById.has(id)).length;
  const place = person.birthPlace || person.deathPlace;
  const rest = [
    sources.length > 2
      ? `+${sources.length - 2} ${sources.length === 3 ? t('bron', 'source') : t('bronnen', 'sources')}`
      : '',
    artifactCount > 0
      ? `${artifactCount} ${artifactCount === 1 ? t('archiefstuk', 'artifact') : t('archiefstukken', 'artifacts')}`
      : '',
  ].filter(Boolean);
  return (
    <div className="p-3.5 text-[12px]" data-hover-card={person.id}>
      <div className="flex items-start gap-3">
        <PersonAvatar person={person} className="h-12 w-12" textClassName="text-[14px] font-medium" />
        <div className="min-w-0 flex-1">
          <div className="text-[12px] leading-snug font-medium">{person.displayName}</div>
          <div className="mt-0.5 text-[11px] text-[#6B665D]">
            {[formatLifespanWithAge(person, lang), label].filter(Boolean).join(' · ')}
          </div>
          {place && (
            <div className="mt-0.5 flex items-start gap-1 text-[11px] text-[#6B665D]">
              <MapPin className="mt-0.5 h-3 w-3 shrink-0 text-[#9B9589]" />
              <span className="line-clamp-2">{localizePlace(place, lang)}</span>
            </div>
          )}
        </div>
      </div>
      <div className="mt-2.5">
        <VerificationBadge person={person} sources={sources} />
      </div>
      <div className="mt-2.5 space-y-2 border-t border-[#F0EDE6] pt-2.5">
        {sources.length === 0 && <div className="text-[11px] text-[#8C867B]">{t('Nog geen bron gekoppeld', 'No source linked yet')}</div>}
        {sources.slice(0, 2).map((s) => (
          <div key={s.id}>
            <div className="line-clamp-2 leading-snug text-[#2A2722]">{s.title}</div>
            <div className="mt-0.5 truncate text-[11px] text-[#8C867B]">
              {[s.repository, s.reference].filter(Boolean).join(' · ')}
            </div>
          </div>
        ))}
        {rest.length > 0 && (
          <div className="text-[11px] font-medium text-[#3B7A82]">{rest.join(' · ')}</div>
        )}
      </div>
    </div>
  );
};

/** Shown when the root has (almost) no descendants: offers ancestors that do. */
const ProgenitorHelper: React.FC<{
  rootPerson: Person;
  descendantCount: number;
  peopleById: Map<string, Person>;
  drawerOpen: boolean;
  onViewFrom: (id: string) => void;
  onDismiss: () => void;
}> = ({ rootPerson, descendantCount, peopleById, drawerOpen, onViewFrom, onDismiss }) => {
  const { t } = useLanguage();
  const progenitors = useMemo(() => {
    const own = findProgenitors(rootPerson.id, peopleById);
    if (own.length > 0) return own;
    // Nobody suitable above this person: try the families of their partners.
    return rootPerson.spouseIds.flatMap((id) => findProgenitors(id, peopleById)).slice(0, 4);
  }, [rootPerson, peopleById]);
  if (progenitors.length === 0) return null;
  return (
    <div
      data-helper
      className={`pill-shadow absolute w-[min(530px,calc(100%-2rem))] -translate-x-1/2 rounded-2xl bg-white/95 p-4 text-[12px] backdrop-blur-md ${
        drawerOpen ? 'bottom-[10.25rem] left-1/2 sm:bottom-32 lg:left-[calc(50%-223px)]'
          : 'bottom-[10.25rem] left-1/2 sm:bottom-32 lg:bottom-20'
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="font-serif-editorial text-[17px] leading-tight text-[#1C1A17]">
            {rootPerson.displayName}{' '}
            {descendantCount === 0
              ? t('heeft nog geen vastgelegde nazaten', 'has no recorded descendants yet')
              : descendantCount === 1
              ? t('heeft slechts 1 vastgelegde nazaat', 'has only 1 recorded descendant')
              : t(
                  `heeft slechts ${descendantCount} vastgelegde nazaten`,
                  `has only ${descendantCount} recorded descendants`
                )}
          </div>
          <div className="mt-0.5 text-[11px] text-[#7B756A]">
            {t(
              'Begin bij een van de vroegste bevestigde voorouders van de familie.',
              'Start from one of the earliest confirmed ancestors in the family instead.'
            )}
          </div>
        </div>
        <button
          onClick={onDismiss}
          className="rounded-full p-1 text-[#8C867B] transition hover:bg-[#F2F0E9] hover:text-[#1C1A17]"
          aria-label={t('Suggesties sluiten', 'Dismiss suggestions')}
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      <ul className="mt-2.5 divide-y divide-[#F0EDE6]">
        {progenitors.map(({ person, descendantCount: n, viaProbable }) => (
          <li key={person.id} className="flex items-center gap-3 py-2 last:pb-0">
            <PersonAvatar person={person} className="h-8 w-8" />
            <div className="min-w-0 flex-1">
              <div className="truncate font-medium text-[#1C1A17]">
                {cardName(person)}
                {person.birthYear ? ` (${person.birthYear})` : ''}
              </div>
              <div className="text-[11px] text-[#7B756A]">
                {n} {t('nazaten', 'descendants')}
                {viaProbable ? t(' · deels via waarschijnlijke schakels', ' · includes probable links') : ''}
              </div>
            </div>
            <button
              onClick={() => onViewFrom(person.id)}
              aria-label={t(`Bekijk nazaten van ${person.displayName}`, `View descendants from ${person.displayName}`)}
              className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#1C1A17] px-3 py-1.5 text-[11px] font-medium text-[#FAF9F5] transition hover:bg-[#332F2A]"
            >
              <span className="hidden sm:inline">{t('Bekijk nazaten', 'View descendants from here')}</span>
              <span className="sm:hidden">{t('Bekijk', 'View')}</span>
              <ArrowRight className="h-3 w-3" />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
};

const FanLegend: React.FC<{ rootId: string; peopleById: Map<string, Person>; drawerOpen: boolean }> = ({
  rootId,
  peopleById,
  drawerOpen,
}) => {
  const { t } = useLanguage();
  const { branches } = useArchiveConfig();
  const get = (id?: string) => (id ? peopleById.get(id) : undefined);
  const root = get(rootId);
  const father = get(root?.fatherId);
  const mother = get(root?.motherId);
  const ancestors = [get(father?.fatherId), get(father?.motherId), get(mother?.fatherId), get(mother?.motherId)];
  const labels = [
    ancestors[0]?.lastName || father?.lastName || t('Vaders vader', 'Paternal grandfather'),
    ancestors[1]?.lastName || t('Vaders moeder', 'Paternal grandmother'),
    ancestors[2]?.lastName || mother?.lastName || t('Moeders vader', 'Maternal grandfather'),
    ancestors[3]?.lastName || t('Moeders moeder', 'Maternal grandmother'),
  ];
  const swatches = ancestors.map((p) => getBranchStyle(p?.branch || 'core', branches).border);
  return (
    <div
      className={`pointer-events-none absolute bottom-[calc(10.25rem+env(safe-area-inset-bottom,0px))] left-1/2 w-max -translate-x-1/2 grid-cols-[auto_auto] items-center gap-x-4 gap-y-1 rounded-2xl bg-white/80 px-3.5 py-2 text-[11px] text-[#6B665D] backdrop-blur-sm sm:hidden md:bottom-20 md:gap-4 md:rounded-full md:px-4 md:py-1.5 md:text-[11px] ${
        drawerOpen ? 'hidden' : 'grid md:flex'
      }`}
    >
      {labels.map((lbl, idx) => (
        <span key={idx} className="flex items-center gap-1.5 whitespace-nowrap">
          <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: swatches[idx] }} />
          {lbl}
        </span>
      ))}
    </div>
  );
};

/* ------------------------------------------------------------------ */
/* View                                                                */
/* ------------------------------------------------------------------ */

function focusTarget(personId: string, layout: TreeLayoutResult | null, nodes: FanNode[]) {
  if (layout) {
    for (const unit of layout.units) {
      const cell = unit.cells.find((c) => c.person.id === personId);
      if (cell) return { x: cell.x + layout.cellW / 2, y: cell.y + layout.cellH / 2, k: 0.95 };
    }
    return null;
  }
  // A collapsed pedigree can show the same ancestor at several depths.
  const node = nodes.reduce<FanNode | undefined>(
    (best, n) => n.person.id === personId && (!best || n.generation < best.generation) ? n : best,
    undefined
  );
  if (!node) return null;
  const ring = RING_RADII[node.generation];
  const r = node.generation === 0 ? 0 : (ring.inner + ring.outer) / 2;
  const mid = (node.startAngle + node.endAngle) / 2;
  const thickness = Math.max(1, r * (node.endAngle - node.startAngle));
  return {
    x: Math.sin(mid) * r,
    y: -Math.cos(mid) * r,
    k: node.generation === 0 ? 1 : Math.max(0.9, Math.min(3.2, 27 / thickness)),
  };
}

export const FanChartView: React.FC<FanChartViewProps> = ({
  rootId,
  peopleById,
  sourcesById,
  artifactsById,
  maxGenerations,
  viewMode,
  orientation,
  selectedPersonId,
  highlightedPersonId,
  rightDrawerOpen,
  onBackgroundClick,
  onSelectPerson,
  onPlayPersonFilm,
  onViewFrom,
  onZoomChange,
  zoomCommand,
  focusTrigger,
}) => {
  const { lang, t } = useLanguage();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const gRef = useRef<SVGGElement | null>(null);
  const zoomRef = useRef<d3.ZoomBehavior<SVGSVGElement, unknown> | null>(null);
  const [view, setView] = useState<d3.ZoomTransform>(d3.zoomIdentity);

  const rootPerson = peopleById.get(rootId);

  const activeHighlightId = highlightedPersonId ?? selectedPersonId;
  const lineage = useMemo(
    () => computeLineageIds(rootId, activeHighlightId, peopleById),
    [rootId, activeHighlightId, peopleById]
  );
  // The generation control stops at 17, but the path finder and fan support two deeper rings.
  const fanDepth = useMemo(() => {
    if (viewMode !== 'fan' || !activeHighlightId || maxGenerations < 17) return maxGenerations;
    const paths = findAllAncestralPaths(rootId, activeHighlightId, peopleById);
    return paths.length ? Math.max(maxGenerations, Math.min(...paths.map((p) => p.length - 1))) : maxGenerations;
  }, [viewMode, rootId, peopleById, maxGenerations, activeHighlightId]);
  const fanNodes = useMemo(
    () => (viewMode === 'fan' ? buildFanNodes(rootId, peopleById, fanDepth, lang) : []),
    [viewMode, rootId, peopleById, fanDepth, lang]
  );
  // A selected bloodline that runs past the generation limit is revealed in full. It stays
  // revealed until a longer one replaces it, so clicking along the line never moves the camera.
  const [revealed, setRevealed] = useState<{ rootId: string; ids: Set<string> } | null>(null);
  // Changes identity whenever the chart itself changes, as opposed to a side branch opening in it.
  const frame = useMemo(
    () => ({}),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [viewMode, rootId, peopleById, maxGenerations, orientation, revealed]
  );
  /** Side branches: `all` is the default for every card, `flipped` holds the exceptions. */
  const [sides, setSides] = useState<{
    all: boolean;
    flipped: ReadonlySet<string>;
    /** Where the last change was made, and which card has to stay put on screen. */
    frame: object | null;
    pin?: { unitKey: string; at: number };
    added: string[];
  }>({ all: false, flipped: new Set(), frame: null, added: [] });
  const glide = sides.frame === frame;
  // Descent is found via parent IDs, but the layout walks children. Supply any missing
  // reverse links on the highlighted line without mutating the source records.
  const layoutPeople = useMemo(() => {
    if (viewMode !== 'descendants' || !activeHighlightId) return peopleById;
    const path = findDescendantPath(rootId, activeHighlightId, peopleById);
    let result = peopleById;
    for (let i = 1; i < path.length; i++) {
      const parent = result.get(path[i - 1]);
      if (!parent || parent.childrenIds.includes(path[i])) continue;
      if (result === peopleById) result = new Map(peopleById);
      result.set(parent.id, { ...parent, childrenIds: [...parent.childrenIds, path[i]] });
    }
    return result;
  }, [viewMode, activeHighlightId, rootId, peopleById]);
  const treeLayout = useMemo(
    () =>
      viewMode === 'fan'
        ? null
        : buildTreeLayout(
            viewMode,
            rootId,
            layoutPeople,
            maxGenerations,
            orientation,
            revealed?.rootId === rootId ? revealed.ids : undefined,
            {
              isShown: (key) => sides.all !== sides.flipped.has(key),
              pin: sides.frame === frame ? sides.pin : undefined,
            },
            lang
          ),
    [viewMode, rootId, layoutPeople, maxGenerations, orientation, revealed, sides, frame, lang]
  );
  const pinTo = (u: TreeUnit) => ({
    unitKey: u.key,
    at: orientation === 'horizontal' ? u.y + u.h / 2 : u.x + u.w / 2,
  });
  const handleTogglePill = useCallback(
    (unit: TreeUnit, pill: CollateralPill) =>
      setSides((s) => {
        const flipped = new Set(s.flipped);
        // Open or close everything behind this pill, whatever the default is.
        for (const key of pill.keys) {
          if (s.all === pill.open) flipped.add(key);
          else flipped.delete(key);
        }
        return { ...s, flipped, frame, pin: pinTo(unit), added: pill.open ? [] : pill.keys };
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [frame, orientation]
  );
  /** Continue from a sibling or child, with their own children already in view. */
  const handleViewBranch = useCallback(
    (personId: string) => {
      setSides((s) => {
        const flipped = new Set(s.flipped);
        for (const id of peopleById.get(personId)?.childrenIds ?? []) {
          const key = collateralKey('child', personId, id);
          if (s.all) flipped.delete(key);
          else flipped.add(key);
        }
        return { ...s, flipped, frame: null, pin: undefined, added: [] };
      });
      onViewFrom(personId);
    },
    [peopleById, onViewFrom]
  );
  const collateralKeys = useMemo(
    () => new Set((treeLayout?.units ?? []).flatMap((u) => u.pills.flatMap((p) => p.keys))),
    [treeLayout]
  );
  const allSidesShown =
    collateralKeys.size > 0 && [...collateralKeys].every((k) => sides.all !== sides.flipped.has(k));
  const needsReveal = useMemo(() => {
    if (!treeLayout || !activeHighlightId || !lineage.size || revealed?.ids === lineage) return false;
    const shown = new Set(treeLayout.units.flatMap((u) => u.cells.map((c) => c.person.id)));
    if ([...lineage].every((id) => shown.has(id))) return false;
    // Only relatives in this view's direction can be revealed.
    return viewMode === 'pedigree'
      ? findAllAncestralPaths(rootId, activeHighlightId, peopleById).length > 0
      : findDescendantPath(rootId, activeHighlightId, peopleById).length > 0;
  }, [treeLayout, activeHighlightId, lineage, revealed, viewMode, rootId, peopleById]);
  useLayoutEffect(() => {
    if (needsReveal) setRevealed({ rootId, ids: lineage });
  }, [needsReveal, rootId, lineage]);
  // Only dim when the highlighted line actually shows up in this view beyond the root itself.
  const dimOthers = useMemo(() => {
    const visible = treeLayout
      ? treeLayout.units.flatMap((u) => u.cells.map((c) => c.person.id))
      : fanNodes.map((n) => n.person.id);
    return visible.some((id) => id !== rootId && lineage.has(id));
  }, [treeLayout, fanNodes, lineage, rootId]);

  const descendantCount = useMemo(
    () => (viewMode === 'descendants' ? countDescendants(rootId, peopleById) : 0),
    [viewMode, rootId, peopleById]
  );
  const [helperDismissedFor, setHelperDismissedFor] = useState<string | null>(null);
  const showHelper =
    viewMode === 'descendants' && !!rootPerson && descendantCount <= 2 && helperDismissedFor !== rootId &&
    activeHighlightId !== focusTrigger?.personId;

  /* ---- Hover card ---- */
  const [hovered, setHovered] = useState<{
    person: Person;
    label: string;
    anchor: Box;
    pointer: { x: number; y: number };
  } | null>(null);
  const hoverKey = useRef<Element | null>(null);
  const hoverTimer = useRef<number | undefined>(undefined);

  const endHover = useCallback(() => {
    window.clearTimeout(hoverTimer.current);
    hoverKey.current = null;
    setHovered(null);
  }, []);
  const handleHover = useCallback<HoverHandler>((person, label, e) => {
    const el = e.currentTarget;
    if (e.pointerType !== 'mouse' || e.buttons !== 0 || hoverKey.current === el) return;
    window.clearTimeout(hoverTimer.current);
    hoverKey.current = el;
    const pointer = { x: e.clientX, y: e.clientY };
    hoverTimer.current = window.setTimeout(() => {
      const r = (el.querySelector('[data-anchor]') ?? el).getBoundingClientRect();
      setHovered({
        person,
        label,
        pointer,
        anchor: { left: r.left, top: r.top, right: r.right, bottom: r.bottom },
      });
    }, 90);
  }, []);
  useEffect(() => () => window.clearTimeout(hoverTimer.current), []);
  useEffect(endHover, [endHover, fanNodes, treeLayout]);

  /* ---- Zoom & pan ---- */
  const panned = useRef(false);
  const handledFocusTs = useRef<number | null>(null);
  const framed = useRef<object | null>(null);
  const lastZoomCommand = useRef(zoomCommand);
  const [measurement, setMeasurement] = useState(0);
  const onZoomChangeRef = useRef(onZoomChange);
  onZoomChangeRef.current = onZoomChange;
  const drawerOpen = rightDrawerOpen ?? !!selectedPersonId;
  const drawerOpenRef = useRef(drawerOpen);
  drawerOpenRef.current = drawerOpen;

  /** Part of the canvas that is not covered by the drawer. */
  const usableSize = () => {
    const rect = containerRef.current!.getBoundingClientRect();
    const inset = drawerOpenRef.current && rect.width >= 900 ? DRAWER_INSET : 0;
    return { width: rect.width - inset, height: rect.height };
  };

  useLayoutEffect(() => {
    if (!svgRef.current || !gRef.current) return;
    const svg = d3.select(svgRef.current);
    const g = d3.select(gRef.current);
    let rafId: number | null = null;
    let pendingTransform: d3.ZoomTransform | null = null;
    let lastReportedZoomPct: number | null = null;

    const zoom = d3
      .zoom<SVGSVGElement, unknown>()
      .scaleExtent([MIN_ZOOM, MAX_ZOOM])
      // d3's default, plus: opening and closing a pill quickly is not a double-click zoom.
      .filter(
        (e: MouseEvent) =>
          (!e.ctrlKey || e.type === 'wheel') &&
          !e.button &&
          !(e.type === 'dblclick' && (e.target as Element).closest('[data-pill]'))
      )
      .on('zoom', (event: d3.D3ZoomEvent<SVGSVGElement, unknown>) => {
        const source = event.sourceEvent?.type;
        if (source === 'mousemove' || source === 'touchmove') panned.current = true;
        // Immediate SVG DOM transform keeps pan/zoom at native 60fps while batching React commits via rAF.
        g.attr('transform', event.transform.toString());
        pendingTransform = event.transform;
        endHover();
        if (rafId === null) {
          rafId = window.requestAnimationFrame(() => {
            rafId = null;
            const next = pendingTransform;
            if (!next) return;
            setView(next);
            const pct = Math.round(next.k * 100);
            if (pct !== lastReportedZoomPct) {
              lastReportedZoomPct = pct;
              onZoomChangeRef.current(pct);
            }
          });
        }
      });
    zoomRef.current = zoom;
    svg.call(zoom);
    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      svg.interrupt();
      svg.on('.zoom', null);
      framed.current = null;
      handledFocusTs.current = null;
    };
  }, [endHover]);

  // One camera decision per frame/command. Wait for the final layout and a measurable canvas
  // before consuming focus; subsequent renders must not undo the user's pan or zoom.
  useLayoutEffect(() => {
    if (needsReveal || !svgRef.current || !zoomRef.current || !containerRef.current) return;
    const freshFocus =
      focusTrigger && focusTrigger.ts !== handledFocusTs.current && Date.now() - focusTrigger.ts <= 3000
        ? focusTrigger
        : null;
    const frameChanged = framed.current !== frame;
    if (!frameChanged && !freshFocus) return;
    if (freshFocus && viewMode === 'pedigree' && freshFocus.personId === rootId && treeLayout) {
      // A collateral jump makes this person the root. Show their immediate family around them.
      const closed = treeLayout.units[0].pills.filter((pill) => !pill.open);
      if (closed.length) {
        const flipped = new Set(sides.flipped);
        for (const key of closed.flatMap((pill) => pill.keys)) {
          if (sides.all) flipped.delete(key);
          else flipped.add(key);
        }
        setSides({ all: sides.all, flipped, frame: null, added: [] });
        return;
      }
    }
    const { width, height } = usableSize();
    if (width <= 0 || height <= 0) {
      const observer = new ResizeObserver(([entry]) => {
        if (entry.contentRect.width > 0 && entry.contentRect.height > 0) {
          observer.disconnect();
          setMeasurement((n) => n + 1);
        }
      });
      observer.observe(containerRef.current);
      return () => observer.disconnect();
    }
    if (freshFocus) {
      const target = focusTarget(freshFocus.personId, treeLayout, fanNodes);
      if (target) {
        const transform = d3.zoomIdentity
          .translate(width / 2 - target.x * target.k, height / 2 - target.y * target.k)
          .scale(target.k);
        const svg = d3.select(svgRef.current).interrupt();
        handledFocusTs.current = freshFocus.ts;
        lastZoomCommand.current = zoomCommand;
        framed.current = frame;
        if (frameChanged) {
          svg.call(zoomRef.current.transform, transform);
          setView(transform);
        } else {
          svg.transition().duration(550).call(zoomRef.current.transform, transform);
        }
        return;
      }
    }
    if (!frameChanged) return;
    framed.current = frame;
    const small = width < 640;

    let b: TreeLayoutResult['bounds'];
    let rootCentre = { x: 0, y: 0 };
    let pad = { left: 24, right: 24, top: 64, bottom: 116 };
    let [minK, maxK] = [MIN_ZOOM, 1.2];
    if (treeLayout) {
      b = treeLayout.bounds;
      const u = treeLayout.units[0];
      const vertical = orientation === 'vertical';
      rootCentre = { x: u.x + u.w / 2, y: u.y + u.h / 2 };
      pad = {
        left: small ? 12 : 32,
        right: small ? 12 : 32,
        // Clears the header, the generation labels and (pedigree on a phone) the side-branch button.
        top: small && viewMode === 'pedigree' ? 156 : vertical ? 100 : 112,
        // A phone stacks the tree controls and the archivist launcher above the navigation.
        bottom: showHelper ? (small ? 480 : Math.min(340, height * 0.42)) : small ? 132 : 88,
      };
      // Large trees stay readable and start at the root instead of shrinking to dust.
      [minK, maxK] = [small ? 0.6 : 0.72, 1.1];
      const between = (lo: number, v: number, hi: number) => Math.max(lo, Math.min(hi, v));
      if (vertical && viewMode === 'pedigree') {
        // Give up a little size when that brings every generation out from under the header
        // and keeps G2 parents (including divorced parents) inside narrow phone viewports (<480px).
        const vertFit = (height - pad.top - pad.bottom) / Math.max(1, b.y1 - b.y0);
        let horizG2Fit = minK;
        if (width < 480) {
          const g2Units = treeLayout.units.filter((unit) => unit.depth === 1);
          if (g2Units.length > 0) {
            const g2X0 = Math.min(...g2Units.map((unit) => unit.x));
            const g2X1 = Math.max(...g2Units.map((unit) => unit.x + unit.w));
            const g2Span = Math.max(1, g2X1 - g2X0);
            horizG2Fit = (width - pad.left - pad.right) / g2Span;
          }
        }
        minK = between(width < 480 ? 0.42 : small ? 0.53 : 0.6, Math.min(vertFit, horizG2Fit), minK);
      } else if (vertical && small && viewMode === 'descendants') {
        // Likewise to show the root person together with all of their partners.
        minK = between(0.5, (width - pad.left - pad.right) / u.w, minK);
      }
    } else {
      // Extent of the wedges that exist: long single lines rarely reach straight up.
      b = { x0: -70, x1: 70, y0: -70, y1: 70 };
      for (const n of fanNodes) {
        const r = n.generation > 0 ? RING_RADII[n.generation]?.outer : undefined;
        if (!r) continue;
        const steps = Math.max(1, Math.ceil((n.endAngle - n.startAngle) / 0.1));
        for (let i = 0; i <= steps; i++) {
          const a = n.startAngle + ((n.endAngle - n.startAngle) * i) / steps;
          b.x0 = Math.min(b.x0, Math.sin(a) * r);
          b.x1 = Math.max(b.x1, Math.sin(a) * r);
          b.y0 = Math.min(b.y0, -Math.cos(a) * r);
          b.y1 = Math.max(b.y1, -Math.cos(a) * r);
        }
      }
      if (small) {
        // Fitting the longest line would leave the fan unreadable on a phone: fill the width with
        // the nearest generations and let the outer rings run off the sides.
        pad = { left: 12, right: 12, top: 72, bottom: 220 };
        minK = Math.min(maxK, (width - 24) / (2 * RING_RADII[4].outer));
        // The fan opens upwards, so its visual middle lies above the root.
        rootCentre.y = -150;
      }
    }
    const availW = Math.max(120, width - pad.left - pad.right);
    const availH = Math.max(120, height - pad.top - pad.bottom);
    const k = Math.min(maxK, Math.max(minK, Math.min(availW / (b.x1 - b.x0), availH / (b.y1 - b.y0))));

    /** Centre when it fits; otherwise pin to one end, or centre on the root. */
    const place = (
      lo: number,
      hi: number,
      padLo: number,
      avail: number,
      overflow: 'start' | 'end' | number
    ) => {
      if ((hi - lo) * k <= avail + 0.5) return padLo + avail / 2 - ((lo + hi) / 2) * k;
      const start = padLo - lo * k;
      const end = padLo + avail - hi * k;
      if (overflow === 'start') return start;
      if (overflow === 'end') return end;
      return Math.min(start, Math.max(end, padLo + avail / 2 - overflow * k));
    };
    const horizontal = orientation === 'horizontal';
    const x = place(b.x0, b.x1, pad.left, availW, treeLayout && horizontal ? 'start' : rootCentre.x);
    const y = place(
      b.y0,
      b.y1,
      pad.top,
      availH,
      viewMode === 'fan' || horizontal ? rootCentre.y : viewMode === 'pedigree' ? 'end' : 'start'
    );
    const svg = d3.select(svgRef.current);
    svg.interrupt();
    // Fit the HTML generation labels and the SVG in the same paint. Interactive
    // zoom events can still batch subsequent view updates via requestAnimationFrame.
    const fitted = d3.zoomIdentity.translate(x, y).scale(k);
    svg.call(zoomRef.current.transform, fitted);
    setView(fitted);
  }, [frame, needsReveal, measurement, focusTrigger, treeLayout, fanNodes, viewMode, rootId, sides,
    orientation, showHelper, zoomCommand]);

  // Opening a side branch keeps the camera still, unless the new cards would land off screen.
  useEffect(() => {
    if (!treeLayout || sides.frame !== frame || sides.added.length === 0) return;
    if (!svgRef.current || !zoomRef.current || !containerRef.current) return;
    const pinned = treeLayout.units.find((u) => u.key === sides.pin?.unitKey);
    if (!pinned) return;
    const added = treeLayout.units.filter(
      (u) => u.collateral && sides.added.includes(u.collateral.key)
    );
    const t = d3.zoomTransform(svgRef.current);
    const { width, height } = usableSize();
    /** Smallest shift that shows [lo, hi] without pushing the clicked card out of view. */
    const shift = (lo: number, hi: number, pinLo: number, pinHi: number, from: number, to: number) => {
      const want = lo < from === hi > to ? 0 : lo < from ? from - lo : to - hi;
      return pinLo < from || pinHi > to
        ? want
        : Math.max(from - pinLo, Math.min(to - pinHi, want));
    };
    const all = [pinned, ...added];
    const dx = shift(
      t.applyX(Math.min(...all.map((u) => u.x))),
      t.applyX(Math.max(...all.map((u) => u.x + u.w))),
      t.applyX(pinned.x),
      t.applyX(pinned.x + pinned.w),
      24,
      width - 24
    );
    const dy = shift(
      t.applyY(Math.min(...all.map((u) => u.y))),
      t.applyY(Math.max(...all.map((u) => u.y + u.h))),
      t.applyY(pinned.y),
      t.applyY(pinned.y + pinned.h),
      104,
      height - (width < 640 ? 132 : 80)
    );
    if (dx === 0 && dy === 0) return;
    d3.select(svgRef.current)
      .transition()
      .duration(320)
      .call(zoomRef.current.translateBy, dx / t.k, dy / t.k);
  }, [treeLayout, sides, frame]);

  /** Everything on or off, holding on to the card nearest the middle of the screen. */
  const toggleAllSides = () => {
    if (!treeLayout || !svgRef.current) return;
    const { width, height } = usableSize();
    const [cx, cy] = d3.zoomTransform(svgRef.current).invert([width / 2, height / 2]);
    const distance = (u: TreeUnit) => Math.hypot(u.x + u.w / 2 - cx, u.y + u.h / 2 - cy);
    const nearest = treeLayout.units
      .filter((u) => !u.collateral)
      .reduce((a, b) => (distance(b) < distance(a) ? b : a));
    setSides({ all: !allSidesShown, flipped: new Set(), frame, pin: pinTo(nearest), added: [] });
  };

  // Zoom buttons
  const pendingK = useRef<number | null>(null);
  useEffect(() => {
    if (!zoomCommand || zoomCommand === lastZoomCommand.current || !svgRef.current || !zoomRef.current) return;
    lastZoomCommand.current = zoomCommand;
    const from = pendingK.current ?? d3.zoomTransform(svgRef.current).k;
    const target = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, from * zoomCommand.factor));
    pendingK.current = target;
    const { width, height } = usableSize();
    d3.select(svgRef.current)
      .transition()
      .duration(220)
      .call(zoomRef.current.scaleTo, target, [width / 2, height / 2])
      .on('end interrupt', () => {
        if (pendingK.current === target) pendingK.current = null;
      });
  }, [zoomCommand]);

  // Labels are re-fitted per ~12% zoom step rather than on every wheel tick.
  const labelScale = Math.pow(1.12, Math.floor(Math.log(view.k) / Math.log(1.12) + 1e-6));

  const layerProps: LayerProps = {
    selectedPersonId: activeHighlightId,
    lineage,
    dimOthers,
    onSelectPerson,
    onPlayPersonFilm,
    onHover: handleHover,
    onHoverEnd: endHover,
  };

  return (
    <div
      ref={containerRef}
      className={`relative h-full w-full overflow-hidden select-none ${
        viewMode === 'fan' ? 'bg-[#F9F8F4]' : 'pedigree-dot-grid'
      }`}
    >
      <style>{`
        .fan-node { transition: opacity 220ms ease; }
        .portrait-card[data-selected="true"] .portrait-card-border { stroke: ${HIGHLIGHT}; stroke-width: 2.4; }
        .fan-label { animation: fan-label-in 260ms ease both; }
        @keyframes fan-label-in { from { opacity: 0; } }
        .tree-glide .tree-unit { transition: transform 320ms ease; }
        .tree-glide path { transition: d 320ms ease, opacity 220ms ease; }
        .tree-reveal { animation: fan-label-in 320ms ease 80ms both; }
        .tree-pill:hover .tree-pill-body { stroke: ${TEAL}; fill: #EEF4F4; }
        .tree-pill:focus { outline: none; }
        .tree-pill:focus-visible .tree-pill-body { stroke: ${TEAL}; stroke-width: 2; }
        @media (prefers-reduced-motion: reduce) {
          .fan-node, .tree-glide .tree-unit, .tree-glide path { transition: none; }
          .fan-label, .tree-reveal { animation: none; }
        }
      `}</style>
      <svg
        ref={svgRef}
        className="h-full w-full cursor-grab active:cursor-grabbing"
        onPointerDownCapture={() => { panned.current = false; }}
        onClick={(event) => {
          if (!panned.current && !event.defaultPrevented && !(event.target as Element).closest('[data-person], [data-pill]')) {
            onBackgroundClick?.();
          }
        }}
      >
        <defs>
          <clipPath id="clip-avatar" clipPathUnits="objectBoundingBox">
            <circle cx={0.5} cy={0.5} r={0.5} />
          </clipPath>
        </defs>
        <g ref={gRef}>
          {viewMode === 'fan' ? (
            <FanLayer {...layerProps} nodes={fanNodes} labelScale={labelScale} />
          ) : (
            treeLayout && (
              <TreeLayer
                {...layerProps}
                layout={treeLayout}
                mode={viewMode}
                glide={glide}
                onTogglePill={handleTogglePill}
                onViewBranch={handleViewBranch}
              />
            )
          )}
        </g>
      </svg>

      {viewMode !== 'fan' && treeLayout && (
        <GenerationRail layout={treeLayout} mode={viewMode} orientation={orientation} view={view} />
      )}
      {viewMode === 'pedigree' && collateralKeys.size > 0 && (
        <button
          onClick={toggleAllSides}
          aria-pressed={allSidesShown}
          title={t(
            'Broers, zussen en kinderen naast de directe lijn',
            'Siblings and children beside the direct line'
          )}
          className={`pill-shadow absolute top-[64px] left-3 inline-flex min-h-10 items-center sm:min-h-0 gap-1.5 rounded-full px-2.5 py-1.5 text-[11px] font-medium backdrop-blur-md transition sm:justify-center sm:min-w-[172px] md:top-[18px] md:left-[18.5rem] sm:px-3.5 sm:py-2 sm:text-[12px] ${
            allSidesShown ? 'bg-[#E4EEEF] text-[#2C626A]' : 'bg-white/95 text-[#2A2722] hover:bg-white'
          }`}
        >
          <GitBranch className="h-3.5 w-3.5" />
          {allSidesShown ? t('Verberg zijtakken', 'Hide branches') : t('Toon zijtakken', 'Show branches')}
          <span className="text-[11px] opacity-60">{collateralKeys.size}</span>
        </button>
      )}
      {viewMode === 'fan' && (
        <FanLegend rootId={rootId} peopleById={peopleById} drawerOpen={drawerOpen} />
      )}
      {showHelper && rootPerson && (
        <ProgenitorHelper
          rootPerson={rootPerson}
          descendantCount={descendantCount}
          peopleById={peopleById}
          drawerOpen={drawerOpen}
          onViewFrom={onViewFrom}
          onDismiss={() => setHelperDismissedFor(rootId)}
        />
      )}

      {hovered && (
        <AnchoredPopover
          key={hovered.person.id}
          anchor={hovered.anchor}
          pointer={hovered.pointer}
          sides={['right', 'left', 'top', 'bottom']}
          rightInset={drawerOpen && window.innerWidth >= 900 ? DRAWER_INSET : 0}
          width={304}
        >
          <PersonHoverCard
            person={hovered.person}
            label={hovered.label}
            sourcesById={sourcesById}
            artifactsById={artifactsById}
          />
        </AnchoredPopover>
      )}
    </div>
  );
};

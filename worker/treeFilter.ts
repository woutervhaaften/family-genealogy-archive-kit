/**
 * Server-side multi-tree scope filtering & authorization for the Family Genealogy Archive Kit.
 *
 * Enforces strict branch isolation on Cloudflare Workers so a signed-in family member
 * ONLY receives people, stories, events, artifacts, places, chapters, sources, and static
 * files belonging to the tree scopes assigned to their account in Cloudflare D1.
 *
 * Customize `TreeScope`, `ALL_TREE_SCOPES`, `TREE_SCOPE_META`, and `branchToTreeScope`
 * to match your own family branches (keep in sync with `src/types/genealogy.ts` and
 * `scripts/emit_worker_data.py`).
 */

export type TreeScope = 'van-der-meer' | 'de-vries' | 'bakker' | 'jansen';

export const ALL_TREE_SCOPES: TreeScope[] = [
  'van-der-meer',
  'de-vries',
  'bakker',
  'jansen',
];

export const TREE_SCOPE_META: Record<
  TreeScope,
  { id: TreeScope; label: string; shortLabel: string; description: string; defaultRootId: string }
> = {
  'van-der-meer': {
    id: 'van-der-meer',
    label: 'Van der Meer',
    shortLabel: 'Van der Meer',
    description: 'Paternal line across Haarlem and Delft (demo branch)',
    defaultRootId: 'thomas-van-der-meer',
  },
  'de-vries': {
    id: 'de-vries',
    label: 'De Vries',
    shortLabel: 'De Vries',
    description: 'Maternal line across Zwolle and Overijssel (demo branch)',
    defaultRootId: 'sophie-de-vries',
  },
  bakker: {
    id: 'bakker',
    label: 'Bakker',
    shortLabel: 'Bakker',
    description: 'Zwolle & IJssel valley line (demo branch)',
    defaultRootId: 'clara-bakker',
  },
  jansen: {
    id: 'jansen',
    label: 'Jansen',
    shortLabel: 'Jansen',
    description: 'Delft & South Holland line (demo branch)',
    defaultRootId: 'anna-jansen',
  },
};

export function normalizeTreeScopes(input: unknown): TreeScope[] {
  if (!Array.isArray(input)) return [];
  const valid = new Set<string>(ALL_TREE_SCOPES);
  const out: TreeScope[] = [];
  for (const item of input) {
    if (item === 'all') return [...ALL_TREE_SCOPES];
    if (typeof item === 'string' && valid.has(item) && !out.includes(item as TreeScope)) {
      out.push(item as TreeScope);
    }
  }
  return out;
}

export function branchToTreeScope(branch: string | undefined): TreeScope | 'core' | null {
  switch (branch) {
    case 'van-der-meer':
      return 'van-der-meer';
    case 'de-vries':
      return 'de-vries';
    case 'bakker':
      return 'bakker';
    case 'jansen':
      return 'jansen';
    case 'core':
      return 'core';
    default:
      // Fail-closed: unrecognized or missing branch is NEVER exposed to partial tree scopes
      return null;
  }
}

const EXPLICIT_CORE_IDS = new Set(['demo-root', 'demo-sibling', 'demo-half-sibling']);

function isGalleryPhotoAllowed(item: any, allowed: Set<TreeScope>): boolean {
  if (allowed.size === ALL_TREE_SCOPES.length) return true;
  const hay = `${item?.url || ''} ${item?.source || ''}`.toLowerCase();
  for (const scope of ALL_TREE_SCOPES) {
    if (hay.includes(scope)) return allowed.has(scope);
  }
  return true;
}

function isPersonAllowed(person: any, allowed: Set<TreeScope>): boolean {
  const pid: string = person.id;
  if (EXPLICIT_CORE_IDS.has(pid)) {
    return allowed.size > 0;
  }
  const scope = branchToTreeScope(person.branch);
  if (scope === null) {
    return allowed.size === ALL_TREE_SCOPES.length;
  }
  if (scope === 'core') {
    return EXPLICIT_CORE_IDS.has(pid) && allowed.size > 0;
  }
  return allowed.has(scope);
}

function pickDefaultRoot(
  allowedPeopleIds: Set<string>,
  allowed: Set<TreeScope>,
  preferredRootId?: string | null,
): string {
  if (preferredRootId && allowedPeopleIds.has(preferredRootId)) {
    return preferredRootId;
  }
  if (allowed.size >= 2 && allowedPeopleIds.has('demo-root')) {
    return 'demo-root';
  }
  for (const scope of ALL_TREE_SCOPES) {
    if (allowed.has(scope)) {
      const candidate = TREE_SCOPE_META[scope].defaultRootId;
      if (allowedPeopleIds.has(candidate)) return candidate;
    }
  }
  return Array.from(allowedPeopleIds)[0] || 'demo-root';
}

export function filterArchiveForTrees(
  archive: any,
  allowedTrees: TreeScope[],
  preferredRootId?: string | null,
): any {
  const allowed = new Set<TreeScope>(allowedTrees);
  if (allowed.size === ALL_TREE_SCOPES.length && !preferredRootId) {
    return archive;
  }

  // 1. Filter people strictly
  const rawAllowedPeople = (archive.people || []).filter((p: any) => isPersonAllowed(p, allowed));
  const allowedPeopleIds = new Set<string>(rawAllowedPeople.map((p: any) => p.id));

  // 2. Filter artifacts (at least one linked person allowed, or explicit allowed branch)
  const filteredArtifacts = (archive.artifacts || []).filter((a: any) => {
    const linked: string[] = a.linkedPersonIds || [];
    if (linked.length > 0) {
      return linked.some((pid) => allowedPeopleIds.has(pid));
    }
    const sc = branchToTreeScope(a.branch);
    if (sc && sc !== 'core') return allowed.has(sc);
    return allowed.size === ALL_TREE_SCOPES.length;
  });
  const allowedArtifactIds = new Set<string>(filteredArtifacts.map((a: any) => a.id));

  // 3. Filter stories (fail-closed on null/unclassified branch)
  const filteredStories = (archive.stories || []).filter((st: any) => {
    const sc = branchToTreeScope(st.branch);
    if (sc === null) return allowed.size === ALL_TREE_SCOPES.length;
    if (sc === 'core') {
      const linked: string[] = st.linkedPersonIds || [];
      return linked.length > 0 && linked.every((pid) => allowedPeopleIds.has(pid));
    }
    if (!allowed.has(sc)) return false;
    const linked: string[] = st.linkedPersonIds || [];
    if (linked.length > 0 && !linked.some((pid) => allowedPeopleIds.has(pid))) return false;
    return true;
  });

  // 4. Filter events (fail-closed: every participant on an event must be authorized so
  // mixed-branch event prose never leaks an excluded branch's name)
  const isEventAllowed = (ev: any): boolean => {
    const pids: string[] = ev?.personIds || [];
    if (pids.length === 0) return allowed.size === ALL_TREE_SCOPES.length;
    return pids.every((pid) => allowedPeopleIds.has(pid));
  };
  const filteredEvents = (archive.events || []).filter((ev: any) => isEventAllowed(ev));
  const allowedEventIds = new Set<string>(filteredEvents.map((e: any) => e.id));

  // 5. Collect only sources referenced by allowed people/events
  const referencedSourceIds = new Set<string>();
  for (const p of rawAllowedPeople) {
    for (const sid of p.sourceIds || []) referencedSourceIds.add(sid);
  }
  for (const ev of filteredEvents) {
    for (const sid of ev.sourceIds || []) referencedSourceIds.add(sid);
  }
  const filteredSources = (archive.sources || []).filter((s: any) => referencedSourceIds.has(s.id));
  const allowedSourceIds = new Set<string>(filteredSources.map((s: any) => s.id));

  // 6. Sanitize person links so NO dangling IDs to excluded branches remain
  const sanitizedPeople = rawAllowedPeople.map((p: any) => {
    const fatherId = p.fatherId && allowedPeopleIds.has(p.fatherId) ? p.fatherId : undefined;
    const motherId = p.motherId && allowedPeopleIds.has(p.motherId) ? p.motherId : undefined;
    const spouseIds = (p.spouseIds || []).filter((id: string) => allowedPeopleIds.has(id));
    const formerSpouseIds = p.formerSpouseIds
      ? (p.formerSpouseIds as string[]).filter((id: string) => allowedPeopleIds.has(id))
      : undefined;
    const childrenIds = (p.childrenIds || []).filter((id: string) => allowedPeopleIds.has(id));
    const artifactIds = (p.artifactIds || []).filter((id: string) => allowedArtifactIds.has(id));
    const sourceIds = (p.sourceIds || []).filter((id: string) => allowedSourceIds.has(id));
    const events = (p.events || []).filter((ev: any) => {
      if (ev?.id && allowedEventIds.has(ev.id)) return true;
      const pids: string[] = ev?.personIds || [];
      if (pids.length === 0) return allowed.size === ALL_TREE_SCOPES.length;
      return pids.every((pid) => allowedPeopleIds.has(pid));
    });
    const gallery = Array.isArray(p.gallery)
      ? p.gallery.filter((item: any) => isGalleryPhotoAllowed(item, allowed))
      : undefined;
    return {
      ...p,
      ...(fatherId ? { fatherId } : { fatherId: undefined }),
      ...(motherId ? { motherId } : { motherId: undefined }),
      spouseIds,
      ...(formerSpouseIds ? { formerSpouseIds } : {}),
      ...(gallery ? { gallery } : {}),
      childrenIds,
      artifactIds,
      sourceIds,
      events,
    };
  });

  // 7. Filter places (prevents shared-place branch leaks)
  const filteredPlaces = (archive.places || [])
    .map((pl: any) => ({
      ...pl,
      personIds: (pl.personIds || []).filter((id: string) => allowedPeopleIds.has(id)),
      eventIds: (pl.eventIds || []).filter((id: string) => allowedEventIds.has(id)),
      artifactIds: (pl.artifactIds || []).filter((id: string) => allowedArtifactIds.has(id)),
    }))
    .filter((pl: any) => pl.personIds.length > 0 || pl.eventIds.length > 0 || pl.artifactIds.length > 0);

  // 8. Filter chapters & research gaps (fail-closed on unknown/unclassified)
  const filteredChapters = (archive.chapters || []).filter((ch: any) => {
    const sc = branchToTreeScope(ch.branch);
    if (sc === null || sc === 'core') return allowed.size === ALL_TREE_SCOPES.length;
    return allowed.has(sc);
  });
  const filteredGaps = (archive.researchGaps || []).filter((g: any) => {
    const text = `${g.branch || ''} ${g.questionToUnlock || ''}`.toLowerCase();
    for (const scope of ALL_TREE_SCOPES) {
      const label = TREE_SCOPE_META[scope].shortLabel.toLowerCase();
      if (text.includes(scope) || text.includes(label)) {
        return allowed.has(scope);
      }
    }
    return allowed.size === ALL_TREE_SCOPES.length;
  });

  // 8b. Filter curated multi-voice documentary scripts & audio clip manifest strictly by allowedTrees
  const rawCurated = (archive.curatedFilms || {}) as Record<string, any>;
  const filteredCuratedFilms: Record<string, any> = {};
  const allowedFilmIds = new Set<string>();
  for (const [fid, film] of Object.entries(rawCurated)) {
    const sc = branchToTreeScope(film?.branch);
    const branchOk = sc === null || sc === 'core' ? allowed.size === ALL_TREE_SCOPES.length : allowed.has(sc);
    const personOk = !film?.personId || allowedPeopleIds.has(film.personId);
    if (branchOk && personOk) {
      filteredCuratedFilms[fid] = film;
      allowedFilmIds.add(fid);
    }
  }
  const rawAudioManifest = (archive.filmAudioManifest || {}) as Record<string, any>;
  const filteredAudioManifest: Record<string, any> = {};
  for (const [clipKey, clipRec] of Object.entries(rawAudioManifest)) {
    const fid = clipKey.split('/')[0];
    if (allowedFilmIds.has(fid)) {
      filteredAudioManifest[clipKey] = clipRec;
    }
  }

  // 8c. Filter PDF dossiers strictly by branch & linked people
  const filteredPdfDossiers = (archive.pdfDossiers || [])
    .filter((doc: any) => {
      const sc = branchToTreeScope(doc.branch);
      if (sc === null) return allowed.size === ALL_TREE_SCOPES.length;
      if (sc !== 'core' && !allowed.has(sc)) return false;
      const linked: string[] = doc.linkedPersonIds || [];
      if (linked.length > 0 && !linked.some((pid) => allowedPeopleIds.has(pid))) return false;
      return true;
    })
    .map((doc: any) => ({
      ...doc,
      linkedPersonIds: (doc.linkedPersonIds || []).filter((id: string) => allowedPeopleIds.has(id)),
    }));

  // 9. Compute scoped root presets & accurate stats
  const defaultRootId = pickDefaultRoot(allowedPeopleIds, allowed, preferredRootId);
  const filteredPresets = (archive.meta?.rootPresets || []).filter((pr: any) =>
    allowedPeopleIds.has(pr.personId),
  );
  const years = sanitizedPeople
    .flatMap((p: any) => [p.birthYear, p.deathYear])
    .filter((y: unknown): y is number => typeof y === 'number' && y > 1000 && y < 2100);
  const earliestYear = years.length ? Math.min(...years) : archive.meta?.stats?.earliestYear || 1928;
  const latestYear = years.length ? Math.max(...years) : 2026;
  const confirmedCount = sanitizedPeople.filter((p: any) => p.confidence === 'confirmed').length;

  const scopeLabels = ALL_TREE_SCOPES.filter((s) => allowed.has(s)).map((s) => TREE_SCOPE_META[s].shortLabel);
  const dynamicTitle =
    allowed.size === ALL_TREE_SCOPES.length
      ? archive.meta?.title || 'Stamboom Van der Meer & De Vries'
      : `Stamboom ${scopeLabels.join(' · ')}`;

  return {
    ...archive,
    meta: {
      ...archive.meta,
      title: dynamicTitle,
      defaultRootId,
      rootPresets: filteredPresets,
      allowedTrees: Array.from(allowed),
      stats: {
        ...archive.meta?.stats,
        totalPeople: sanitizedPeople.length,
        confirmedPeople: confirmedCount,
        earliestYear,
        latestYear,
        totalArtifacts: filteredArtifacts.length,
        totalSources: filteredSources.length,
        totalStories: filteredStories.length,
      },
    },
    people: sanitizedPeople,
    artifacts: filteredArtifacts.map((a: any) => ({
      ...a,
      linkedPersonIds: (a.linkedPersonIds || []).filter((id: string) => allowedPeopleIds.has(id)),
      compareIds: (a.compareIds || []).filter((id: string) => allowedArtifactIds.has(id)),
    })),
    stories: filteredStories.map((st: any) => ({
      ...st,
      linkedPersonIds: (st.linkedPersonIds || []).filter((id: string) => allowedPeopleIds.has(id)),
      artifactId: st.artifactId && allowedArtifactIds.has(st.artifactId) ? st.artifactId : undefined,
    })),
    events: filteredEvents.map((ev: any) => ({
      ...ev,
      personIds: (ev.personIds || []).filter((id: string) => allowedPeopleIds.has(id)),
      artifactId: ev.artifactId && allowedArtifactIds.has(ev.artifactId) ? ev.artifactId : undefined,
      sourceIds: (ev.sourceIds || []).filter((id: string) => allowedSourceIds.has(id)),
    })),
    places: filteredPlaces,
    sources: filteredSources,
    chapters: filteredChapters,
    researchGaps: filteredGaps,
    pdfDossiers: filteredPdfDossiers,
    curatedFilms: filteredCuratedFilms,
    filmAudioManifest: filteredAudioManifest,
  };
}

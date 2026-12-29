/** Request-local scope resolution for the Worker and its static archive fallback. */
import demo from '../config/archive-config.example.json';
import type { ArchiveSiteConfig } from './archiveDb';

export type TreeScope = string;
type TreeConfig = Pick<ArchiveSiteConfig, 'branches' | 'treeScopes' | 'site'>;
export const ALL_TREE_SCOPES: TreeScope[] = ['van-der-meer', 'de-vries', 'bakker', 'jansen'];

export function scopeIds(config?: TreeConfig): TreeScope[] {
  return config ? config.treeScopes.map((scope) => scope.id) : ALL_TREE_SCOPES;
}

export function treeScopeMeta(config?: TreeConfig) {
  return (config?.treeScopes ?? demo.tree_scopes).map((scope) => ({
    id: scope.id,
    label: scope.labelNl,
    shortLabel: scope.shortLabelNl || scope.labelNl,
    description: scope.descriptionNl,
    defaultRootId: scope.defaultRootId,
  }));
}

export const TREE_SCOPE_META = Object.fromEntries(treeScopeMeta().map((meta) => [meta.id, meta]));

export function normalizeTreeScopes(input: unknown, config?: TreeConfig): TreeScope[] {
  if (!Array.isArray(input)) return [];
  const valid = new Set(scopeIds(config));
  if (input.includes('all')) return [...valid];
  return [...new Set(input.filter((id): id is string => typeof id === 'string' && valid.has(id)))];
}

export function branchToTreeScope(branch: string | undefined, config?: TreeConfig): TreeScope | null {
  if (!branch) return null;
  const scopes = config?.treeScopes ?? demo.tree_scopes;
  const direct = (config?.branches ?? demo.branches).find((b) => b.id === branch)?.treeScope;
  const listed = scopes.find((s) => s.branches?.includes(branch))?.id;
  if (direct && listed && direct !== listed) return null;
  const id = direct || listed;
  if (id === 'core' || (!id && branch === 'core')) return 'core';
  return id && scopes.some((s) => s.id === id) ? id : null;
}

/** Set `privacyReviewStatus` to this value to keep a portrait, gallery photo or artifact with the admins. */
export const PENDING_AVG_REVIEW_STATUS = 'pending_owner_avg_review';
export const ADMIN_ONLY_ASSET_SCOPE = 'admin-only';

function isPending(record: any): boolean {
  return record?.privacyReviewStatus === PENDING_AVG_REVIEW_STATUS;
}

/** The mark may sit on the person or on the portrait's provenance. Either one is enough. */
function hasPendingPortrait(person: any): boolean {
  return isPending(person) || isPending(person?.portraitProvenance);
}

/** While a person is pending, gallery photos need their own explicit approval. */
function isPendingGalleryItem(item: any, person: any): boolean {
  return isPending(item) || (hasPendingPortrait(person) && item?.privacyReviewStatus !== 'approved');
}

/** Local files that only admins may open until the owner has reviewed them. */
export function pendingMediaPaths(archive: { people?: any[]; artifacts?: any[] }): Set<string> {
  const urls: unknown[] = [];
  for (const person of archive.people || []) {
    if (hasPendingPortrait(person)) urls.push(person.portrait);
    for (const item of Array.isArray(person?.gallery) ? person.gallery : []) {
      if (isPendingGalleryItem(item, person)) urls.push(item?.url);
    }
  }
  for (const artifact of archive.artifacts || []) {
    if (isPending(artifact)) urls.push(artifact.imageUrl, artifact.archivedCopyUrl);
  }
  const paths = new Set<string>();
  for (const url of urls) {
    if (typeof url !== 'string' || !url.startsWith('/')) continue;
    const path = url.split(/[?#]/, 1)[0]!;
    paths.add(path);
    try {
      // The media route looks up the decoded path first.
      paths.add(decodeURIComponent(path));
    } catch {
      // Not percent-encoded; the literal path is already listed.
    }
  }
  return paths;
}

export function filterArchiveForTrees(
  archive: any,
  allowedTrees: TreeScope[],
  preferredRootId?: string | null,
  config?: TreeConfig,
  isAdmin = false,
): any {
  const allowed = new Set(normalizeTreeScopes(allowedTrees, config));
  const full = allowed.size > 0 && scopeIds(config).every((id) => allowed.has(id));
  const scopeFor = (branch: string) => branchToTreeScope(branch, config);
  const branchAllowed = (branch: string) => {
    const scope = scopeFor(branch);
    return scope === 'core' ? allowed.size > 0 : scope ? allowed.has(scope) : full;
  };

  const rawAllowedPeople = (archive.people || []).filter((p: any) => branchAllowed(p.branch));
  const allowedPeopleIds = new Set<string>(rawAllowedPeople.map((p: any) => p.id));

  // 2. Filter artifacts (at least one linked person allowed, OR category/source matches allowed tree)
  const filteredArtifacts = (archive.artifacts || []).filter((a: any) => {
    if (!isAdmin && isPending(a)) return false;
    if (a.branch && !branchAllowed(a.branch)) return false;
    const linked: string[] = a.linkedPersonIds || [];
    if (linked.length > 0) {
      return linked.some((pid) => allowedPeopleIds.has(pid));
    }
    return full;
  });
  const allowedArtifactIds = new Set<string>(filteredArtifacts.map((a: any) => a.id));

  // 3. Filter stories (fail-closed on null/unclassified branch)
  const filteredStories = (archive.stories || []).filter((st: any) => {
    const sc = scopeFor(st.branch);
    if (sc === null || full) return full;
    if (sc === 'core') {
      const linked: string[] = st.linkedPersonIds || [];
      return linked.length > 0 && linked.every((pid) => allowedPeopleIds.has(pid));
    }
    if (!allowed.has(sc)) return false;
    const linked: string[] = st.linkedPersonIds || [];
    if (linked.length > 0 && !linked.some((pid) => allowedPeopleIds.has(pid))) return false;
    return true;
  });

  // Event prose may identify every participant, even on a single person’s timeline.
  const excludedEventIds = new Set<string>();
  const filteredEvents = (archive.events || []).filter((ev: any) => {
    const pids: string[] = ev.personIds || [];
    const visible = pids.length === 0 ? full : pids.every((pid) => allowedPeopleIds.has(pid));
    if (!visible && ev.id) excludedEventIds.add(ev.id);
    return visible;
  });
  const allowedEventIds = new Set<string>(filteredEvents.map((e: any) => e.id));

  // 5. Collect only sources referenced by allowed people/events
  const referencedSourceIds = new Set<string>();
  for (const p of rawAllowedPeople) {
    for (const sid of p.sourceIds || []) referencedSourceIds.add(sid);
  }
  for (const ev of filteredEvents) {
    for (const sid of ev.sourceIds || []) referencedSourceIds.add(sid);
  }
  const filteredSources = (archive.sources || []).filter((s: any) => full || referencedSourceIds.has(s.id));
  const allowedSourceIds = new Set<string>(filteredSources.map((s: any) => s.id));

  const sanitizeEvent = (ev: any) => ({
    ...ev,
    personIds: (ev.personIds || []).filter((id: string) => allowedPeopleIds.has(id)),
    artifactId: ev.artifactId && allowedArtifactIds.has(ev.artifactId) ? ev.artifactId : undefined,
    sourceIds: (ev.sourceIds || []).filter((id: string) => allowedSourceIds.has(id)),
  });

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
    const events = (p.events || [])
      .filter((ev: any) => {
        const pids: string[] = ev.personIds || [];
        // A shortened nested copy cannot override a mixed top-level participant list.
        if (excludedEventIds.has(ev.id)) return false;
        if (pids.length === 0) return full || allowedEventIds.has(ev.id);
        return pids.every((pid) => allowedPeopleIds.has(pid));
      })
      .map(sanitizeEvent);
    const gallery = Array.isArray(p.gallery)
      ? p.gallery.filter((item: any) =>
          (!item.branch || branchAllowed(item.branch)) && (isAdmin || !isPendingGalleryItem(item, p)))
      : undefined;
    // A certainty note can name relatives outside a partial viewer's scope.
    const visibleCertainty = (record: any) => ({
      fatherLinkConfidence: fatherId ? record.fatherLinkConfidence : undefined,
      motherLinkConfidence: motherId ? record.motherLinkConfidence : undefined,
      certaintyNotesNl: full ? record.certaintyNotesNl : undefined,
      certaintyNotesEn: full ? record.certaintyNotesEn : undefined,
    });
    return {
      ...p,
      fatherId,
      motherId,
      ...visibleCertainty(p),
      verificationDetails: p.verificationDetails && {
        ...p.verificationDetails,
        ...visibleCertainty(p.verificationDetails),
      },
      ...(Array.isArray(p.parentIds)
        ? { parentIds: p.parentIds.filter((id: string) => allowedPeopleIds.has(id)) }
        : {}),
      spouseIds,
      ...(formerSpouseIds ? { formerSpouseIds } : {}),
      ...(gallery ? { gallery } : {}),
      childrenIds,
      artifactIds,
      sourceIds,
      events,
      ...(!isAdmin && hasPendingPortrait(p) ? { portrait: undefined, portraitProvenance: undefined } : {}),
    };
  });

  // 7. Filter places
  const filteredPlaces = (archive.places || [])
    .map((pl: any) => ({
      ...pl,
      personIds: (pl.personIds || []).filter((id: string) => allowedPeopleIds.has(id)),
      eventIds: (pl.eventIds || []).filter((id: string) => allowedEventIds.has(id)),
      artifactIds: (pl.artifactIds || []).filter((id: string) => allowedArtifactIds.has(id)),
    }))
    .filter((pl: any) => full || pl.personIds.length > 0 || pl.eventIds.length > 0 || pl.artifactIds.length > 0);

  // 8. Filter chapters & research gaps (fail-closed on unknown/unclassified)
  const filteredChapters = (archive.chapters || []).filter((ch: any) => {
    const sc = scopeFor(ch.branch);
    if (sc === null || sc === 'core') return full;
    return allowed.has(sc);
  });
  const referencedFootnoteIds = new Set<string>();
  if (!full) {
    for (const chapter of filteredChapters) {
      for (const paragraph of chapter.paragraphs || []) {
        for (const id of paragraph.footnotes || []) referencedFootnoteIds.add(String(id));
      }
    }
  }
  const filteredGaps = (archive.researchGaps || []).filter((g: any) => {
    const scope = scopeFor(g.branch);
    return scope && scope !== 'core' ? allowed.has(scope) : full;
  });

  // 8b. Filter curated multi-voice documentary scripts & audio clip manifest strictly by allowedTrees
  const rawCurated = (archive.curatedFilms || {}) as Record<string, any>;
  const filteredCuratedFilms: Record<string, any> = {};
  const allowedFilmIds = new Set<string>();
  for (const [fid, film] of Object.entries(rawCurated)) {
    const sc = scopeFor(film?.branch);
    const branchOk = sc === null || sc === 'core' ? full : allowed.has(sc);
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
      const sc = scopeFor(doc.branch);
      if (sc === null) return full;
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
  const visibleScopes = treeScopeMeta(config).filter((s) => allowed.has(s.id));
  const siteRoot = config?.site.defaultRootId || archive.meta?.defaultRootId || 'demo-root';
  const defaultRootId = [
    preferredRootId,
    full || allowed.size > 1 ? siteRoot : null,
    ...visibleScopes.map((s) => s.defaultRootId),
  ].find((id) => id && allowedPeopleIds.has(id)) || allowedPeopleIds.values().next().value || '';
  const filteredPresets = (archive.meta?.rootPresets || []).filter((pr: any) =>
    allowedPeopleIds.has(pr.personId) &&
      (!Array.isArray(pr.requiredScopes) || pr.requiredScopes.every((scope: string) => allowed.has(scope))),
  );
  const years = sanitizedPeople
    .flatMap((p: any) => [p.birthYear, p.deathYear])
    .filter((y: unknown): y is number => typeof y === 'number' && y > 1000 && y < 2100);
  const earliestYear = years.length ? Math.min(...years) : 0;
  const latestYear = years.length ? Math.max(...years) : 0;
  const confirmedCount = sanitizedPeople.filter((p: any) => p.confidence === 'confirmed').length;

  // Dynamic title matching ONLY the trees this viewer may see
  const dynamicTitle = full
    ? archive.meta?.title || config?.site.titleNl || 'Het Familiearchief'
    : `Stamboom ${visibleScopes.map((s) => s.shortLabel).join(' · ')}`.trim();

  return {
    ...archive,
    ...(!full ? {
      books: [],
      audioInterviews: [],
      footnotes: (archive.footnotes || []).filter((n: any) => referencedFootnoteIds.has(String(n?.id))),
      validationSummary: undefined,
    } : {}),
    meta: {
      ...archive.meta,
      ...(!full ? { validationSummary: undefined } : {}),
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
    events: filteredEvents.map(sanitizeEvent),
    places: filteredPlaces,
    sources: filteredSources,
    chapters: filteredChapters,
    researchGaps: filteredGaps,
    pdfDossiers: filteredPdfDossiers,
    curatedFilms: filteredCuratedFilms,
    filmAudioManifest: filteredAudioManifest,
  };
}

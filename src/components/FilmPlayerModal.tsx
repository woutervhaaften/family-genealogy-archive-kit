import { useArchiveConfig } from '../utils/archiveConfig';
import React, { useEffect, useMemo, useState } from 'react';
import { Loader2 } from 'lucide-react';
import type { FilmPayloadBundle, HydratedArchiveDataset } from '../utils/archiveHydrate';
import type {
  Artifact,
  Lang,
  LineageBranch,
  Person,
  SourceRecord,
} from '../types/genealogy';
import { composeBranchFilm, composePersonFilm } from '../utils/filmComposer';
import { StoryFilmPlayer } from './StoryFilmPlayer';

export type ActiveFilmTarget =
  | { kind: 'person'; personId: string }
  | { kind: 'branch'; branch: LineageBranch };

export interface FilmPlayerModalProps {
  activeFilm: ActiveFilmTarget;
  archive: HydratedArchiveDataset;
  onFilmsLoaded: (bundle: FilmPayloadBundle) => void;
  peopleById: Map<string, Person>;
  sourcesById: Map<string, SourceRecord>;
  artifactsById: Map<string, Artifact>;
  rootId: string;
  lang: Lang;
  onClose: () => void;
  onOpenPerson: (personId: string) => void;
  onPlayPersonFilm: (personId: string) => void;
}

/**
 * Lazy-loaded documentary film modal combining film composition and playback
 * so neither `filmComposer` nor `StoryFilmPlayer` (nor the world-atlas bundle)
 * is pulled into the initial tree shell.
 */
export const FilmPlayerModal: React.FC<FilmPlayerModalProps> = ({
  activeFilm,
  archive,
  onFilmsLoaded,
  peopleById,
  sourcesById,
  artifactsById,
  rootId,
  lang,
  onClose,
  onOpenPerson,
  onPlayPersonFilm,
}) => {
  const { branches } = useArchiveConfig();
  const needsFilms = Boolean(archive.deferred?.films) && !Object.keys(archive.curatedFilms ?? {}).length;
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!needsFilms || failed) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function loadFilms() {
      try {
        const response = await fetch('/api/archive/films', { credentials: 'same-origin', signal });
        if (!response.ok) throw new Error('Film request failed');
        const bundle: FilmPayloadBundle = await response.json();
        if (!bundle.curatedFilms || !bundle.filmAudioManifest) throw new Error('Incomplete film data');
        if (!signal.aborted) onFilmsLoaded(bundle);
      } catch {
        if (!signal.aborted) setFailed(true);
      }
    }
    void loadFilms();
    return () => controller.abort();
  }, [needsFilms, failed, onFilmsLoaded]);

  const script = useMemo(() => {
    if (needsFilms) return null;
    if (activeFilm.kind === 'person') {
      const person = peopleById.get(activeFilm.personId);
      if (!person) return null;
      return composePersonFilm(person, archive, peopleById, sourcesById, artifactsById, rootId, lang, branches);
    }
    return composeBranchFilm(activeFilm.branch, archive, lang, branches);
  }, [needsFilms, activeFilm, archive, peopleById, sourcesById, artifactsById, rootId, lang, branches]);

  if (needsFilms) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#181512]/80 backdrop-blur-sm">
        <div className="flex items-center gap-3 rounded-xl bg-[#FAF8F3] px-5 py-3 text-sm text-[#1C1A17] shadow-xl">
          {failed ? (
            <>
              <span role="alert">{lang === 'nl' ? 'Laden mislukt.' : 'Could not load film.'}</span>
              <button type="button" className="underline" onClick={() => setFailed(false)}>
                {lang === 'nl' ? 'Opnieuw proberen' : 'Retry'}
              </button>
            </>
          ) : (
            <>
              <Loader2 className="h-4 w-4 animate-spin text-[#1B433B]" />
              <span role="status">{lang === 'nl' ? 'Documentaire laden…' : 'Loading documentary…'}</span>
            </>
          )}
          <button type="button" className="underline" onClick={onClose}>
            {lang === 'nl' ? 'Sluiten' : 'Close'}
          </button>
        </div>
      </div>
    );
  }

  if (!script) return null;

  return (
    <StoryFilmPlayer
      script={script}
      onClose={onClose}
      onOpenPerson={onOpenPerson}
      onPlayPersonFilm={onPlayPersonFilm}
    />
  );
};

export default FilmPlayerModal;

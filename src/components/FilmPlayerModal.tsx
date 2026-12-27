import { useArchiveConfig } from '../utils/archiveConfig';
import React, { useMemo } from 'react';
import type {
  Artifact,
  FamilyArchiveDataset,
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
  archive: FamilyArchiveDataset;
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
  const script = useMemo(() => {
    if (activeFilm.kind === 'person') {
      const person = peopleById.get(activeFilm.personId);
      if (!person) return null;
      return composePersonFilm(person, archive, peopleById, sourcesById, artifactsById, rootId, lang, branches);
    }
    return composeBranchFilm(activeFilm.branch, archive, lang, branches);
  }, [activeFilm, archive, peopleById, sourcesById, artifactsById, rootId, lang, branches]);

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

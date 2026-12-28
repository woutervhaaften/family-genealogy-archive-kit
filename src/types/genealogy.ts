export type ConfidenceTier = 'confirmed' | 'probable' | 'unverified_bridge' | 'context_unlinked';

export type VerificationTier = 'primary_proven' | 'corroborated' | 'secondary_probable' | 'needs_review';

export type Lang = 'nl' | 'en';

export type LineageBranch =
  | 'van-der-meer'
  | 'de-vries'
  | 'bakker'
  | 'jansen'
  | 'core';

export interface VerificationFactor {
  labelNl: string;
  labelEn: string;
  weight: number;
  passed: boolean;
}

export interface CertaintyDetails {
  identityConfidence?: ConfidenceTier;
  fatherLinkConfidence?: ConfidenceTier;
  motherLinkConfidence?: ConfidenceTier;
  certaintyNotesNl?: string;
  certaintyNotesEn?: string;
}

export interface VerificationDetails extends CertaintyDetails {
  score: number;
  tier: VerificationTier;
  summaryNl: string;
  summaryEn: string;
  sourceCount: number;
  primarySourceCount: number;
  independentDomains: number;
  clickableSourceCount: number;
  factors: VerificationFactor[];
  warningsNl?: string[];
  warningsEn?: string[];
}

export interface PortraitProvenance {
  status: 'verified' | 'inferred';
  sourceNl: string;
  sourceEn: string;
  basisNl: string;
  basisEn: string;
  sourceUrl?: string;
  year?: number;
}

export interface Person extends CertaintyDetails {
  id: string;
  firstName: string;
  lastName: string;
  maidenName?: string;
  displayName: string;
  nickname?: string;
  gender?: 'M' | 'F' | 'U';
  birthDate?: string;
  birthYear?: number;
  birthPlace?: string;
  deathDate?: string;
  deathYear?: number;
  deathPlace?: string;
  isLiving?: boolean;
  occupation?: string;
  occupationNl?: string;
  occupationEn?: string;
  branch: LineageBranch;
  confidence: ConfidenceTier;
  verificationScore?: number;
  verificationTier?: VerificationTier;
  verificationDetails?: VerificationDetails;
  fatherId?: string;
  motherId?: string;
  spouseIds: string[];
  /** Divorced partners. May overlap with spouseIds; a match on either side marks the couple as divorced. */
  formerSpouseIds?: string[];
  childrenIds: string[];
  portrait?: string;
  portraitProvenance?: PortraitProvenance;
  gallery?: { url: string; caption: string; captionNl?: string; captionEn?: string; year?: string; source?: string }[];
  bio: string;
  bioNl?: string;
  bioEn?: string;
  notes?: string;
  sourceIds: string[];
  artifactIds: string[];
  events: LifeEvent[];
  tags?: string[];
  linkedToFamily?: boolean;
}

export interface LifeEvent {
  id: string;
  entityScope?: 'posthumous_legacy' | 'company_entity' | 'memorial' | 'estate';
  type:
    | 'Birth'
    | 'Baptism'
    | 'Marriage'
    | 'Residence'
    | 'Occupation'
    | 'Military'
    | 'Resistance'
    | 'Migration'
    | 'Education'
    | 'Honour'
    | 'Document'
    | 'Death'
    | 'Burial'
    | 'Other';
  date?: string;
  year?: number;
  title: string;
  titleNl?: string;
  titleEn?: string;
  place?: string;
  lat?: number;
  lng?: number;
  description: string;
  descriptionNl?: string;
  descriptionEn?: string;
  personIds: string[];
  artifactId?: string;
  sourceIds?: string[];
}

export interface ArtifactCallout {
  id: string;
  label: string;
  labelNl?: string;
  labelEn?: string;
  detail: string;
  detailNl?: string;
  detailEn?: string;
  box: {
    x: number; // % 0..100
    y: number;
    w: number;
    h: number;
  };
}

export interface Artifact {
  id: string;
  indexNumber: number;
  tier?: 'curated' | 'scan';
  branch?: LineageBranch;
  title: string;
  titleNl?: string;
  titleEn?: string;
  date: string;
  year: number;
  category:
    | 'Genealogy & Heraldry'
    | 'Civil & Baptismal Record'
    | 'WWII Resistance & Survival'
    | 'Wartime Correspondence'
    | 'Memoir & Biography'
    | 'Provenance & Art'
    | 'Family Milestone'
    | 'Portrait';
  imageUrl: string;
  aspectRatio?: number;
  archiveSource: string;
  sourceUrl?: string;
  archivedCopyUrl?: string;
  summary: string;
  summaryNl?: string;
  summaryEn?: string;
  familyRelevanceNl?: string;
  familyRelevanceEn?: string;
  relevanceNl?: string;
  relevanceEn?: string;
  parsedTextNl: string;
  parsedTextEn: string;
  parsedText?: string;
  ocrText?: string;
  hasParsedText?: boolean;
  parsedTextLoaded?: boolean;
  callouts: ArtifactCallout[];
  compareIds: string[];
  linkedPersonIds: string[];
  placeName?: string;
}

export interface PdfDossier {
  id: string;
  title: string;
  titleNl?: string;
  titleEn?: string;
  year: number;
  category: Artifact['category'];
  branch: LineageBranch;
  pdfUrl: string;
  fileSizeKb: number;
  archiveSource: string;
  sourceUrl?: string;
  linkedPersonIds: string[];
  previewImageUrl?: string;
}

export interface TimelineStory {
  id: string;
  year: number;
  yearLabel: string;
  date?: string;
  title: string;
  titleNl?: string;
  titleEn?: string;
  subtitle?: string;
  subtitleNl?: string;
  subtitleEn?: string;
  summary: string;
  summaryNl?: string;
  summaryEn?: string;
  body: string;
  bodyNl?: string;
  bodyEn?: string;
  wordCount?: number;
  readMinutes?: number;
  hasMultiParagraph?: boolean;
  hasBody?: boolean;
  bodyLoaded?: boolean;
  place?: string;
  lat?: number;
  lng?: number;
  branch: LineageBranch;
  linkedPersonIds: string[];
  artifactId?: string;
  thumbnailUrl?: string;
  sourceCitation: string;
}

export interface PlaceNode {
  id: string;
  name: string;
  nameNl?: string;
  nameEn?: string;
  region: string;
  regionNl?: string;
  regionEn?: string;
  country: string;
  countryNl?: string;
  countryEn?: string;
  lat: number;
  lng: number;
  yearMin: number;
  yearMax: number;
  personIds: string[];
  eventIds: string[];
  artifactIds: string[];
  summary?: string;
  summaryNl?: string;
  summaryEn?: string;
  historyNl?: string;
  historyEn?: string;
  primaryBranch?: LineageBranch;
  heroImageUrl?: string;
  heroCaptionNl?: string;
  heroCaptionEn?: string;
  heroCredit?: string;
  heroSourceUrl?: string;
  photoCaptionNl?: string;
  photoCaptionEn?: string;
}

export interface ChronicleRouteStop {
  name: string;
  year: string;
  lat: number;
  lng: number;
  note: string;
  noteNl?: string;
  noteEn?: string;
}

export interface ChronicleChapter {
  id: string;
  number: number;
  familyLabel: string;
  familyLabelNl?: string;
  familyLabelEn?: string;
  years: string;
  title: string;
  titleNl?: string;
  titleEn?: string;
  epigraph?: string;
  epigraphNl?: string;
  epigraphEn?: string;
  paragraphs: {
    text: string;
    footnotes?: number[];
  }[];
  paragraphsNl?: {
    text: string;
    footnotes?: number[];
  }[];
  paragraphsEn?: {
    text: string;
    footnotes?: number[];
  }[];
  pullQuote?: {
    text: string;
    textNl?: string;
    textEn?: string;
    attribution: string;
    lang?: string;
  };
  routeMap?: {
    title: string;
    titleNl?: string;
    titleEn?: string;
    caption: string;
    captionNl?: string;
    captionEn?: string;
    stops: ChronicleRouteStop[];
  };
  artifactId?: string;
}

export interface Footnote {
  id: number;
  text: string;
  textNl?: string;
  textEn?: string;
  url?: string;
  archiveCode?: string;
}

export interface SourceRecord {
  id: string;
  title: string;
  repository: string;
  reference?: string;
  url?: string;
  archivedCopyUrl?: string;
  scanImageUrl?: string;
  pdfUrl?: string;
  evidenceCluster?: string;
  evidenceRole?: string;
  type: 'primary_archive' | 'family_archive' | 'oral_testimony' | 'published_genealogy' | 'newspaper' | 'monograph';
  year?: number;
}

export interface ResearchGap {
  branch: string;
  branchNl?: string;
  branchEn?: string;
  status: string;
  statusNl?: string;
  statusEn?: string;
  whatIsConfirmed: string;
  whatIsConfirmedNl?: string;
  whatIsConfirmedEn?: string;
  questionToUnlock: string;
  questionToUnlockNl?: string;
  questionToUnlockEn?: string;
  potentialDepth: string;
  potentialDepthNl?: string;
  potentialDepthEn?: string;
}

export interface ValidationSummary {
  totalPeople: number;
  meanScore: number;
  tiers: {
    primary_proven: number;
    corroborated: number;
    secondary_probable: number;
    needs_review: number;
  };
  anomalyCounts: {
    P0: number;
    P1: number;
    P2: number;
  };
}

export interface FamilyArchiveDataset {
  meta: {
    title: string;
    titleNl?: string;
    titleEn?: string;
    subtitle: string;
    subtitleNl?: string;
    subtitleEn?: string;
    generatedAt: string;
    defaultRootId: string;
    rootPresets: {
      id: string;
      label: string;
      labelNl?: string;
      labelEn?: string;
      subtitle: string;
      subtitleNl?: string;
      subtitleEn?: string;
      personId: string;
      mode: 'ancestors' | 'descendants';
    }[];
    stats: {
      totalPeople: number;
      confirmedPeople: number;
      maxGenerations: number;
      earliestYear: number;
      latestYear: number;
      totalArtifacts: number;
      totalPdfDossiers?: number;
      totalPlaces: number;
      totalSources: number;
    };
    validationSummary?: ValidationSummary;
  };
  people: Person[];
  artifacts: Artifact[];
  pdfDossiers?: PdfDossier[];
  stories: TimelineStory[];
  events: LifeEvent[];
  places: PlaceNode[];
  chapters: ChronicleChapter[];
  footnotes: Footnote[];
  sources: SourceRecord[];
  researchGaps: ResearchGap[];
}

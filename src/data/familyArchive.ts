import rawArchive from './familyArchive.json';
import { FamilyArchiveDataset } from '../types/genealogy';

export const familyArchive = rawArchive as unknown as FamilyArchiveDataset;

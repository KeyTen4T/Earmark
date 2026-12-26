// Whether saved progress from another device should override the position this device has loaded.
// Deliberately free of react-native/expo imports so it runs under the plain Node test runner
// (test/adopt.test.ts).

import { placeIndex } from '../progress-carry';
import { rewindFor } from './rewind';

export type SavedProgress = {
  fileId: number;
  /** Find the file when the other device got the book from another debrid service, which numbers its files differently. */
  chapterIndex?: number;
  chapterCount?: number;
  position: number;
  updated: number;
  finished?: boolean;
};

export type AdoptInput = {
  saved: SavedProgress | null | undefined;
  /** Wall-clock ms of this device's own last save; anything not newer is our own echo. */
  lastSave: number;
  /** File ids of the loaded book's chapters, in order. */
  fileIds: number[];
  currentIndex: number;
  currentPosition: number;
  now: number;
  rewindAfterPause: boolean;
};

export type AdoptTarget = { fileIndex: number; position: number };

/**
 * The chapter and position to load when another device saved newer, unfinished progress; null when
 * the record is not newer, is finished, or is close enough to where this device already is.
 */
export function adoptSaved(input: AdoptInput): AdoptTarget | null {
  const { saved, lastSave, fileIds, currentIndex, currentPosition, now, rewindAfterPause } = input;
  if (!saved || saved.finished) return null;
  if (!(saved.updated > lastSave)) return null;
  const fileIndex = placeIndex(fileIds, saved);
  if (fileIndex < 0) return null; // not a chapter of the loaded book
  if (fileIndex === currentIndex && Math.abs(saved.position - currentPosition) <= 5) return null;
  // Same rewind rule open() uses: with the aid on, long ago saves jump further back; otherwise 3 s.
  const back = rewindAfterPause ? Math.max(3, rewindFor(now - saved.updated)) : 3;
  return { fileIndex, position: Math.max(0, saved.position - back) };
}

/**
 * Where a book that was just opened, and is already playing from this device's own spot, should move to once a sync has
 * answered; null to play on. `newest` is the time of the last spot this device knew of. One the other device finished
 * starts from the beginning, as a finished book does when it is opened.
 */
export function spotAfterOpening(input: AdoptInput, alreadyDone: boolean): AdoptTarget | null {
  const { saved, lastSave } = input;
  if (saved?.finished) return saved.updated > lastSave && !alreadyDone ? { fileIndex: 0, position: 0 } : null;
  return adoptSaved(input);
}

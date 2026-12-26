// What marking a book finished, or not finished after all, does to its saved place. No react-native imports.
import { placeIndex } from './progress-carry';
import { NEAR_END } from './ending';
import type { ProgressRecord } from './sync/merge';

/** The place stays as it was, so taking the mark off again brings the listener back to it. */
export function finishedPlace(prev: ProgressRecord | undefined, fileIds: number[], now: number): ProgressRecord {
  const count = fileIds.length || prev?.chapterCount || 0;
  if (prev) return { ...prev, chapterCount: count, updated: now, finished: true };
  const last = Math.max(0, fileIds.length - 1);
  return { fileId: fileIds[last] ?? 0, chapterIndex: last, chapterCount: count, position: 0, duration: 0, updated: now, finished: true };
}

/**
 * Back to the kept place, or to the start when there is none: a book heard to its end, or one of several files that
 * stands at the last. Versions before 1.3.52 moved a book marked by hand there, with a position from another file.
 */
export function reopenedPlace(prev: ProgressRecord | undefined, fileIds: number[], now: number): ProgressRecord {
  const count = fileIds.length || prev?.chapterCount || 0;
  const at = prev ? placeIndex(fileIds, prev) : -1;
  const last = fileIds.length - 1;
  const kept = !!prev && at >= 0 && (at < last || (last === 0 && !(prev.duration > 0 && prev.position >= prev.duration * NEAR_END)));
  if (kept) return { ...prev!, fileId: fileIds[at], chapterIndex: at, chapterCount: count, updated: now, finished: false };
  return { fileId: fileIds[0] ?? prev?.fileId ?? 0, chapterIndex: 0, chapterCount: count, position: 0, duration: 0, updated: now, finished: false };
}

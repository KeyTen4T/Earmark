// Pure Hardcover progress maths. No React Native, Expo or storage imports, so the Node test runner
// can exercise it directly (test/hardcover-range.test.ts).

export type HcRange = { fromIndex?: number; toIndex?: number };

export type RangeProgress = {
  where: 'before' | 'in' | 'after';
  /** Real listening time from the start of the range, in seconds. */
  seconds: number;
};

const validIndex = (x: unknown): number | undefined =>
  typeof x === 'number' && Number.isInteger(x) && x >= 0 ? x : undefined;

/** The inclusive file range clamped to the files that exist; absent bounds cover the whole array. */
export function effectiveRange(range: HcRange | undefined, count: number): { fromIndex: number; toIndex: number } {
  if (count <= 0) return { fromIndex: 0, toIndex: 0 };
  const max = count - 1;
  const fromIndex = Math.min(max, validIndex(range?.fromIndex) ?? 0);
  const toIndex = Math.min(max, Math.max(fromIndex, validIndex(range?.toIndex) ?? max));
  return { fromIndex, toIndex };
}

/** Whether a link explicitly carries a file range (as opposed to covering the whole torrent). */
export function hasRange(range: HcRange | undefined): boolean {
  return validIndex(range?.fromIndex) !== undefined || validIndex(range?.toIndex) !== undefined;
}

/**
 * Progress through a range of a torrent's files. Files in the range before the current one are
 * estimated from their byte sizes using the current file's seconds-per-byte, then the current
 * position is added. If Hardcover knows the edition's length, the result is capped at it.
 */
export function rangeProgress(
  fileSizes: number[],
  index: number,
  position: number,
  duration: number,
  range?: HcRange,
  editionSeconds?: number,
): RangeProgress {
  const { fromIndex, toIndex } = effectiveRange(range, fileSizes.length);
  const where: RangeProgress['where'] = index < fromIndex ? 'before' : index > toIndex ? 'after' : 'in';
  const cur = fileSizes[index] || 0;
  const secPerByte = duration > 0 && cur > 0 ? duration / cur : 0;
  let seconds: number;
  if (where === 'in') {
    let beforeBytes = 0;
    for (let i = fromIndex; i < index; i++) beforeBytes += fileSizes[i] || 0;
    seconds = beforeBytes * secPerByte + Math.max(0, position);
  } else if (where === 'after') {
    let rangeBytes = 0;
    for (let i = fromIndex; i <= toIndex; i++) rangeBytes += fileSizes[i] || 0;
    seconds = rangeBytes * secPerByte;
  } else {
    seconds = 0;
  }
  if (editionSeconds && editionSeconds > 0) seconds = Math.min(seconds, editionSeconds);
  return { where, seconds };
}

/**
 * Whether the current file has reached the end of an explicit linked range: the last linked file is
 * playing and within 30 s of its end. Whole-torrent links (no toIndex) return false and still finish
 * through the torrent's own finished flag.
 */
export function reachedRangeEnd(
  index: number,
  position: number,
  duration: number,
  range: HcRange | undefined,
  count: number,
): boolean {
  // Only an explicit toIndex has a "range end"; whole-torrent links still finish through the
  // torrent's own finished flag, preserving their old behaviour.
  if (validIndex(range?.toIndex) === undefined) return false;
  const { toIndex } = effectiveRange(range, count);
  return index === toIndex && duration > 0 && position >= duration - 30;
}

/**
 * The suggested range for the next book after a finished one: start at the file after the old
 * range's end and cover the same number of files, clamped to the files that exist. Null when there
 * is no next file.
 */
export function nextRange(count: number, range: HcRange | undefined): { fromIndex: number; toIndex: number } | null {
  if (!hasRange(range) || count <= 0) return null;
  const old = effectiveRange(range, count);
  const fromIndex = old.toIndex + 1;
  if (fromIndex >= count) return null;
  const length = old.toIndex - old.fromIndex + 1;
  return { fromIndex, toIndex: Math.min(count - 1, fromIndex + length - 1) };
}

/** Human-readable description of a link's range, e.g. "Covers chapter 1 of 6". */
export function rangeSummary(range: HcRange | undefined, count: number): string {
  if (!hasRange(range)) return `Covers the whole audiobook (${count} chapter${count === 1 ? '' : 's'})`;
  const { fromIndex, toIndex } = effectiveRange(range, count);
  if (fromIndex === toIndex) return `Covers chapter ${fromIndex + 1} of ${count}`;
  return `Covers chapters ${fromIndex + 1}–${toIndex + 1} of ${count}`;
}

/**
 * Whole-torrent wrapper kept for callers that only want a number. Delegates to rangeProgress so a
 * single-book torrent sends real listening time too.
 */
export function listenedSeconds(fileSizes: number[], index: number, position: number, duration: number, editionSeconds?: number) {
  return Math.round(rangeProgress(fileSizes, index, position, duration, undefined, editionSeconds).seconds);
}

/** Which reads Hardcover dated by itself when a book was marked Read: ones it made, and ones that were open before. */
export function undatedReads(before: { id: number; finished_at: string | null }[], after: { id: number; finished_at: string | null }[]): { remove: number[]; reopen: number[] } {
  const was = new Map(before.map((r) => [r.id, r.finished_at]));
  const dated = after.filter((r) => r.finished_at);
  return { remove: dated.filter((r) => !was.has(r.id)).map((r) => r.id), reopen: dated.filter((r) => was.get(r.id) === null).map((r) => r.id) };
}

/**
 * Which read of a book that is Read already gets a picked finish date (YYYY-MM-DD): null when one has it, 'insert' when
 * it was another reading. `edit` corrects a date (`was`) instead of adding one, so the only read there is it.
 */
export function readToDate(reads: { id: number; finished_at: string | null }[], date: string, { edit, was }: { edit: boolean; was?: string }): { update: number } | 'insert' | null {
  const on = (d: string) => reads.find((r) => r.finished_at?.slice(0, 10) === d);
  if (on(date)) return null;
  const target = (edit && was ? on(was) : undefined) ?? reads.find((r) => !r.finished_at) ?? (edit && reads.length === 1 ? reads[0] : undefined);
  return target ? { update: target.id } : 'insert';
}

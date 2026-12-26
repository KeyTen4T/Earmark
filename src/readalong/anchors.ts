// Read-along tokeniser and time -> paragraph lookup. Pure: no react-native, expo, node APIs or
// DOMParser. Ports `normalize_words` from tools/readalong/readalong.py and adds the compact synced
// record plus an interpolating `locate`.

import { atOnce } from '../slices';
import { decodeSeekMap, type XingSeekMap } from './mp3seek';

// Curly quotes, dashes and spaces folded before tokenising (readalong.py's _FOLD).
const FOLD: Record<number, string> = {
  0x2018: "'", 0x2019: "'", 0x201a: "'", 0x201b: "'",
  0x201c: '"', 0x201d: '"', 0x201e: '"', 0x201f: '"',
  0x2010: '-', 0x2011: '-', 0x2012: '-', 0x2013: '-', 0x2014: '-', 0x2015: '-',
  0x2026: ' ', 0x00a0: ' ', 0x202f: ' ', 0x2009: ' ',
};

// Python's r"[^\W_]+" (Unicode letters + numbers, underscore and punctuation dropped).
const WORD_RE = /[\p{L}\p{N}]+/gu;

function fold(s: string): string {
  let out = '';
  for (const ch of s) {
    const code = ch.codePointAt(0)!;
    out += FOLD[code] ?? ch;
  }
  return out;
}

/** Lowercase, NFKC, fold quotes/dashes, strip punctuation, keep numbers. Mirrors `normalize_words`. */
export function normalizeWords(text: string | null | undefined): string[] {
  if (!text) return [];
  const normalized = typeof text.normalize === 'function' ? text.normalize('NFKC') : text;
  const folded = fold(normalized).toLowerCase();
  return folded.match(WORD_RE) ?? [];
}

// --------------------------------------------------------------------------------------
// Synced record types
// --------------------------------------------------------------------------------------

/** One anchor: [time in seconds, paragraph index, global word index]. */
export type ReadalongAnchor = [t: number, para: number, word: number];

export type ReadalongFile = {
  id: number;
  duration: number;
  anchors: ReadalongAnchor[];
  /** Xing/VBR seek map, present only for a single Xing MP3; see src/readalong/mp3seek.ts. */
  seek?: XingSeekMap;
  /**
   * Merged, sorted `[start, end]` audio-second ranges already transcribed, present only on a
   * *partial* record. When present, `locate`/`timeForWord` refuse to time audio outside them.
   */
  covered?: [number, number][];
};

export type ReadalongRecord = {
  epub: { hash: string; fileId: number; title: string; paragraphs: number; paragraphsSha1: string };
  files: ReadalongFile[];
  /**
   * 2 when the record was built from word-timed (version-2) anchors. Records without it were built
   * from v1 anchors whose `t` is the clip midpoint, about 10 s late; `withTimingCorrection` shifts
   * those in memory when they are read.
   */
  timing?: number;
  /** True for a partial (still-building) record. Partials are device-local, never synced. */
  partial?: true;
  created: number; // ms epoch
};

/** The subset of the tool's anchors.json we consume. */
export type AnchorsJson = {
  version?: number;
  timing?: string;
  hash?: string;
  epub?: { title?: string; paragraphs?: number; words?: number; source?: string; paragraphsSha1?: string };
  files?: {
    id?: number;
    name?: string;
    duration?: number | null;
    anchors?: { t?: number; para?: number; word?: number; conf?: number }[];
    /** A Xing seek map; validated and copied through when present. */
    seek?: unknown;
    /** Merged transcribed ranges, present only on a partial document. */
    covered?: unknown;
  }[];
  /** Present (true) only on a partial document. */
  partial?: boolean;
};

/**
 * Converts the tool's anchors.json into a compact record. Malformed files/anchors are dropped
 * rather than throwing, so a partial or hand-edited file still yields something usable.
 */
export function fromAnchorsJson(
  anchorsJson: AnchorsJson,
  epub: { hash: string; fileId: number },
  created = Date.now(),
): ReadalongRecord {
  const files: ReadalongFile[] = [];
  for (const f of anchorsJson.files ?? []) {
    if (!f || typeof f.id !== 'number') continue;
    const anchors: ReadalongAnchor[] = [];
    for (const a of f.anchors ?? []) {
      if (!a || typeof a.t !== 'number' || typeof a.para !== 'number' || typeof a.word !== 'number') continue;
      anchors.push([a.t, a.para, a.word]);
    }
    anchors.sort((x, y) => x[0] - y[0]);
    const seek = decodeSeekMap(f.seek);
    const covered = parseCovered(f.covered);
    files.push({
      id: f.id,
      duration: typeof f.duration === 'number' ? f.duration : 0,
      anchors,
      ...(seek ? { seek } : {}),
      ...(covered ? { covered } : {}),
    });
  }
  const wordTimed = anchorsJson.timing === 'word'
    || (typeof anchorsJson.version === 'number' && anchorsJson.version >= 2);
  return {
    epub: {
      hash: epub.hash,
      fileId: epub.fileId,
      title: anchorsJson.epub?.title ?? '',
      paragraphs: anchorsJson.epub?.paragraphs ?? 0,
      paragraphsSha1: anchorsJson.epub?.paragraphsSha1 ?? '',
    },
    files,
    ...(wordTimed ? { timing: 2 } : {}),
    ...(anchorsJson.partial === true ? { partial: true as const } : {}),
    created,
  };
}

/** Validate a `covered` list into merged-format `[number, number][]`, or null when absent/bad. */
function parseCovered(value: unknown): [number, number][] | null {
  if (!Array.isArray(value)) return null;
  const out: [number, number][] = [];
  for (const r of value) {
    if (!Array.isArray(r) || r.length !== 2) continue;
    const [s, e] = r;
    if (typeof s !== 'number' || typeof e !== 'number' || !Number.isFinite(s) || !Number.isFinite(e) || e < s) continue;
    out.push([s, e]);
  }
  return out; // empty on a partial = nothing transcribed in this file yet
}

/**
 * Returns a copy of the record with any partial fields removed (`partial` and each file's
 * `covered`). This is the guard every writer into the synced `readalong` store goes through, so a
 * partial can never reach the gist. Pure.
 */
export function stripPartial(record: ReadalongRecord): ReadalongRecord {
  const files = record.files.map((f) => {
    if (!f.covered) return f;
    const { covered: _drop, ...rest } = f;
    return rest;
  });
  const { partial: _p, ...rest } = record;
  return { ...rest, files };
}

/**
 * Which record the player should use when a build is running. A finished one wins as long as it times
 * every file the build has reached; otherwise the partial does. (In a series torrent the finished record
 * can be for another book, with nothing for the file being listened to.) Pure.
 */
export function effectiveReadalong(
  finished: ReadalongRecord | null,
  partial: ReadalongRecord | null,
): ReadalongRecord | null {
  if (!finished || !partial) return finished ?? partial;
  const timed = new Set(finished.files.filter((f) => f.anchors.length > 0).map((f) => f.id));
  return partial.files.some((f) => f.anchors.length > 0 && !timed.has(f.id)) ? partial : finished;
}

/** v1 anchors paired a clip's start word with the clip midpoint; the lag is about 10 s. */
export const LEGACY_ANCHOR_LAG_SECONDS = 10;

// Records are never mutated, only replaced, so derived values can live per object.
const correctedRecords = new WeakMap<ReadalongRecord, ReadalongRecord>();

/**
 * Returns the record with legacy anchor times corrected.
 *
 * Records built from version-2 (word-timed) anchors carry `timing: 2` and are returned unchanged.
 * Older records lag by about 10 s, so every anchor time gets 10 s subtracted (clamped at 0) and the
 * times are kept strictly increasing. The stored record is never rewritten; this is a read-time
 * view used by both `locate` and `timeForWord`.
 */
export function withTimingCorrection(record: ReadalongRecord): ReadalongRecord {
  if (record.timing === 2) return record;
  const cached = correctedRecords.get(record);
  if (cached) return cached;
  const files = record.files.map((f) => {
    let prev = Number.NEGATIVE_INFINITY;
    const anchors = f.anchors
      .slice()
      .sort((a, b) => a[0] - b[0])
      .map(([t, para, word]): ReadalongAnchor => {
        let nt = Math.max(0, t - LEGACY_ANCHOR_LAG_SECONDS);
        if (nt <= prev) nt = prev + 0.001; // two anchors clamped to 0 must stay strictly increasing
        prev = nt;
        return [nt, para, word];
      });
    return { ...f, anchors };
  });
  const corrected = { ...record, files };
  correctedRecords.set(record, corrected);
  return corrected;
}

/** Word -> paragraph map for a paragraph list, using the same tokeniser as the tool. */
export const buildWordIndex = (paragraphs: string[]): Int32Array => atOnce(wordIndexSteps(paragraphs));

/** The same in steps, for `inSlices`. */
export function* wordIndexSteps(paragraphs: string[]): Generator<void, Int32Array> {
  const out: number[] = [];
  for (let i = 0; i < paragraphs.length; i++) {
    if (i && i % 50 === 0) yield;
    const n = normalizeWords(paragraphs[i]).length;
    for (let j = 0; j < n; j++) out.push(i);
  }
  return Int32Array.from(out);
}

const paces = new WeakMap<ReadalongAnchor[], number>();

/** Median words/sec over a file's consecutive anchors (0 when there are fewer than two). */
function medianPace(anchors: ReadalongAnchor[]): number {
  const cached = paces.get(anchors);
  if (cached !== undefined) return cached;
  const rates: number[] = [];
  for (let i = 1; i < anchors.length; i++) {
    const dt = anchors[i][0] - anchors[i - 1][0];
    if (dt > 0) rates.push((anchors[i][2] - anchors[i - 1][2]) / dt);
  }
  let pace = 0;
  if (rates.length) {
    rates.sort((a, b) => a - b);
    const mid = rates.length >> 1;
    pace = rates.length % 2 ? rates[mid] : (rates[mid - 1] + rates[mid]) / 2;
  }
  paces.set(anchors, pace);
  return pace;
}

/**
 * First index in `anchors` whose field (time `0` or word `2`) is `>= value`. Anchors are stored
 * sorted by time, and word index rises with time, so a binary search replaces a linear scan now
 * that a dense record holds thousands of anchors per file.
 */
function lowerBound(anchors: ReadalongAnchor[], value: number, field: 0 | 2): number {
  let lo = 0;
  let hi = anchors.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (anchors[mid][field] < value) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * Whether `seconds` falls inside one of a file's transcribed ranges. A file without `covered`
 * (a final record) is treated as fully covered, so the current behaviour is unchanged.
 */
function isCovered(file: ReadalongFile, seconds: number): boolean {
  if (!file.covered) return true;
  return file.covered.some(([s, e]) => seconds >= s && seconds < e);
}

/**
 * Locate the paragraph playing at `seconds` for `fileId`. Linearly interpolates the global word
 * index between the surrounding anchors, and outside the first/last anchor extrapolates at the
 * file's median pace (clamped to the neighbouring anchor and to the book). Maps word -> paragraph
 * via `wordToPara`. Returns null if the file is absent or has no anchors, or — for a partial
 * record — if `seconds` is outside every covered range.
 */
/**
 * Where to open the text when a partial record has no timing for this spot: the paragraph of the
 * time-nearest anchor in this file, else the last anchor of the nearest earlier file, else the first
 * anchor of the nearest later file, else the first paragraph. Files are in play order. Pure.
 */
export function nearestKnownPara(
  record: ReadalongRecord,
  wordToPara: Int32Array | number[],
  fileId: number,
  seconds: number,
): number {
  if (!wordToPara.length) return 0;
  const paraOf = (word: number) => wordToPara[Math.max(0, Math.min(wordToPara.length - 1, Math.round(word)))];
  const idx = record.files.findIndex((f) => f.id === fileId);
  const here = idx >= 0 ? record.files[idx].anchors : [];
  if (here.length) {
    let best = here[0];
    for (const a of here) if (Math.abs(a[0] - seconds) < Math.abs(best[0] - seconds)) best = a;
    return paraOf(best[2]);
  }
  for (let i = idx - 1; i >= 0; i--) {
    const an = record.files[i].anchors;
    if (an.length) return paraOf(an[an.length - 1][2]);
  }
  for (let i = Math.max(0, idx + 1); i < record.files.length; i++) {
    const an = record.files[i].anchors;
    if (an.length) return paraOf(an[0][2]);
  }
  return 0;
}

export function locate(
  record: ReadalongRecord,
  wordToPara: Int32Array | number[],
  fileId: number,
  seconds: number,
): { para: number; word: number } | null {
  const rec = withTimingCorrection(record);
  const file = rec.files.find((f) => f.id === fileId);
  if (!file || !file.anchors.length) return null;
  if (!wordToPara.length) return null;
  if (!isCovered(file, seconds)) return null;

  const anchors = file.anchors; // sorted by time (see fromAnchorsJson / withTimingCorrection)
  const first = anchors[0];
  const last = anchors[anchors.length - 1];

  const map = (raw: number): { para: number; word: number } => {
    let word = Math.round(raw);
    if (word < 0) word = 0;
    if (word >= wordToPara.length) word = wordToPara.length - 1;
    return { para: wordToPara[word], word };
  };

  if (seconds <= first[0]) {
    const pace = medianPace(anchors);
    const word = Math.min(first[2] - pace * (first[0] - seconds), first[2]); // never past the first anchor
    return map(word);
  }
  if (seconds >= last[0]) {
    const pace = medianPace(anchors);
    const word = Math.max(last[2] + pace * (seconds - last[0]), last[2]); // never past the last anchor
    return map(word);
  }

  const i = lowerBound(anchors, seconds, 0); // first anchor at or after `seconds`
  const a = anchors[i - 1];
  const b = anchors[i];
  const dt = b[0] - a[0];
  const frac = dt > 0 ? (seconds - a[0]) / dt : 0;
  let word = Math.round(a[2] + (b[2] - a[2]) * frac);
  if (word < 0) word = 0;
  if (word >= wordToPara.length) word = wordToPara.length - 1;
  const para = wordToPara[word];
  // A dense record anchors paragraph boundaries. When `b` is the first word of its paragraph, hold
  // the previous paragraph until that anchor's time: rounding the interpolated word would otherwise
  // switch up to half a word early. When the first word was not heard (`b` is further in), the
  // interpolated boundary is the best estimate, so it stands.
  // Sparse records keep their existing behaviour (the switch can fall between anchors).
  if (seconds < b[0] && b[2] > 0 && b[2] < wordToPara.length && wordToPara[b[2] - 1] !== wordToPara[b[2]] && isDenseRecord(rec)) {
    const aw = Math.max(0, Math.min(a[2], wordToPara.length - 1));
    if (wordToPara[aw] !== para) return { para: wordToPara[aw], word };
  }
  return { para, word };
}

/**
 * The inverse of `locate`: the playback time (seconds) at which `word` is read in `fileId`.
 * Linearly interpolates between the anchors around that word; before the first / after the last
 * anchor it extrapolates at the file's median pace. The result is clamped to [0, duration].
 * Returns null if the file is absent or has no anchors. A word that no anchor ever brackets (or a
 * file whose pace is unknown) lands on the nearest anchor's time rather than throwing.
 */
export function timeForWord(record: ReadalongRecord, fileId: number, word: number): number | null {
  const rec = withTimingCorrection(record);
  const file = rec.files.find((f) => f.id === fileId);
  if (!file || !file.anchors.length) return null;

  const anchors = file.anchors; // sorted by time, word index non-decreasing
  const first = anchors[0];
  const last = anchors[anchors.length - 1];
  const hi = file.duration > 0 ? file.duration : Number.POSITIVE_INFINITY;
  const clamp = (t: number) => Math.max(0, Math.min(hi, t));

  // Outside the anchors, undo locate()'s median-pace extrapolation.
  const covered = (t: number) => !file.covered?.length || file.covered.some(([s, e]) => t >= s && t <= e);
  if (word <= first[2]) {
    const pace = medianPace(anchors);
    const t = pace <= 0 ? first[0] : first[0] - (first[2] - word) / pace;
    return covered(t) ? clamp(t) : null;
  }
  if (word >= last[2]) {
    const pace = medianPace(anchors);
    const t = pace <= 0 ? last[0] : last[0] + (word - last[2]) / pace;
    return covered(t) ? clamp(t) : null;
  }

  const i = lowerBound(anchors, word, 2); // first anchor whose word is at or after `word`
  const a = anchors[i - 1];
  const b = anchors[i];
  // A partial record must not interpolate across an uncovered gap: a word whose two bracketing
  // anchors sit in different transcribed ranges has no reliable time.
  if (file.covered && file.covered.length) {
    const ia = file.covered.findIndex(([s, e]) => a[0] >= s && a[0] < e);
    const ib = file.covered.findIndex(([s, e]) => b[0] >= s && b[0] < e);
    if (ia < 0 || ib < 0 || ia !== ib) return null;
  }
  const dw = b[2] - a[2];
  if (dw <= 0) return clamp(a[0]);
  return clamp(a[0] + (b[0] - a[0]) * ((word - a[2]) / dw));
}

/** Anchors per minute of audio above this is a dense record; sampled records sit near 1-2/min. */
export const DENSE_ANCHORS_PER_MINUTE = 3;

const denseRecords = new WeakMap<ReadalongRecord, boolean>();

/**
 * Whether a record came from a dense (whole-audio) build. Sampled records emit at most two anchors
 * per 60 s clip, so they stay around 1-2 anchors a minute; a dense record anchors every paragraph
 * (roughly two per paragraph) and is far denser. Pure; a record with unknown duration is not dense.
 */
export function isDenseRecord(record: ReadalongRecord): boolean {
  const cached = denseRecords.get(record);
  if (cached !== undefined) return cached;
  let anchors = 0;
  let duration = 0;
  for (const f of record.files) {
    anchors += f.anchors.length;
    if (typeof f.duration === 'number' && Number.isFinite(f.duration) && f.duration > 0) duration += f.duration;
  }
  const dense = anchors > 0 && duration > 0 && anchors / (duration / 60) >= DENSE_ANCHORS_PER_MINUTE;
  denseRecords.set(record, dense);
  return dense;
}

/**
 * The global index of the first word of paragraph `para`, found in the (non-decreasing) word ->
 * paragraph map. Returns `wordToPara.length` when the paragraph has no words (e.g. it was empty).
 */
export function paragraphStartWord(wordToPara: Int32Array | number[], para: number): number {
  let lo = 0;
  let hi = wordToPara.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (wordToPara[mid] < para) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

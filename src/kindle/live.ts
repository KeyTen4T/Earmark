// What an e-reader needs to highlight along with the audio: when each of the next paragraphs is read out, and where the
// player was at one moment. It keeps the time itself from there, so it is told again only when something other than
// time passing happened. Pure: no react-native or expo imports. The plugin's side is core.heard and core.line_at.
import { locate, timeForWord, type ReadalongRecord } from '../readalong/anchors';
import type { Probe } from './format';
import { firstWord, probesOf, type Places } from './places';

/** Beside TO_READER in the same gist; only Earmark writes it. */
export const LIVE_FILE = 'earmark-live.json';

/** How long to wait before a book's text is asked for again, after so many failures in a row: half a minute, doubling to half an hour. */
export const textRetryMs = (failures: number): number => Math.min(30 * 60_000, 30_000 * 2 ** Math.max(0, failures - 1));

/** Second the paragraph starts at, its path, and `checkOf` its text. */
export type Line = [t: number, xp: string, check: number];
export type Live = {
  v: 1;
  /** The audiobook's key, as in TO_READER. */
  book: string;
  epub: string;
  /** To recognise the book by, when the reader hasn't yet. */
  probes: Probe[];
  file: number;
  /** The player was at second `time` at the moment `at` (ms). */
  time: number;
  at: number;
  rate: number;
  playing: boolean;
  lines: Line[];
  /** Where the last line ends: the start of the paragraph after it. */
  to?: string;
  /** The second up to which the lines go. */
  until: number;
  /** They go to the end of this audio file: there is nothing to add. */
  whole: boolean;
};
export type Playing = { book: string; file: number; time: number; at: number; rate: number; playing: boolean };

/** So much listening is sent ahead, and more once less than this is left. */
const AHEAD_S = 30 * 60;
const LEFT_S = 5 * 60;
/** A longer window is not asked for more often than this: a read-along still being built may have no more yet. */
const AGAIN_MS = 60_000;
/** Off by more than this, the reader is told. A player's reports are a little uneven. */
const OFF_S = 1.5;

const timeNow = (p: Pick<Playing, 'time' | 'at' | 'rate' | 'playing'>, now: number): number =>
  p.playing ? p.time + (Math.max(0, now - p.at) / 1000) * p.rate : p.time;

/** How far GitHub's clock is ahead of this device's (ms, negative when behind): at least and at most. */
export type Ahead = [least: number, most: number];
/**
 * Narrowed with each answer, as its Date has whole seconds only. One that doesn't fit means that a clock was set, and starts again.
 * The reader does the same (core.clock), so both count on one clock: a phone's can be seconds off, and all it says would be late by that.
 */
export function narrowAhead(range: Ahead | null, date: number, sent: number, got: number): Ahead {
  const least = date - got, most = date + 1000 - sent;
  if (!range || Math.max(range[0], least) > Math.min(range[1], most)) return [least, most];
  return [Math.max(range[0], least), Math.min(range[1], most)];
}
export const middle = (range: Ahead | null): number => (range ? Math.round((range[0] + range[1]) / 2) : 0);

/** Whether what the reader was told last no longer describes the player. */
export function mustTell(told: Live | null, now: Playing): boolean {
  if (!told) return now.playing; // a book that is only open is nothing to follow
  if (told.book !== now.book || told.file !== now.file) return true;
  if (told.playing !== now.playing) return true;
  // The clock jumps when the device's is set right: the time kept from the old one is then worth nothing.
  if (now.playing && (told.rate !== now.rate || now.at < told.at)) return true;
  if (Math.abs(timeNow(told, now.at) - now.time) > OFF_S * Math.max(1, now.rate)) return true;
  return now.playing && !told.whole && now.at - told.at >= AGAIN_MS && told.until - now.time < LEFT_S * now.rate;
}

/** The next paragraphs with their times, or null where the audio isn't timed. */
export function liveFrom(record: ReadalongRecord, wordToPara: Int32Array | number[], places: Places, now: Playing): Live | null {
  const spot = locate(record, wordToPara, now.file, now.time);
  const audio = record.files.find((f) => f.id === now.file);
  if (!spot || !audio) return null;
  const end = now.time + AHEAD_S * now.rate;
  const last = audio.anchors[audio.anchors.length - 1]?.[2] ?? 0;
  /** Past this file's timed words, and among those of another. */
  const elsewhere = (word: number) => word > last && record.files.some((f) => f.id !== now.file && f.anchors.length > 0 && word >= f.anchors[0][2] && word <= f.anchors[f.anchors.length - 1][2]);
  const lines: Line[] = [];
  let until = now.time, whole = true, to: string | undefined;
  for (let para = spot.para; para < places.paragraphs.length; para++) {
    const word = firstWord(wordToPara, para);
    const [xp, check] = places.paragraphs[para];
    if (wordToPara[word] !== para || xp.endsWith('/body')) continue; // nothing to read out, or no place in the reader
    if (elsewhere(word)) { to = xp; break; }
    const t = timeForWord(record, now.file, word);
    if (t === null) { whole = false; to = xp; break; } // not timed yet
    until = Math.max(until, t);
    if (audio.duration > 0 && t >= audio.duration) { to = xp; break; }
    if (t > end) { whole = false; to = xp; break; }
    lines.push([Math.round(Math.max(t, lines[lines.length - 1]?.[0] ?? 0) * 10) / 10, xp, check]);
  }
  if (!lines.length) return null;
  if (whole) until = Math.max(until, audio.duration);
  return {
    v: 1, book: now.book, epub: record.epub.paragraphsSha1, probes: probesOf(places), file: now.file,
    time: Math.round(now.time * 100) / 100, at: now.at, rate: now.rate, playing: now.playing, lines, ...(to ? { to } : {}), until: Math.round(until), whole,
  };
}

/** The same lines with the player at another spot, when they still cover it; else null. */
export function movedLive(told: Live | null, now: Playing): Live | null {
  if (!told || told.book !== now.book || told.file !== now.file || now.time < told.lines[0][0]) return null;
  if (!told.whole && told.until - now.time < LEFT_S * now.rate) return null;
  return { ...told, time: Math.round(now.time * 100) / 100, at: now.at, rate: now.rate, playing: now.playing };
}

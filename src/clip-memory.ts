// An old clip coming back now and then: which one, and when. Pure: no react-native/expo imports, so
// it runs under the Node test runner.
import type { Clip } from './clips';
import { localDayIndex } from './listening-log';

/** A clip must be at least this old, so it is a memory and not last week's listening. */
export const MEMORY_MIN_AGE_DAYS = 30;
/** Days between one clip coming back and the next. */
export const MEMORY_GAP_DAYS = 7;
/** A clip that came back rests this long before it can again. */
export const MEMORY_REST_DAYS = 120;

/** Kept on this device only. Days are local calendar days, counted since the epoch. */
export type ClipMemory = {
  /** The last clip that came back, and the day it did. It stays up for that day. */
  id?: string;
  day?: number;
  dismissed?: boolean;
  /** Clip id -> the day it last came back. */
  shown: Record<string, number>;
};

const int = (x: unknown): x is number => typeof x === 'number' && Number.isInteger(x) && x >= 0;

/** Reads the stored value; anything malformed is dropped. */
export function parseClipMemory(raw: unknown): ClipMemory {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const out: ClipMemory = { shown: {} };
  if (r.shown && typeof r.shown === 'object') for (const [id, day] of Object.entries(r.shown)) if (int(day)) out.shown[id] = day;
  if (typeof r.id === 'string' && int(r.day)) { out.id = r.id; out.day = r.day; out.dismissed = r.dismissed === true; }
  return out;
}

const hasWords = (c: Clip) => !!(c.quote || c.note);

/**
 * The clip to show now, if any, and the state to store. Clips with words come first, then the one
 * that has rested longest, then the oldest. A clip without words is only worth showing when it can
 * be played, so its book must be in the library (`playable`: info-hashes).
 */
export function clipMemory(clips: Clip[], state: ClipMemory, playable: ReadonlySet<string>, now: number): { clip: Clip | null; state: ClipMemory } {
  const today = localDayIndex(now);
  // A clock set back leaves a day in the future: treat it as today rather than waiting for it.
  const since = state.day === undefined ? Infinity : Math.max(0, today - state.day);
  if (since === 0) {
    const fixed = state.day !== undefined && state.day > today ? { ...state, day: today } : state;
    return { clip: fixed.dismissed ? null : clips.find((c) => c.id === fixed.id) ?? null, state: fixed };
  }
  if (since < MEMORY_GAP_DAYS) return { clip: null, state };
  const last = (c: Clip) => state.shown[c.id] ?? -Infinity;
  const [clip] = clips
    .filter((c) => today - localDayIndex(c.created) >= MEMORY_MIN_AGE_DAYS && today - last(c) >= MEMORY_REST_DAYS && (hasWords(c) || playable.has(c.hash)))
    .sort((a, b) => Number(hasWords(b)) - Number(hasWords(a)) || (last(a) === last(b) ? 0 : last(a) - last(b)) || a.created - b.created);
  if (!clip) return { clip: null, state };
  const kept = new Set(clips.map((c) => c.id)); // forget clips that were deleted
  const shown = Object.fromEntries(Object.entries(state.shown).filter(([id]) => kept.has(id)));
  return { clip, state: { id: clip.id, day: today, dismissed: false, shown: { ...shown, [clip.id]: today } } };
}

/** "a month ago", "5 months ago", "a year ago", "2 years ago". */
export function clipAge(created: number, now: number): string {
  const months = Math.max(1, Math.round((localDayIndex(now) - localDayIndex(created)) / 30.44));
  if (months < 12) return months === 1 ? 'a month ago' : `${months} months ago`;
  const years = Math.floor(months / 12);
  return years === 1 ? 'a year ago' : `${years} years ago`;
}

// The small sync file: only where each book is. While a book plays this alone goes back and forth, instead of the whole
// document with every read-along in it. The whole one holds the places too (versions up to 1.3.54 know no other), so
// nothing is lost with this file. Pure (test/sync-places.test.ts).
import { emptyDoc, mergeDocs, parseDoc, stableStringify, type ProgressRecord, type SyncDoc } from './merge';

export const PLACES_FILE = 'earmark-places.json';
const PLACES_VERSION = 1;
/** Books in the small file. One listened to longer ago is in the whole document only. */
export const PLACES_KEPT = 40;
/** Playing on without a pause, the whole document still goes this often: for the statistics and older versions. */
export const WHOLE_EVERY_MS = 15 * 60_000;

export type Places = Record<string, ProgressRecord>;

/** Null when a newer version of Earmark wrote it: then it is left alone. Anything unreadable counts as empty. */
export function parsePlaces(text: string | null | undefined): Places | null {
  let raw: any;
  try { raw = JSON.parse(text || '{}'); } catch { return {}; }
  if (raw?.v > PLACES_VERSION) return null;
  return parseDoc({ progress: raw?.progress }).progress;
}

const inOrder = (places: Places) => Object.entries(places).sort(([h, a], [k, b]) => b.updated - a.updated || (h < k ? -1 : 1));
export const newestPlaces = (places: Places): Places => Object.fromEntries(inOrder(places).slice(0, PLACES_KEPT));
export const placesText = (places: Places): string => JSON.stringify({ v: PLACES_VERSION, progress: newestPlaces(places) });
export const samePlaces = (a: Places, b: Places): boolean => stableStringify(newestPlaces(a)) === stableStringify(newestPlaces(b));

/** The newest place of each book in either. */
export const mergePlaces = (a: Places, b: Places): Places => mergeDocs({ ...emptyDoc(), progress: a }, { ...emptyDoc(), progress: b }).progress;

/**
 * Which gist holds the small file. The whole document names it, under a key of its own that older versions carry along.
 * Of two devices that each made one at the same moment, the later one counts for both.
 */
export type PlacesGist = { updated: number; value: string };
export function placesGist(doc: SyncDoc): PlacesGist | null {
  const g = doc.placesGist as Partial<PlacesGist> | undefined;
  return g && typeof g.value === 'string' && /^\w+$/.test(g.value) && typeof g.updated === 'number' && Number.isFinite(g.updated) ? { updated: g.updated, value: g.value } : null;
}
export const newerGist = (a: PlacesGist | null, b: PlacesGist | null): PlacesGist | null =>
  (!a || !b ? a ?? b : a.updated !== b.updated ? (a.updated > b.updated ? a : b) : a.value >= b.value ? a : b);

/** Whether the small file is enough for a save. `atRest`: the book was paused, stopped or finished. */
export const lightEnough = (atRest: boolean, wholeAt: number, now: number): boolean => !atRest && now - wholeAt < WHOLE_EVERY_MS && now >= wholeAt;

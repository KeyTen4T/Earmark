// Pure decisions for filling missing book metadata after a background lookup. No react-native or
// expo imports, so the Node test runner can exercise them.
import type { BookMeta } from './storage';
import { prettyName } from './titles';
import { isBareHash, parseBookName } from './book-name';

/** Turns a torrent name like "Andy Weir - Project Hail Mary (2021) [Ray Porter] 64kbps" into a search query. */
export function coverQuery(name: string) {
  return prettyName(name)
    .replace(/[\[({][^\])}]*[\])}]/g, ' ') // anything bracketed: years, narrators, formats
    .replace(/\b(unabridged|abridged|audiobook|audio ?book|m4b|mp3|aac|flac|\d+\s?kbps|retail|read by .*)\b/gi, ' ')
    .replace(/\b(19|20)\d{2}\b/g, ' ')
    .replace(/[-–—:|,]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Applies a background lookup's patch to the current record without overwriting anything the user
 * (or a sync) has set meanwhile: cover only when still `undefined`, the title only when still empty,
 * and the author and narrator only when never set (an empty one beside a title was cleared by hand).
 * detailsSource describes the title, so it only comes along with one. coverChecked always applies.
 */
export function fillOnlyMissing(current: BookMeta | undefined, patch: BookMeta): BookMeta {
  const cur = current ?? {};
  const next: BookMeta = { ...cur };
  if (cur.cover === undefined && patch.cover !== undefined) next.cover = patch.cover;
  if (!cur.title && patch.title !== undefined) {
    next.title = patch.title;
    if (patch.detailsSource) next.detailsSource = patch.detailsSource;
  }
  const open = (v?: string) => v === undefined || (!v && !cur.title);
  if (open(cur.author) && patch.author !== undefined) next.author = patch.author;
  if (open(cur.narrator) && patch.narrator !== undefined) next.narrator = patch.narrator;
  if (patch.coverChecked !== undefined) next.coverChecked = patch.coverChecked;
  return next;
}

const RETRY_MS = 7 * 24 * 3600 * 1000; // look a book with no catalogue match up again after a week

/**
 * Whether a book's title is still only what its torrent name says, so a catalogue match may replace
 * it. A title that differs from the parse was typed or chosen by someone, whatever the source field
 * says: an older app version can sync an edit without updating detailsSource.
 */
export function isParsedOnly(name: string, m: BookMeta | undefined): boolean {
  const title = (m?.title ?? '').trim();
  if (!title) return true;
  if (m?.detailsSource === 'parsed') return title === parseBookName(name).title;
  // Before detailsSource existed, finishing a book saved the tidied torrent name as its title.
  return !m?.detailsSource && !m?.author && title === prettyName(name);
}

/** Whether a book is due an automatic details lookup. */
export function needsDetails(name: string, hash: string, m: BookMeta | undefined, now: number): boolean {
  if (!hash || isBareHash(name, hash) || !isParsedOnly(name, m)) return false;
  return !(m?.detailsChecked && now - m.detailsChecked < RETRY_MS);
}

/**
 * Applies an automatic lookup to the record as it is now. Details someone chose are never touched;
 * a parsed title is replaced, and with no title yet only the missing fields are filled.
 */
export function applyDetails(name: string, current: BookMeta | undefined, patch: BookMeta): BookMeta {
  const cur = current ?? {};
  const cover = cur.cover === undefined && patch.cover ? { cover: patch.cover } : {};
  const checked = patch.detailsChecked ? { detailsChecked: patch.detailsChecked } : {};
  if (!isParsedOnly(name, cur)) return { ...cur, ...cover, ...checked };
  if (!cur.title) return { ...fillOnlyMissing(cur, patch), ...checked };
  const next: BookMeta = { ...cur, ...cover, ...checked, title: patch.title, detailsSource: patch.detailsSource };
  if (patch.author) next.author = patch.author;
  if (patch.narrator && !cur.narrator) next.narrator = patch.narrator;
  return next;
}

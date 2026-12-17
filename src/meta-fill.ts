// Pure decisions for filling missing book metadata after a background lookup. No react-native or
// expo imports, so the Node test runner can exercise them.
import type { BookMeta } from './storage';
import { prettyName } from './titles';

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
 * (or a sync) has set meanwhile: cover only when still `undefined`, title/author only when still
 * empty, and coverChecked whenever the patch carries one.
 */
export function fillOnlyMissing(current: BookMeta | undefined, patch: BookMeta): BookMeta {
  const cur = current ?? {};
  const next: BookMeta = { ...cur };
  if (cur.cover === undefined && patch.cover !== undefined) next.cover = patch.cover;
  if (!cur.title && patch.title !== undefined) next.title = patch.title;
  if (!cur.author && patch.author !== undefined) next.author = patch.author;
  if (patch.coverChecked !== undefined) next.coverChecked = patch.coverChecked;
  return next;
}

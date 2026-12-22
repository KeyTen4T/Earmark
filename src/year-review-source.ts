// Gathers what src/year-review.ts needs from the device: the listening log, the Finished shelf and
// the library, with every torrent id a book has lived under.
import type { TBTorrent } from './torbox';
import { loadHiddenBooks, loadListeningEstimate, loadListeningHours, loadListeningLog, loadMeta, loadProgress, loadReadElsewhere, loadRemovedReadElsewhere, getAiKey, loadYearInside, saveYearInside, type BookMeta } from './storage';
import { displayAuthor, displayTitle } from './book-name';
import { finishedInSeries, wasRemoved } from './series-books';
import { bookSeries } from './series-shelf';
import { bookFinishedAt } from './shelf';
import { askJson } from './recommend';
import { insideKey, makeInside, type Inside } from './year-inside';
import { yearReview, type ReviewBook, type ReviewPart, type YearReview } from './year-review';

export async function loadYearReview(library: TBTorrent[], year: number, now = Date.now()): Promise<YearReview> {
  const [log, estimate, hours, meta, progress, elsewhere, removed, hidden] = await Promise.all([
    loadListeningLog(), loadListeningEstimate(), loadListeningHours(), loadMeta(), loadProgress(), loadReadElsewhere(), loadRemovedReadElsewhere(), loadHiddenBooks(),
  ]);
  const books: ReviewBook[] = [];
  const parts: ReviewPart[] = [];
  const hiddenHashes = new Set(hidden.map((h) => h.toLowerCase()));
  const seen = new Set<string>();
  const ids = (m: BookMeta, id?: number) => [...new Set([...(m.torrentIds ?? []), ...(id === undefined ? [] : [id])].map(String))];

  for (const t of library) {
    const hash = t.hash?.toLowerCase() ?? '';
    const m = meta[hash] ?? {};
    const p = progress[String(t.id)];
    seen.add(hash);
    const author = displayAuthor(t.name, m);
    const series = bookSeries(t, m);
    const at = hiddenHashes.has(hash) ? undefined : bookFinishedAt(m, p);
    books.push({
      key: hash || String(t.id), title: displayTitle(t.name, m), author, narrator: m.narrator || undefined, cover: m.cover,
      // A series is its books: each counts by itself, the download does not.
      finishedAt: series ? undefined : at, rating: m.rating, torrentIds: ids(m, t.id),
    });
    for (const b of series ? finishedInSeries(series.books, p, at) : []) {
      const id = series!.books.find((x) => x.fileId === b.fileId)!.id;
      if (wasRemoved(removed, id)) continue;
      if (b.finishedAt) books.push({ key: id, title: b.title, author, finishedAt: b.finishedAt, torrentIds: [] });
      else parts.push({ torrentId: String(t.id), title: b.title, author });
    }
  }
  for (const [hash, m] of Object.entries(meta)) {
    if (seen.has(hash)) continue;
    const name = m.torrentName ?? '';
    const title = m.title || (name ? displayTitle(name, m) : '');
    if (!title) continue;
    // Removed from the shelf by the user: its hours still happened, its finish is not shown.
    books.push({
      key: hash, title, author: m.author || (name ? displayAuthor(name, m) : undefined), narrator: m.narrator || undefined, cover: m.cover,
      finishedAt: hiddenHashes.has(hash) ? undefined : bookFinishedAt(m), rating: m.rating, torrentIds: ids(m),
    });
  }
  for (const e of elsewhere) books.push({ key: e.id, title: e.title, author: e.author, cover: e.cover, finishedAt: e.finishedAt, rating: e.rating, torrentIds: [] });
  return yearReview({ year, now, log, estimate, hours, books, parts });
}

/**
 * The places and awards card, from finished books only. Null without a key, when the check did not
 * confirm enough, or when the service fails (that is tried again next time).
 */
export async function loadInside(r: YearReview): Promise<Inside | null> {
  const books = r.finished.map(({ title, author }) => ({ title, author }));
  const aiKey = books.length ? await getAiKey() : null;
  if (!aiKey) return null;
  const key = insideKey(books);
  const saved = (await loadYearInside())[r.year];
  if (saved?.key === key) return saved.inside;
  const inside = await makeInside(books, async (prompt, check) => {
    const { out } = await askJson(aiKey, prompt, undefined, check ? 0 : 0.8, check ? 'medium' : 'low');
    if (!out) throw new Error('unreadable answer');
    return out;
  });
  if (inside) await saveYearInside(r.year, { key, inside });
  return inside;
}

// A book's place is stored under its torrent's id and names the file it is in. Both change when the book comes from
// another debrid service (or is added again), so the place is moved over and pointed at the same chapter. Pure.
import { chapterList, type TBTorrent } from './torbox';

type Place = { fileId: number; chapterIndex: number; chapterCount: number; updated: number };

/** Where a saved place is among the files: by its file, else by its number when the book has as many files. -1 if neither. */
export function placeIndex(fileIds: number[], saved: { fileId: number; chapterIndex?: number; chapterCount?: number }): number {
  const at = fileIds.indexOf(saved.fileId);
  if (at >= 0) return at;
  const i = saved.chapterIndex ?? -1;
  return saved.chapterCount === fileIds.length && Number.isInteger(i) && i >= 0 && i < fileIds.length ? i : -1;
}

/** The progress with every library book's place under its present id, or the same object when nothing had to change. */
export function carryProgress<P extends Place>(books: TBTorrent[], progress: Record<string, P>, idsOf: (hash: string) => number[] | undefined): Record<string, P> {
  const here = new Set(books.map((b) => b.id));
  let out = progress;
  const edit = () => { if (out === progress) out = { ...progress }; return out; };
  for (const b of books) {
    let p = out[b.id];
    if (!p) {
      const old = (idsOf(b.hash?.toLowerCase()) ?? []).filter((id) => !here.has(id) && out[id]);
      if (!old.length) continue;
      p = old.map((id) => out[id]).sort((x, y) => y.updated - x.updated)[0];
      const next = edit();
      next[b.id] = p;
      for (const id of old) delete next[id];
    }
    const ids = chapterList(b).map((f) => f.id);
    const at = ids.includes(p.fileId) ? -1 : placeIndex(ids, p);
    if (at >= 0) edit()[b.id] = { ...p, fileId: ids[at] };
  }
  return out;
}

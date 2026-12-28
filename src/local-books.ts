// Audiobooks that are simply files on this device. Each becomes a library book like any other, so shelves, places,
// ratings and statistics need to know nothing about them; only what plays (`uri`) differs. Here is what is worked out
// from names and sizes: which files make a book, what it is called and how it is recognised again. Pure
// (test/local-books.test.ts); picking, storing and playing are in ./local-books-source.
import { isPersonName } from './book-name';
import { idFromHash, shaText } from './debrid/common';
import { AUDIO_EXT, type TBTorrent } from './torbox';

/** An audio file as it was found: `path` is from the picked folder down, without that folder's own name. */
export type FoundFile = { path: string; size: number; uri: string };
export type LocalFile = { id: number; name: string; size: number; uri: string };
export type LocalBook = { hash: string; name: string; added: number; files: LocalFile[] };

const natural = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
const last = (path: string) => path.slice(path.lastIndexOf('/') + 1);
const dirOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')));
const bare = (path: string) => last(path).replace(AUDIO_EXT, '');

/** "CD 1", "Disc 02", "Part 3" or just "1": a piece of the book in the folder above. "1984" is a book. */
const isDisc = (dir: string) => /^(?:(?:cd|dis[ck]|part|pt|side)[\s._-]*\d{1,3}|\d{1,2})$/i.test(dir);
/** The same words around the numbers: "Dune 01", "Dune 02". */
const alike = (names: string[]) => new Set(names.map((n) => n.toLowerCase().replace(/[\d\W_]+/g, ''))).size === 1;
const WHOLE_BOOK_BYTES = 100 * 1024 * 1024;

/** Whether the files of one folder are a book each. `shelf`: the folder has books in folders of their own too. */
function eachABook(files: FoundFile[], shelf: boolean): boolean {
  if (files.length < 2) return false;
  const names = files.map((f) => bare(f.path));
  if (alike(names)) return false;
  if (!shelf && !files.every((f) => /\.m4b$/i.test(f.path))) return false;
  // Numbered files are chapters, unless each is as big as a whole book.
  const numbered = names.every((n) => /^\W*\d/.test(n));
  return !numbered || files.reduce((n, f) => n + f.size, 0) / files.length > WHOLE_BOOK_BYTES;
}

function makeBook(name: string, files: FoundFile[], inside: string, added: number): LocalBook {
  const cut = inside ? inside.length + 1 : 0;
  const sorted = [...files].sort((a, b) => natural(a.path, b.path));
  // From names and sizes, so the same files are the same book wherever they are, on another device too.
  const hash = shaText(`local\n${sorted.map((f) => `${f.path.slice(cut)}|${f.size}`).join('\n')}`);
  return { hash, name, added, files: sorted.map((f, i) => ({ id: i + 1, name: `${name.replace(/\//g, ' ')}/${f.path.slice(cut)}`, size: f.size, uri: f.uri })) };
}

/** The books among the files of a picked folder called `root`, or among files picked one by one (`root` is empty). */
export function groupBooks(found: FoundFile[], root: string, added: number): LocalBook[] {
  const folders = new Map<string, FoundFile[]>();
  for (const f of found) {
    if (!AUDIO_EXT.test(f.path) || last(f.path).startsWith('.')) continue;
    let dir = dirOf(f.path);
    while (dir && isDisc(last(dir))) dir = dirOf(dir);
    folders.set(dir, [...(folders.get(dir) ?? []), f]);
  }
  const books: LocalBook[] = [];
  for (const [dir, files] of [...folders].sort(([a], [b]) => natural(a, b))) {
    const shelf = [...folders.keys()].some((d) => d !== dir && (dir === '' || d.startsWith(`${dir}/`)));
    const folder = dir ? last(dir) : root;
    // "Frank Herbert/Dune": the folder above a book is often its author.
    const by = (author: string, title: string) =>
      (isPersonName(author) && !title.toLowerCase().includes(author.toLowerCase()) ? `${author} - ${title}` : title);
    if (eachABook(files, shelf)) {
      for (const f of files) books.push(makeBook(by(folder, bare(f.path)), [f], dirOf(f.path), added));
    } else {
      const ownName = files.length === 1 && (!dir || shelf || isPersonName(folder));
      const name = ownName ? by(folder, bare(files[0].path)) : folder ? by(last(dirOf(dir)), folder) : commonName(files);
      books.push(makeBook(name, files, dir, added));
    }
  }
  return books;
}

/** What files picked one by one share at the start of their names: "Dune 01", "Dune 02" are "Dune". */
function commonName(files: FoundFile[]): string {
  const names = files.map((f) => bare(f.path));
  let n = 0;
  while (n < names[0].length && names.every((x) => x[n] === names[0][n])) n++;
  return names[0].slice(0, n).replace(/[\s\d._([-]+$/, '') || names[0].replace(/^[\d\W_]+/, '') || names[0];
}

/**
 * The stored books with what was found now. A book whose folder got or lost a file stays the same book: it keeps its
 * hash, so its place and rating, and every file still there keeps its number. Answers only the records to write.
 */
export function mergeFound(known: LocalBook[], found: LocalBook[]): LocalBook[] {
  const out: LocalBook[] = [];
  // Each stored book goes to one that was found: a folder split in two must not end up as twice the same book.
  const taken = new Set(known.filter((k) => found.some((f) => f.hash === k.hash)).map((k) => k.hash));
  for (const f of found) {
    const uris = new Set(f.files.map((x) => x.uri));
    const had = known.find((k) => k.hash === f.hash) ?? known.find((k) => !taken.has(k.hash) && k.files.some((x) => uris.has(x.uri)));
    if (!had) { out.push(f); continue; }
    taken.add(had.hash);
    let next = Math.max(0, ...had.files.map((x) => x.id));
    const files = f.files.map((x) => {
      const old = had.files.find((o) => o.uri === x.uri) ?? had.files.find((o) => last(o.name) === last(x.name) && o.size === x.size);
      return { ...x, id: old?.id ?? ++next };
    });
    const merged = { ...had, files };
    if (JSON.stringify(merged) !== JSON.stringify(had)) out.push(merged);
  }
  return out;
}

/** The library's record of it. */
export const localTorrent = (b: LocalBook): TBTorrent => ({
  id: idFromHash(b.hash), hash: b.hash, name: b.name, size: b.files.reduce((n, f) => n + f.size, 0), created_at: new Date(b.added).toISOString(),
  download_finished: true, download_present: true, download_state: 'local', progress: 1, local: true,
  files: b.files.map(({ id, name, size }) => ({ id, name, size })),
});

export const isLocalBook = (b: unknown): b is LocalBook => {
  const x = b as LocalBook | null;
  return !!x && /^[0-9a-f]{40}$/.test(x.hash) && typeof x.name === 'string' && Number.isFinite(x.added) && Array.isArray(x.files)
    && x.files.length > 0 && x.files.every((f) => Number.isInteger(f?.id) && typeof f.name === 'string' && typeof f.uri === 'string');
};

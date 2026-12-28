// Audiobooks from this device: picking them, remembering them and finding the file to play. The files stay where they
// are and are only ever read: Earmark keeps a list. On Android the system's own picker gives lasting access to what was
// picked; on the desktop the window's main process does (desktop/local-files.js), as the page itself can't read files.
import { Platform } from 'react-native';
import { Directory, File } from 'expo-file-system';
import { isTV } from './layout';
import { groupBooks, isLocalBook, localTorrent, mergeFound, type FoundFile, type LocalBook } from './local-books';
import { loadLocalFolders, loadLocalRemoved, localBookStore, saveLocalFolders, saveLocalRemoved } from './storage';
import { AUDIO_EXT, type TBTorrent } from './torbox';

type Picked = { root: string; name: string; files: FoundFile[] };
type Bridge = { pick(kind: 'folder' | 'files'): Promise<Picked | null>; scan(root: string): Promise<Picked> };
const bridge = (): Bridge | undefined => (globalThis as any).earmarkDesktop?.local;

/** Whether this device has a way to pick files. A TV has none that a remote can use. */
export const canAddLocal = (): boolean => (Platform.OS === 'web' ? !!bridge() : !isTV);

let books = new Map<string, LocalBook>();
let shown: TBTorrent[] = [];
let loading: Promise<void> | null = null;
const listeners = new Set<(b: TBTorrent[]) => void>();

function show(next: Map<string, LocalBook>) {
  books = next;
  shown = [...next.values()].map(localTorrent);
  listeners.forEach((l) => l(shown));
}
const ready = () => (loading ??= localBookStore.all().then((all) => {
  show(new Map(Object.values(all).filter(isLocalBook).map((b) => [b.hash, b])));
}).catch((e) => { loading = null; throw e; }));

export async function localBooks(): Promise<TBTorrent[]> { await ready(); return shown; }
export function onLocalBooks(fn: (b: TBTorrent[]) => void): () => void { listeners.add(fn); return () => { listeners.delete(fn); }; }

/** The address the player opens, or null when it is not a book from this device. */
export const localBookUri = (hash: string | undefined, fileId: number): string | null =>
  books.get(hash?.toLowerCase() ?? '')?.files.find((f) => f.id === fileId)?.uri ?? null;

const MAX_DEPTH = 6;
/** Every audio file below a folder. Reading one takes a moment on Android, so the app gets a turn between two. */
async function listFolder(root: Directory): Promise<FoundFile[]> {
  const out: FoundFile[] = [];
  const walk = async (dir: Directory, at: string, depth: number): Promise<void> => {
    await new Promise((r) => setTimeout(r, 0));
    for (const e of dir.list()) {
      if (e.name.startsWith('.')) continue;
      if (e instanceof Directory) { if (depth < MAX_DEPTH) await walk(e, `${at}${e.name}/`, depth + 1); }
      else if (AUDIO_EXT.test(e.name)) out.push({ path: `${at}${e.name}`, size: e.size ?? 0, uri: e.uri });
    }
  };
  await walk(root, '', 0);
  return out;
}

const cancelled = (e: any) => /cancel/i.test(`${e?.code} ${e?.message}`);

async function pick(kind: 'folder' | 'files'): Promise<Picked | null> {
  const desktop = bridge();
  if (desktop) return desktop.pick(kind);
  try {
    if (kind === 'folder') {
      const dir = await Directory.pickDirectoryAsync();
      return { root: dir.uri, name: dir.name, files: await listFolder(dir) };
    }
    const res = await File.pickFileAsync({ multipleFiles: true, mimeTypes: ['audio/*', 'application/octet-stream'] });
    if (res.canceled) return null;
    return { root: '', name: '', files: res.result.map((f) => ({ path: f.name, size: f.size ?? 0, uri: f.uri })) };
  } catch (e) {
    if (cancelled(e)) return null;
    throw e;
  }
}

async function store(found: LocalBook[]): Promise<void> {
  const changed = mergeFound([...books.values()], found);
  if (!changed.length) return;
  for (const b of changed) await localBookStore.set(b.hash, b);
  show(new Map([...books, ...changed.map((b) => [b.hash, b] as const)]));
}

/** Asks for a folder or files and adds the books in them. Null when nothing was picked, else the number of new ones. */
export async function addLocal(kind: 'folder' | 'files'): Promise<{ added: number; found: number } | null> {
  await ready();
  const p = await pick(kind);
  if (!p) return null;
  const found = groupBooks(p.files, p.name, Date.now());
  if (!found.length) return { added: 0, found: 0 };
  // Picked on purpose, so one that was removed before comes back.
  const again = new Set(found.map((b) => b.hash));
  await saveLocalRemoved((all) => all.filter((h) => !again.has(h)));
  const before = books.size;
  await store(found);
  if (p.root) await saveLocalFolders((all) => [...all.filter((f) => f !== p.root), p.root]);
  return { added: books.size - before, found: found.length };
}

let scanning: Promise<void> | null = null;
/** Looks for new books in the folders picked before. One that can't be read now (a card taken out) changes nothing. */
export const rescanLocal = (): Promise<void> => (scanning ??= (async () => {
  await ready();
  for (const root of await loadLocalFolders()) {
    try {
      const desktop = bridge();
      const dir = desktop ? null : new Directory(root);
      const p = desktop ? await desktop.scan(root) : { name: dir!.name, files: await listFolder(dir!) };
      const removed = new Set(await loadLocalRemoved()); // only now: one may have been taken off during the look
      await store(groupBooks(p.files, p.name, Date.now()).filter((b) => !removed.has(b.hash)));
    } catch (e) { console.warn('Could not look in a folder:', e); }
  }
})().finally(() => { scanning = null; }));

/** Takes a book off the list. Its files are left alone, and its place is kept for when it is added again. */
export async function removeLocal(hash: string): Promise<void> {
  await ready();
  const key = hash.toLowerCase();
  await saveLocalRemoved((all) => [...all.filter((h) => h !== key), key]);
  await localBookStore.remove(key);
  const next = new Map(books);
  next.delete(key);
  show(next);
}

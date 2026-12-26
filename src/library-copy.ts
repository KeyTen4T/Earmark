// The last library list, kept so the shelves are there at once when the app starts, while the real list is on its way.
// Pure: storage.ts keeps the text.
import { isAudio, type TBFile, type TBTorrent } from './torbox';

/** Android keeps the app's small data in one database with a limit; a library too big to fit beside it is not kept. */
const MAX_CHARS = 800_000;

const packFile = ({ id, name, short_name, size, mimetype }: TBFile): TBFile => ({
  id, name, size,
  ...(short_name && short_name !== name.split('/').pop() ? { short_name } : {}),
  ...(mimetype && !isAudio({ id, name, size }) ? { mimetype } : {}),
});

/** The list as text, or null when it is too big to keep. */
export function packLibrary(books: TBTorrent[]): string | null {
  const text = JSON.stringify(books.map((b) => ({
    id: b.id, name: b.name, hash: b.hash, size: b.size, created_at: b.created_at, download_state: b.download_state,
    download_finished: b.download_finished, download_present: b.download_present, progress: b.progress, files: b.files && b.files.map(packFile),
  })));
  return text.length <= MAX_CHARS ? text : null;
}

export function unpackLibrary(text: string | null): TBTorrent[] {
  try {
    const v = JSON.parse(text ?? '[]');
    return Array.isArray(v) ? v.filter((b) => typeof b?.id === 'number' && typeof b.name === 'string' && typeof b.hash === 'string' && (b.files === null || Array.isArray(b.files))) : [];
  } catch { return []; }
}

/** `next`, or `prev` itself when they say the same, so what is on screen is not drawn again for nothing. */
export const keepSame = <V>(prev: V, next: V): V => (prev === next || JSON.stringify(prev) === JSON.stringify(next) ? prev : next);

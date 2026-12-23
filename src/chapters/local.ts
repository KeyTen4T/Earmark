// The same chapter reading as ./fetch, for a file already downloaded to the phone.
import { File, FileMode } from 'expo-file-system';
import { blockCached, readEmbeddedChapters, type EmbeddedChapter } from './embedded';

export async function readLocalChapters(uri: string): Promise<EmbeddedChapter[] | null> {
  const handle = new File(uri).open(FileMode.ReadOnly);
  try {
    const size = handle.size ?? 0;
    if (!(size > 0)) return null;
    return await readEmbeddedChapters(blockCached(async (start, end) => {
      handle.offset = start;
      return handle.readBytes(Math.min(end, size - 1) - start + 1);
    }, size), size);
  } finally { handle.close(); }
}

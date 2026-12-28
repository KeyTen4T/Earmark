// Sends a book's EPUB to the e-reader: the read-along server fetches it from TorBox and holds it, and a note in the gist
// tells the KOReader plugin where. The reader gets neither the TorBox key nor the server's token, only a code for that one
// book; the server deletes the file once the reader has all of it, or after a week.
import type { TBTorrent } from '../torbox';
import { displayAuthor, displayTitle } from '../book-name';
import { findEpubs, type Epub } from '../save-files';
import { createPickup, dropPickup } from '../readalong/server';
import { loadKindleGist, type BookMeta } from '../storage';
import { getSyncToken } from '../sync';
import { readFiles, writeFile } from '../sync/github';
import { BOOKS, withWaiting } from './format';

/** The EPUB to send. One that isn't `sure` should be shown to the user first. */
export async function epubToSend(book: TBTorrent, meta: BookMeta): Promise<Epub> {
  const [first] = await findEpubs(book, displayTitle(book.name, meta), displayAuthor(book.name, meta));
  if (!first) throw new Error('No EPUB of this book found. Make a read-along of it first.');
  return first;
}

export async function sendToKindle(book: TBTorrent, meta: BookMeta, epub: Epub): Promise<void> {
  const token = getSyncToken(), gist = await loadKindleGist();
  if (!token || !gist) throw new Error('Turn on “Kindle with KOReader” in Settings first.');
  const pickup = await createPickup(epub);
  try {
    const files = await readFiles(token, gist);
    await writeFile(token, gist, BOOKS, withWaiting(files[BOOKS], book.hash.toLowerCase(), {
      ...pickup, title: displayTitle(book.name, meta), author: displayAuthor(book.name, meta),
    }, Date.now()));
  } catch (e) {
    void dropPickup(pickup); // the reader will never hear of it
    throw e;
  }
}

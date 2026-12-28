// The shape of the Downloads page: what is still going, then what is done, biggest first. Pure, so it can be tested.
import type { BookStatus, DownloadBook, Downloads } from './state';

const RANK: Record<BookStatus, number> = { downloading: 0, queued: 1, paused: 2, failed: 3, complete: 4 };

const bookBytes = (book: DownloadBook) => book.files.reduce((n, f) => n + f.size, 0);

export function downloadRows(downloads: Downloads): DownloadBook[] {
  return Object.values(downloads).sort((a, b) => {
    const rank = RANK[a.status] - RANK[b.status];
    if (rank) return rank;
    if (a.status === 'complete' && b.status === 'complete') {
      return bookBytes(b) - bookBytes(a) || a.added - b.added;
    }
    return a.added - b.added || a.id - b.id;
  });
}

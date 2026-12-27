// How far a read-along build has got, in the words and numbers the build sheet and the reader show.
//
// Pure: no react-native/expo imports, so it runs under the Node test runner.

import { jobActive, type ReadalongJobState } from './job';
import type { ServerJob } from './server';

/** Map a server job to the shared progress vocabulary. `now` is the title of the book being built while this one waits. */
export function serverState(job: ServerJob, now?: string | null): ReadalongJobState {
  switch (job.status) {
    case 'queued': {
      const place = job.position > 1 ? `Queued on the server (position ${job.position})` : 'Queued on the server';
      return { status: 'preparing', message: now ? `${place}. Now building “${now}”.` : `${place}…` };
    }
    case 'running':
      return { status: 'preparing', message: 'Starting on the server…' };
    case 'downloading':
      return { status: 'downloading', bytes: job.bytes, total: job.bytesTotal };
    case 'building':
      return { status: 'building', done: job.done, total: job.total };
    case 'done':
      return { status: 'done', matched: job.matched, total: job.total };
    case 'failed':
      return { status: 'error', message: job.error || 'The read-along build failed on the server.' };
    case 'cancelled':
      return { status: 'cancelled' };
  }
}

/** The reader's progress line. `value` (0 to 1) is null when there is nothing to measure yet. */
export type BuildProgress = { label: string; value: number | null };

/** What the reader shows for a build, or null when none is running. */
export function buildProgress(state: ReadalongJobState): BuildProgress | null {
  if (!jobActive(state)) return null;
  const share = (n: number, total: number) => (total > 0 ? Math.max(0, Math.min(1, n / total)) : null);
  if (state.status === 'building') return { label: 'Building the read-along', value: share(state.done, state.total) };
  if (state.status === 'downloading') return { label: 'Downloading the audio to build from', value: share(state.bytes, state.total) };
  return { label: state.status === 'preparing' ? state.message : '', value: null };
}

/** Rounded down, so it never says 100% while there is work left. */
export const progressPercent = (value: number): string => `${Math.floor(value * 100 + 1e-9)}%`;

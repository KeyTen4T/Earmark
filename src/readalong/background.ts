// App-level handling of read-along jobs submitted to the server. The sheet submits a job and
// remembers it in storage; this module checks the remembered jobs when the app starts, returns to
// the foreground, or opens a book. When one is `done`, its record is saved locally (the safeguard
// against the sync gist being overwritten) and the pending entry is cleared.
//
// Not imported by the Node tests (it touches storage and the toast UI); the pure decisions live in
// pending.ts.

import { getJob, getJobPartial, jobRunning, ServerError, type ServerJob } from './server';
import { buildingNow, clearPending, pendingFor, pendingOutcome, partialShouldFetch } from './pending';
import { loadPendingJobs, changePendingJobs, clearReadalongPartial, saveReadalong, saveReadalongPartial, loadMeta } from '../storage';
import type { ReadalongRecord } from './anchors';
import { notifyPartial } from './partials';
import { toast } from '../components/ui';

/** Errors from finished-but-failed jobs, kept in memory so the sheet can show them after the
 * pending entry has been cleared. */
const lastErrors = new Map<string, string>();

export const pendingError = (hash: string): string => lastErrors.get(hash.toLowerCase()) ?? '';
export const clearPendingError = (hash: string): void => { lastErrors.delete(hash.toLowerCase()); };

/** Jobs known to have ended, so a waiting book doesn't ask for them (and their whole record) again and again. */
const ended = new Set<string>();

/** The title of the book the server is building while `job` waits its turn. Null when it isn't waiting, or that book was sent by another device. */
export async function titleBuildingNow(job: ServerJob): Promise<string | null> {
  if (job.status !== 'queued') return null;
  const all = await loadPendingJobs();
  const hash = await buildingNow(all, job.id, async (id) => {
    if (ended.has(id)) return null;
    try {
      const { status } = await getJob(id);
      if (!jobRunning(status)) ended.add(id);
      return status;
    } catch (e) {
      if (e instanceof ServerError && e.status === 404) ended.add(id);
      return null;
    }
  });
  return hash ? all[hash].title ?? (await loadMeta())[hash]?.title ?? null : null;
}

/** Fetch one pending job, act on how it ended, and forget it when nothing more is coming. */
async function processOne(hash: string, jobId: string): Promise<void> {
  const forget = () => changePendingJobs((all) => clearPending(all, hash, jobId));
  let job: ServerJob;
  try {
    job = await getJob(jobId);
  } catch (e) {
    // A 404 means the server forgot the job; anything else (offline, bad token) is retried later.
    if (e instanceof ServerError && e.status === 404) await forget();
    return;
  }
  // Cancelled, or replaced by another build, while the server was being asked.
  if (pendingFor(await loadPendingJobs(), hash)?.jobId !== jobId) return;

  const outcome = pendingOutcome(job);
  if (outcome.kind === 'pending') return;
  if (outcome.kind === 'done') {
    await saveReadalong(hash, outcome.record);
    lastErrors.delete(hash);
    toast(`Read-along ready: ${job.matched} of ${job.total} clips matched`);
  } else {
    await clearReadalongPartial(hash);
    if (outcome.kind === 'failed') lastErrors.set(hash, outcome.message);
    else lastErrors.delete(hash);
  }
  await forget();
}

/** Check every remembered job once. Called when the app starts and returns to the foreground. */
export async function reconcilePendingJobs(): Promise<void> {
  for (const [hash, { jobId }] of Object.entries(await loadPendingJobs())) {
    try { await processOne(hash, jobId); } catch (e) { console.warn('Could not check on a read-along', e); } // the others still get their turn
  }
}

/** Check the remembered job for one book. Called when the player opens a book. */
export async function checkPendingForBook(hash: string): Promise<void> {
  const entry = pendingFor(await loadPendingJobs(), hash);
  if (entry) await processOne(hash.toLowerCase(), entry.jobId);
}

/**
 * One tick of the partial poll for a book: fetch and store a fresh partial when the server has
 * advanced past the last one we saved. Returns whether to keep polling and the `partialDone` now
 * recorded (so the caller can chain the next timeout), plus the job itself for the progress bar
 * (absent when there is none or the server could not be reached). Never throws; offline/error just retries on
 * the next tick.
 */
export async function checkPartialForBook(
  hash: string,
  lastPartialDone: number,
  onPartial?: (record: ReadalongRecord) => void,
): Promise<{ hadJob: boolean; running: boolean; partialDone: number; job?: ServerJob }> {
  const key = hash.toLowerCase();
  const all = await loadPendingJobs();
  const entry = all[key];
  if (!entry) return { hadJob: false, running: false, partialDone: lastPartialDone };

  let job: ServerJob;
  try {
    job = await getJob(entry.jobId);
  } catch {
    return { hadJob: true, running: true, partialDone: lastPartialDone }; // offline: retry next tick
  }
  if (!partialShouldFetch(job, lastPartialDone)) {
    return { hadJob: true, running: jobRunning(job.status), partialDone: lastPartialDone, job };
  }

  let partial;
  try {
    partial = await getJobPartial(entry.jobId);
  } catch {
    return { hadJob: true, running: true, partialDone: lastPartialDone, job };
  }
  if (!partial) return { hadJob: true, running: jobRunning(job.status), partialDone: lastPartialDone, job };

  if (!await saveReadalongPartial(key, partial, entry.jobId)) return { hadJob: false, running: false, partialDone: lastPartialDone };
  notifyPartial(key, partial);
  onPartial?.(partial);
  return { hadJob: true, running: jobRunning(job.status), partialDone: job.partialDone, job };
}

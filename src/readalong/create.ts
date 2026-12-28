// The read-along creation flow, as plain async functions the sheet calls:
//   findEpubCandidates -> (confirm) -> ensureEpubInTorbox -> buildReadalong
// `runReadalong` wires the first two and the build together and keeps job.ts updated.
//
// This module talks to storage/TorBox so it is not imported by the Node tests; its pure pieces
// (candidate search/ranking, scope, job state) live in ebookSearch.ts, scope.ts and job.ts.

import {
  searchServers, rankCandidates, finalLink, siteOf,
  type EbookCandidate,
} from './ebookSearch';
import type { EbookServer } from './ebook-servers';
import { isReady, isStuck, type TBTorrent, type TBFile } from '../torbox';
import { parseEpub, paragraphsSha1 } from './epub';
import { fromAnchorsJson, type ReadalongRecord } from './anchors';
import { readalongBridge, type ReadalongAnchorsJson, type ReadalongEvent } from './desktop';
import { cleanName, largestEpub } from './scope';
import { prettyName } from '../theme';
import { clearReadalongPartial, getApiKey, loadActiveEbookServers, saveReadalong, saveReadalongPartial, changePendingJobs, type BookMeta } from '../storage';
import { fetchEpubBytes } from './source';
import { cancelJob, submitJob } from './server';
import { addPending } from './pending';
import { notifyPartial } from './partials';
import * as job from './job';
import { addMagnet, addWebDownload, canAddLinks, checkCached, debridName, debridSite, getStreamUrl, listTorrents, listWebDownloads } from '../debrid';

const EPUB_POLL_MS = 3_000;
const EPUB_WAIT_MS = 3 * 60 * 1000;
/** Fewer blocks than this and the tool has too little text to align reliably. */
export const MIN_PARAGRAPHS = 20;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const errorMessage = (e: unknown) => (e instanceof Error ? e.message : String(e ?? 'Something went wrong'));

// Each run takes a number; cancelling (or starting another run) moves it on. The steps before the
// build itself (waiting for TorBox, downloading and reading the EPUB) have nothing to kill, so they
// check between steps and stop there instead of carrying on and writing over the cancelled state.
let currentRun = 0;
const stopIfCancelled = (run: number) => { if (run !== currentRun) throw new Error('cancelled'); };

async function requireKey(): Promise<string> {
  const token = await getApiKey();
  if (!token) throw new Error(`Add your ${debridName()} API key in Settings first.`);
  return token;
}

/** The EPUB servers switched on in Settings; the search can't run without one. */
async function requireServers(): Promise<EbookServer[]> {
  const servers = await loadActiveEbookServers();
  if (!servers.length) throw new Error('Add an EPUB server, or switch one on, in Settings → Advanced first.');
  return servers;
}

/** What a search found, and the names of the servers that didn't answer. */
export type EpubFinds = { candidates: EbookCandidate[]; failed: string[] };

/**
 * The title/author to search with. For a single-file scope `file` is the playing audio file, so the
 * title comes from its cleaned name (a series torrent's each file is a whole book). Otherwise the
 * stored title wins, falling back to the cleaned torrent name.
 */
export function searchTerms(book: TBTorrent, meta: BookMeta = {}, file?: TBFile): { title: string; author: string } {
  const metaTitle = (meta.title ?? '').trim();
  const metaAuthor = (meta.author ?? '').trim();
  if (file) {
    const fromFile = cleanName(file.name, metaAuthor);
    return {
      title: fromFile.title || metaTitle || cleanName(book.name, metaAuthor).title || prettyName(book.name),
      author: metaAuthor || fromFile.author,
    };
  }
  if (metaTitle) return { title: metaTitle, author: metaAuthor };
  const fromBook = cleanName(book.name, metaAuthor);
  return { title: fromBook.title || prettyName(book.name), author: metaAuthor || fromBook.author };
}

/** Runs the search and floats TorBox-cached EPUBs to the top. */
async function candidatesFor(servers: EbookServer[], title: string, author: string, token: string): Promise<EpubFinds> {
  const { results, failed } = await searchServers(servers, title, author);
  const epubs = results.filter((r) => !r.direct || canAddLinks(token));
  const hashes = [...new Set(epubs.map((r) => r.infoHash).filter((h): h is string => !!h))];
  const [cached, mine] = await Promise.all([
    hashes.length ? checkCached(token, hashes) : Promise.resolve(new Set<string>()),
    listTorrents(token).then((all) => new Set(all.map((t) => t.hash?.toLowerCase()).filter(Boolean))).catch(() => new Set<string>()),
  ]);
  const candidates = rankCandidates(epubs, cached).map((c) => ({ ...c, inAccount: !!c.infoHash && mine.has(c.infoHash.toLowerCase()) }));
  return { candidates, failed };
}

/** EPUB candidates for a book, cached first. Pass `file` when the scope is a single audio file. */
export async function findEpubCandidates(book: TBTorrent, meta: BookMeta = {}, file?: TBFile): Promise<EpubFinds> {
  const [token, servers] = await Promise.all([requireKey(), requireServers()]);
  const { title, author } = searchTerms(book, meta, file);
  return candidatesFor(servers, title, author, token);
}

/** Re-runs the EPUB search from the sheet's search box (the author is kept from the book). */
export async function searchEpubCandidates(title: string, author: string): Promise<EpubFinds> {
  const [token, servers] = await Promise.all([requireKey(), requireServers()]);
  return candidatesFor(servers, title.trim(), author.trim(), token);
}

function findTorrent(all: TBTorrent[], hash?: string, id?: number): TBTorrent | undefined {
  return all.find((t) =>
    (hash != null && t.hash?.toLowerCase() === hash) || (id != null && t.id === id));
}

/**
 * Makes sure the candidate's torrent is in the user's TorBox and finished, then returns it and its
 * largest `.epub`. Reuses an existing torrent with the same hash rather than adding a second copy;
 * otherwise adds the magnet (only ever after the sheet's confirm). Polls for up to three minutes.
 *
 * Uses the unfiltered `listTorrents` rather than `listBooks`: an EPUB-only torrent does not look
 * like an audiobook, so the library filter would hide it as soon as it finished.
 */
export async function ensureEpubInTorbox(
  candidate: EbookCandidate,
  check: () => void = () => {},
  say: (text: string) => void = (text) => job.preparing(text),
): Promise<{ torrent: TBTorrent; file: TBFile; added: boolean }> {
  if (candidate.direct) return ensureDirectEpub(candidate.title, candidate.direct, check, say);
  const token = await requireKey();
  let hash = candidate.infoHash?.toLowerCase();
  say(`Checking your ${debridName()}…`);

  let all = await listTorrents(token);
  check();
  let torrent = findTorrent(all, hash);
  let added = false;
  let addedId: number | undefined;

  if (!torrent) {
    if (!candidate.magnet) throw new Error(`That result has no magnet, so it can’t be added to ${debridName()}.`);
    say(`Adding “${candidate.title}” to your ${debridName()}…`);
    const res = await addMagnet(token, candidate.magnet, candidate.title);
    added = true;
    addedId = res?.torrent_id;
    if (res?.hash) hash = res.hash.toLowerCase();
    check();
  } else if (!hash && torrent.hash) {
    hash = torrent.hash.toLowerCase();
  }

  const deadline = Date.now() + EPUB_WAIT_MS;
  for (;;) {
    if (!torrent) {
      all = await listTorrents(token);
      check();
      torrent = findTorrent(all, hash, addedId);
    }
    const file = torrent?.files ? largestEpub(torrent.files) : null;
    if (torrent && isReady(torrent) && file) return { torrent, file, added };
    if (Date.now() >= deadline) break;
    say(torrent ? `Waiting for ${debridName()} to finish the EPUB…` : `Waiting for ${debridName()} to add the EPUB…`);
    await sleep(EPUB_POLL_MS);
    check();
    if (torrent) {
      all = await listTorrents(token);
      check();
      torrent = findTorrent(all, hash, addedId) ?? torrent;
    }
  }
  throw new Error(`${debridName()} didn’t finish the EPUB in three minutes. Check ${debridSite()}, then try again.`);
}

/** The same for an EPUB that is a plain file on a site: TorBox downloads it from there, so every device can get it. */
async function ensureDirectEpub(
  title: string, direct: string, check: () => void, say: (text: string) => void,
): Promise<{ torrent: TBTorrent; file: TBFile; added: boolean }> {
  const token = await requireKey();
  if (!canAddLinks(token)) throw new Error(`${debridName()} can’t fetch direct downloads for Earmark. Try a torrent instead.`);
  const site = siteOf(direct);
  say(`Checking your ${debridName()}…`);
  const link = await finalLink(direct);
  check();
  let item: TBTorrent | undefined = (await listWebDownloads(token))
    .find((w) => !isStuck(w) && !!w.original_url && [link, direct].includes(w.original_url));
  check();
  const added = !item;
  let id = item?.id;
  let hash = item?.hash?.toLowerCase();
  if (!item) {
    say(`Asking ${debridName()} to download “${title}” from ${site}…`);
    ({ id, hash } = await addWebDownload(token, link, title));
    check();
  }
  const deadline = Date.now() + EPUB_WAIT_MS;
  for (;;) {
    if (item) {
      const file = item.files ? largestEpub(item.files) : null;
      if (isReady(item) && file) return { torrent: item, file, added };
      if (isReady(item) && item.files?.length) throw new Error(`What ${site} sent isn’t an EPUB. Try another result.`);
      if (isStuck(item)) throw new Error(`${debridName()} couldn’t download that file from ${site}. Try another result.`);
    }
    if (Date.now() >= deadline) break;
    say(`Waiting for ${debridName()} to download the EPUB from ${site}…`);
    await sleep(EPUB_POLL_MS);
    check();
    item = (await listWebDownloads(token)).find((w) => (id != null ? w.id === id : !!hash && w.hash?.toLowerCase() === hash));
    check();
  }
  throw new Error(`${debridName()} didn’t finish the EPUB in three minutes. Check ${debridSite()}, then try again.`);
}

/**
 * Downloads the EPUB into the desktop app, parses it, runs the Python tool and saves the resulting
 * anchors record. Drives job.ts (via the bridge's events) throughout. Cancelling through
 * `cancelBuild` makes `bridge.run` reject with "cancelled".
 */
export async function buildReadalong(
  book: TBTorrent,
  fileIds: number[],
  epubTorrent: TBTorrent,
  epubFile: TBFile,
  start?: { fileId: number; seconds: number },
  check: () => void = () => {},
): Promise<ReadalongRecord> {
  const bridge = readalongBridge();
  if (!bridge) throw new Error('Read-along is only available in the desktop app.');
  const token = await requireKey();
  check();

  job.preparing('Downloading the EPUB…');
  const url = await getStreamUrl(token, epubTorrent.id, epubFile.id);
  const bytes = await bridge.fetchEpub(url, book.hash);
  check();

  job.preparing('Reading the EPUB…');
  const { title, paragraphs } = parseEpub(bytes);
  if (paragraphs.length < MIN_PARAGRAPHS) {
    throw new Error(`That EPUB only has ${paragraphs.length} paragraphs — too little text to align. Try another result.`);
  }

  job.preparing('Preparing the audiobook…');
  const epubHash = epubTorrent.hash.toLowerCase();
  // The tool's `partial` events arrive as parsed anchors.json; fold each into a device-local partial
  // so the player picks it up while the build is still running.
  const live = () => { try { check(); return true; } catch { return false; } };
  // "Done" is only said once the record is saved: the sheet reads it at that moment.
  let done: ReadalongEvent | null = null;
  const off = bridge.onEvent((ev) => {
    if (!live()) return; // the tool's last words after a cancel
    if (ev.event === 'done') { done = ev; return; }
    job.applyJobEvent(ev);
    if (ev.event === 'partial' && ev.json) {
      const record = fromAnchorsJson(ev.json, { hash: epubHash, fileId: epubFile.id });
      saveReadalongPartial(book.hash, record).catch(() => {});
      notifyPartial(book.hash.toLowerCase(), record);
    }
  });
  let anchors: ReadalongAnchorsJson;
  try {
    anchors = await bridge.run({ hash: book.hash, fileIds, title, paragraphs, ...(start ? { start } : {}) });
  } finally {
    off();
  }
  check();

  // The record points at the EPUB torrent (not the audiobook) so the phone can fetch the same file.
  const record = fromAnchorsJson(anchors, { hash: epubHash, fileId: epubFile.id });
  await saveReadalong(book.hash, record);
  if (done && live()) job.applyJobEvent(done);
  return record;
}

/**
 * The server build, after the user has confirmed a candidate: make sure the EPUB is in TorBox,
 * download it on this device (reusing the phone's EPUB downloader or the desktop bridge), split it
 * into paragraphs, POST the job and remember it. Returns the server job id. Resets the shared job
 * and records any failure there so the sheet can show it.
 */
export async function submitServerBuild(
  book: TBTorrent,
  fileIds: number[],
  candidate: EbookCandidate,
  title: string,
  start?: { fileId: number; seconds: number },
): Promise<string> {
  const run = ++currentRun;
  const check = () => stopIfCancelled(run);
  job.resetJob(book.hash, title);
  try {
    const { torrent, file } = await ensureEpubInTorbox(candidate, check);

    job.preparing('Downloading the EPUB…');
    const bytes = await fetchEpubBytes(torrent, file, book.hash, () => { if (run === currentRun) job.preparing('Downloading the EPUB…'); });
    check();

    job.preparing('Reading the EPUB…');
    const { title: epubTitle, paragraphs } = parseEpub(bytes);
    if (paragraphs.length < MIN_PARAGRAPHS) {
      throw new Error(`That EPUB only has ${paragraphs.length} paragraphs — too little text to align. Try another result.`);
    }

    job.preparing('Sending to the read-along server…');
    const summary = await submitJob({
      audioHash: book.hash,
      fileIds,
      epub: { hash: torrent.hash.toLowerCase(), fileId: file.id, title: epubTitle },
      paragraphs,
      paragraphsSha1: paragraphsSha1(paragraphs),
      ...(start ? { start } : {}),
    });

    if (run !== currentRun) { // cancelled while it was on its way: the server must not build it after all
      await cancelJob(summary.id).catch(() => {});
      check();
    }
    await changePendingJobs((all) => addPending(all, book.hash, summary.id, Date.now(), title));
    return summary.id;
  } catch (e) {
    if (run === currentRun && job.getJob().status !== 'cancelled') job.failed(errorMessage(e));
    throw e;
  }
}

/**
 * The whole build after the user has confirmed a candidate: ensure it is in TorBox, then build.
 * Resets the shared job and records any failure there so the sheet can show it.
 */
export async function runReadalong(
  book: TBTorrent,
  fileIds: number[],
  candidate: EbookCandidate,
  title: string,
  start?: { fileId: number; seconds: number },
): Promise<ReadalongRecord> {
  const run = ++currentRun;
  job.resetJob(book.hash, title);
  try {
    const check = () => stopIfCancelled(run);
    const { torrent, file } = await ensureEpubInTorbox(candidate, check);
    return await buildReadalong(book, fileIds, torrent, file, start, check);
  } catch (e) {
    // Nothing more is coming for this build. (Not when another one for this book has already taken over.)
    if (run === currentRun || job.getJob().status === 'cancelled' || job.getJobBook() !== book.hash.toLowerCase()) await clearReadalongPartial(book.hash);
    if (run === currentRun && job.getJob().status !== 'cancelled') job.failed(errorMessage(e));
    throw e;
  }
}

/** Cancels the running build, if any. */
export async function cancelBuild(): Promise<void> {
  currentRun++;
  job.cancelled();
  try { await readalongBridge()?.cancel(); } catch { /* the job may already be gone */ }
}

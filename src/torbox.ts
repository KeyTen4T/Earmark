import { byBookNumber } from './chapter-names';
import { debridName } from './debrid/service';
import { fetchWithTimeout } from './fetch-timeout';
import { formatBytes } from './scrapers/template';

const BASE = 'https://api.torbox.app/v1/api';

/** JSON API calls: plenty for TorBox's usual reply, short enough that a dead socket cannot hang. */
const CALL_TIMEOUT_MS = 20_000;

export type TBFile = { id: number; name: string; short_name?: string; size: number; mimetype?: string };
export type TBTorrent = {
  id: number;
  name: string;
  hash: string;
  size: number;
  created_at?: string;
  download_state?: string;
  download_finished: boolean;
  download_present: boolean;
  progress: number;
  download_speed?: number;
  eta?: number;
  /** How many are sharing it, where the service says. */
  seeds?: number;
  files: TBFile[] | null;
  /** Audio files the listener added from this device (src/local-books.ts), not something in the account. */
  local?: true;
  /** TorBox's own labels, of which Earmark uses the two below. */
  tags?: string[] | null;
};

// Two people on one TorBox account, each with a library of their own (iphone/server.mjs is the other one's side).
// Letters only: TorBox drops a colon from a label without saying so.
/** Only in the other person's library. */
export const TAG_OTHERS = 'earmarkother';
/** In both libraries. */
export const TAG_SHARED = 'earmarkshared';
export const hasTag = (t: TBTorrent | undefined, tag: string): boolean => !!t?.tags?.includes(tag);

export const AUDIO_EXT = /\.(mp3|m4a|m4b|aac|ogg|oga|opus|flac|wav|wma)$/i;
export const isAudio = (f: TBFile) => AUDIO_EXT.test(f.name) || !!f.mimetype?.startsWith('audio/');
export const isReady = (t: TBTorrent) => t.download_finished && t.download_present;
/** Not ready and not going to be: TorBox gave up on it or dropped it. It needs re-adding or removing. */
export const isStuck = (t: TBTorrent) => !isReady(t) && /^(expired|incomplete|failed|error|reported missing|missing)/i.test(t.download_state ?? '');

// TorBox's download_state is free text; these prefixes are the states seen in the wild.
// "downloading", "queue" and "paused" are sentinels: their text is built below.
const PREP_STATES: [prefix: string, text: string][] = [
  ['metadl', 'Looking for the torrent'],
  ['checkingresumedata', 'Looking for the torrent'],
  ['checking', 'Looking for the torrent'],
  ['queueddl', 'queue'],
  ['queued', 'queue'],
  ['forceddl', 'downloading'],
  ['downloading', 'downloading'],
  ['stalleddl', 'Nobody is sharing it right now'],
  ['stalled', 'Nobody is sharing it right now'],
  ['pauseddl', 'paused'],
  ['paused', 'paused'],
  ['uploading', 'Ready'],
  ['completed', 'Ready'],
  ['cached', 'Ready'],
];

function etaText(eta: number): string {
  const secs = Math.round(eta);
  if (secs >= 3600) {
    const h = Math.floor(secs / 3600), m = Math.round((secs % 3600) / 60);
    return `about ${h} h${m ? ` ${m} min` : ''} left`;
  }
  if (secs >= 60) return `about ${Math.round(secs / 60)} min left`;
  return `about ${secs} sec left`;
}

// TorBox reports a 100-day eta for a torrent it hasn't found yet; anything this far out is noise.
const ETA_MAX = 30 * 24 * 3600;

/** "3 seeders", or nothing for a count nobody gave. */
export const seedersText = (n: unknown): string => {
  const count = n == null || n === '' ? NaN : Number(n);
  return Number.isFinite(count) ? `${count} seeder${count === 1 ? '' : 's'}` : '';
};

/**
 * Plain-language status for a torrent in the "Preparing in TorBox" list, plus whether it has
 * stopped making progress. Unknown states pass through with their first letter capitalised.
 */
export function prepStatus(t: TBTorrent, now: number): { text: string; notMoving: boolean } {
  const state = (t.download_state ?? '').trim();
  const created = t.created_at ? Date.parse(t.created_at) : NaN;
  const stale = Number.isFinite(created) && now - created > 30 * 60 * 1000;
  // One that is waiting its turn or was paused is not moving for a reason, so it isn't called dead.
  const waiting = !state || /^(?:queued|paused)/i.test(state);
  const notMoving = stale && !waiting && ((t.progress ?? 0) === 0 || /^stalled/i.test(state));
  const seeders = seedersText(t.seeds);
  if (notMoving) return { text: t.seeds ? `Not moving · ${seeders}` : 'Not moving. Nobody seems to be sharing this.', notMoving: true };

  const key = state.toLowerCase();
  const mapped = PREP_STATES.find(([prefix]) => key.startsWith(prefix))?.[1];
  if (mapped === 'downloading') {
    const bits = ['Downloading'];
    if (seeders) bits.push(seeders);
    if (t.download_speed && t.download_speed > 0) bits.push(`${formatBytes(t.download_speed)}/s`);
    if (t.eta && t.eta > 0 && t.eta < ETA_MAX) bits.push(etaText(t.eta));
    return { text: bits.join(' · '), notMoving: false };
  }
  if (mapped === 'paused') return { text: `Paused in ${debridName()}`, notMoving: false };
  if (mapped === 'queue' || !state) return { text: `Waiting in ${debridName()}'s queue`, notMoving: false };
  if (/^stalled/.test(key) && t.seeds) return { text: `Waiting for data · ${seeders}`, notMoving: false };
  if (seeders && mapped === 'Looking for the torrent') return { text: `${mapped} · ${seeders}`, notMoving: false };
  const text = mapped ?? state.charAt(0).toUpperCase() + state.slice(1);
  return { text, notMoving: false };
}

export class TorBoxError extends Error {
  /** True when TorBox itself replied with this error, as opposed to not being reachable. */
  answered = false;
}

async function call<T>(token: string, path: string, init?: RequestInit, timeoutMs = CALL_TIMEOUT_MS): Promise<T> {
  let res: Response;
  try {
    res = await fetchWithTimeout(`${BASE}${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${token}`, ...(init?.headers ?? {}) },
    }, timeoutMs);
  } catch {
    throw new TorBoxError('Could not reach TorBox. Check your connection.');
  }
  let json: any;
  try { json = await res.json(); } catch { throw new TorBoxError(`TorBox returned HTTP ${res.status}`); }
  if (!json.success) {
    if (res.status === 401 || json.error === 'AUTH_ERROR' || json.error === 'BAD_TOKEN') {
      throw new TorBoxError('Your TorBox API key was rejected.');
    }
    const err = new TorBoxError(json.detail || json.error || `TorBox error ${res.status}`);
    err.answered = true;
    throw err;
  }
  return json.data as T;
}

const VIDEO_EXT = /\.(mkv|mp4|avi|mov|wmv|m4v|webm|mpg|mpeg|ts|iso)$/i;
const isVideo = (f: TBFile) => VIDEO_EXT.test(f.name) || !!f.mimetype?.startsWith('video/');
const AUDIO_NAME = /\b(audio ?books?|unabridged|abridged|m4b|mp3|flac|\d{2,3} ?kbps|narrat\w*|read by|librivox)\b/i;
const VIDEO_NAME = /\b(2160p|1080p|720p|480p|4k|uhd|x26[45]|h ?26[45]|hevc|xvid|blu-?ray|b[dr]rip|web-?dl|webrip|hdtv|dvdrip|remux|s\d{1,2}e\d{1,2}|season ?\d+|complete series|films?|movies?|extended|unrated|theatrical|director'?s cut)\b/i;

/**
 * Whether a TorBox item belongs in an audiobook library. The account may also hold movies and
 * shows. Goes by the file list when TorBox has one (mostly audio by size), otherwise by the name.
 */
export function looksLikeAudiobook(t: TBTorrent): boolean {
  const files = t.files ?? [];
  if (files.length) {
    const bytes = (pick: (f: TBFile) => boolean) => files.filter(pick).reduce((n, f) => n + (f.size || 0), 0);
    const audio = files.filter(isAudio);
    return audio.length > 0 && bytes(isAudio) >= bytes((f) => isVideo(f) && !isAudio(f));
  }
  if (isReady(t)) return false; // finished with no files listed: nothing to play
  return nameFitsAudiobook(t.name);
}

/** Whether a name alone leaves room for an audiobook: it says audio, or does not say video. */
export function nameFitsAudiobook(raw: string): boolean {
  const name = raw.replace(/[._]+/g, ' ');
  return AUDIO_NAME.test(name) || !VIDEO_NAME.test(name);
}

/**
 * Every torrent in the account, with no audiobook filter. The read-along builder needs this: an
 * EPUB-only torrent is not an audiobook, so `listBooks` would hide it once it finishes downloading.
 */
export async function listTorrents(token: string): Promise<TBTorrent[]> {
  const data = await call<TBTorrent[] | null>(token, '/torrents/mylist?bypass_cache=true');
  return data ?? [];
}

/** Puts one of Earmark's two labels on a torrent instead of the other. TorBox replaces the whole list, so the rest goes along. */
export async function markTorrent(token: string, t: TBTorrent, tag: string): Promise<void> {
  await call(token, '/torrents/edittorrent', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ torrent_id: t.id, tags: [...(t.tags ?? []).filter((x) => x !== TAG_OTHERS && x !== TAG_SHARED), tag] }),
  });
}

export async function verifyKey(token: string) {
  await call(token, '/user/me');
}

export async function addMagnet(token: string, magnet: string, name?: string) {
  const body = new FormData();
  body.append('magnet', magnet);
  if (name) body.append('name', name);
  // queued_id instead of torrent_id: the account's download slots are full, so TorBox is holding it in its queue.
  return call<{ torrent_id?: number; queued_id?: number; hash: string; name?: string }>(token, '/torrents/createtorrent', { method: 'POST', body });
}

/** A magnet link for re-adding a torrent by info-hash, with its display name when known. */
export function magnetForHash(hash: string, name?: string): string {
  const h = (hash ?? '').trim().toLowerCase();
  return name ? `magnet:?xt=urn:btih:${h}&dn=${encodeURIComponent(name)}` : `magnet:?xt=urn:btih:${h}`;
}

/**
 * Asks TorBox to look the torrent up in the swarm. Null when TorBox answered but found nothing at
 * all (an error reply from TorBox counts as that, as it always has); throws (TorBoxError) when TorBox
 * could not be reached or timed out, so a failed check is never read as "no seeders".
 * Slow: TorBox takes 10-40s to answer whatever timeout it is given.
 */
export async function torrentHealth(token: string, magnet: string): Promise<{ seeds: number; peers: number } | null> {
  const body = new FormData();
  body.append('magnet', magnet);
  body.append('timeout', '10');
  try {
    // TorBox itself takes 10-40s to answer this one, so it gets a longer limit than the other calls.
    const d = await call<{ seeds?: number; peers?: number } | null>(token, '/torrents/torrentinfo', { method: 'POST', body }, 50_000);
    return d ? { seeds: Number(d.seeds) || 0, peers: Number(d.peers) || 0 } : null;
  } catch (e) {
    if (e instanceof TorBoxError && e.answered) return null;
    throw e;
  }
}

export async function deleteTorrent(token: string, torrentId: number) {
  const send = () => call(token, '/torrents/controltorrent', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ torrent_id: torrentId, operation: 'delete' }),
  });
  try { await send(); return; } catch (e: any) {
    // DATABASE_ERROR is a fault on TorBox's side and is often momentary: wait, then try once more.
    if (!/DATABASE_ERROR/.test(e?.message ?? '')) throw e;
  }
  await new Promise((r) => setTimeout(r, 2000));
  try { await send(); } catch (e: any) {
    // TorBox can report an error for a delete that did go through, so check before failing.
    const left = await call<TBTorrent[] | null>(token, '/torrents/mylist?bypass_cache=true').catch(() => null);
    if (left && !left.some((t) => t.id === torrentId)) return;
    throw new TorBoxError(/DATABASE_ERROR/.test(e?.message ?? '')
      ? 'TorBox had a server error (DATABASE_ERROR). Try again in a minute, or remove it at torbox.app.'
      : e?.message ?? 'TorBox error');
  }
}

/** Asks TorBox to re-announce a torrent to the trackers, to try to find peers again. */
export async function reannounceTorrent(token: string, torrentId: number) {
  await call(token, '/torrents/controltorrent', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ torrent_id: torrentId, operation: 'reannounce' }),
  });
}

/** Set of hashes TorBox already has cached (instant to add). Best effort: returns empty set on failure. */
export async function checkCached(token: string, hashes: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  const uniq = [...new Set(hashes.filter(Boolean).map((h) => h.toLowerCase()))];
  for (let i = 0; i < uniq.length; i += 50) {
    const chunk = uniq.slice(i, i + 50);
    try {
      const data = await call<any>(token, `/torrents/checkcached?hash=${chunk.join(',')}&format=list&list_files=false`);
      if (Array.isArray(data)) data.forEach((d) => d?.hash && out.add(String(d.hash).toLowerCase()));
      else if (data && typeof data === 'object') Object.keys(data).forEach((h) => out.add(h.toLowerCase()));
    } catch { /* ignore */ }
  }
  return out;
}

// ---- Web downloads: files TorBox fetched from a plain link instead of a torrent ----
// TorBox numbers them apart from torrents, so here their ids are negative: one can never be taken for the other,
// and `getStreamUrl` knows which kind it is asked for.

export type WebDownload = TBTorrent & { original_url?: string | null };

/** The account's web downloads. An EPUB that a site served without its ending gets it here, as files are told by name. */
export async function listWebDownloads(token: string): Promise<WebDownload[]> {
  const data = await call<WebDownload[] | null>(token, '/webdl/mylist?bypass_cache=true');
  return (data ?? []).map((w) => ({
    ...w,
    id: -w.id,
    files: w.files?.map((f) => (/^application\/epub/i.test(f.mimetype ?? '') && !/\.epub$/i.test(f.name) ? { ...f, name: `${f.name}.epub` } : f)) ?? null,
  }));
}

/** Has TorBox fetch a file from a link, which may not be one that redirects. `id` is as in `listWebDownloads`. */
export async function addWebDownload(token: string, link: string, name?: string): Promise<{ id?: number; hash?: string }> {
  const d = await call<{ webdownload_id?: number; hash?: string } | null>(token, '/webdl/createwebdownload', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `link=${encodeURIComponent(link)}${name ? `&name=${encodeURIComponent(name)}` : ''}`,
  });
  return { id: d?.webdownload_id ? -d.webdownload_id : undefined, hash: d?.hash?.toLowerCase() || undefined };
}

/** Temporary direct URL for one file. Request right before playing; links expire. */
export async function getStreamUrl(token: string, torrentId: number, fileId: number): Promise<string> {
  if (torrentId < 0) {
    return call<string>(token, `/webdl/requestdl?token=${encodeURIComponent(token)}&web_id=${-torrentId}&file_id=${fileId}&redirect=false`);
  }
  const q = `?token=${encodeURIComponent(token)}&torrent_id=${torrentId}&file_id=${fileId}&redirect=false`;
  return call<string>(token, `/torrents/requestdl${q}`);
}

/** Audio files in natural order ("Chapter 2" before "Chapter 10"), or by the "Book 3" their names end in. */
export function chapterList(t: TBTorrent): TBFile[] {
  const files = (t.files ?? [])
    .filter(isAudio)
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
  return byBookNumber(files, chapterTitle);
}

export function chapterTitle(f: TBFile) {
  const base = (f.short_name ?? f.name.split('/').pop() ?? f.name).replace(AUDIO_EXT, '');
  return base.replace(/[_]+/g, ' ').trim();
}

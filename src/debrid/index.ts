// The account calls the app uses, whichever debrid service the stored key belongs to. TorBox's own are in ../torbox;
// the others implement `DebridService`, and here their entries get the numeric ids the rest of the app works with.
// Pure: storage is handed in with `setDebridStore` and `setRemovalGuard`.
import * as torbox from '../torbox';
import { looksLikeAudiobook, isStuck, type TBTorrent } from '../torbox';
import { hashFromMagnet } from '../scrapers/bencode';
import { alldebrid } from './alldebrid';
import { DebridError, idFromHash, type DebridService, type Listed } from './common';
import { debridlink } from './debridlink';
import { premiumize } from './premiumize';
import { realdebrid } from './realdebrid';
import { splitKey, type ServiceId } from './service';

export { setDebridStore, forgetDebrid } from './common';
export * from './service';

const OTHERS: Record<Exclude<ServiceId, 'torbox'>, DebridService> = { realdebrid, alldebrid, premiumize, debridlink };

function other(token: string): { api: DebridService; key: string } | null {
  const { service, key } = splitKey(token);
  return service === 'torbox' ? null : { api: OTHERS[service], key };
}

/** Asked before a torrent the app replaces is removed: false for a book marked as bought. */
let mayRemove: (hash: string) => Promise<boolean> = async () => true;
export function setRemovalGuard(ask: (hash: string) => Promise<boolean>): void { mayRemove = ask; }

type Known = { torrent: TBTorrent; native: string; natives: string[] };
let known = new Map<number, Known>();
let knownFor = '';
let running: { token: string; result: Promise<TBTorrent[]> } | null = null;

const better = (a: Listed, b: Listed): Listed => {
  const rank = (l: Listed) => (l.torrent.download_finished ? 2 : isStuck(l.torrent as TBTorrent) ? 0 : 1);
  if (rank(a) !== rank(b)) return rank(a) > rank(b) ? a : b;
  return (a.torrent.files?.length ?? 0) >= (b.torrent.files?.length ?? 0) ? a : b;
};

async function readAccount(token: string): Promise<TBTorrent[]> {
  const o = other(token)!;
  const listed = await o.api.list(o.key);
  // These services can hold the same torrent twice. It is one book, played from the copy that is furthest along.
  const next = new Map<number, Known>();
  const picked = new Map<number, Listed>();
  for (const l of listed) {
    const id = idFromHash(l.torrent.hash);
    const had = picked.get(id);
    const best = had ? better(had, l) : l;
    picked.set(id, best);
    next.set(id, { torrent: { ...best.torrent, id }, native: best.native, natives: [...(next.get(id)?.natives ?? []), l.native] });
  }
  known = next;
  knownFor = token;
  return [...next.values()].map((k) => k.torrent);
}

/** Everything in the account. Calls made while one is under way share its answer. */
function list(token: string): Promise<TBTorrent[]> {
  if (running?.token === token) return running.result;
  const mine = { token, result: readAccount(token) };
  running = mine;
  const done = () => { if (running === mine) running = null; };
  mine.result.then(done, done);
  return mine.result;
}

async function find(token: string, id: number): Promise<Known> {
  let hit = knownFor === token ? known.get(id) : undefined;
  if (!hit) { await list(token); hit = known.get(id); }
  if (!hit) throw new DebridError('This book is no longer in your account.');
  return hit;
}

export async function listTorrents(token: string): Promise<TBTorrent[]> {
  return other(token) ? list(token) : torbox.listTorrents(token);
}

/** Whether the service can fetch a file from a plain link, for an EPUB that is no torrent. Only TorBox is used for it. */
export const canAddLinks = (token: string): boolean => !other(token);
export const addWebDownload = torbox.addWebDownload;
export async function listWebDownloads(token: string): Promise<torbox.WebDownload[]> {
  return other(token) ? [] : torbox.listWebDownloads(token);
}

/** The torrent or web download with this hash. Throws when the account can't be read, so that never looks like "gone". */
export async function findInAccount(token: string, hash: string): Promise<TBTorrent | undefined> {
  const want = hash.trim().toLowerCase();
  if (!want) return undefined;
  const mine = (t: TBTorrent) => t.hash?.toLowerCase() === want;
  return (await listTorrents(token)).find(mine) ?? (await listWebDownloads(token)).find(mine);
}

export async function listBooks(token: string): Promise<TBTorrent[]> {
  return other(token) ? (await list(token)).filter(looksLikeAudiobook) : torbox.listBooks(token);
}

export async function verifyKey(token: string): Promise<void> {
  const o = other(token);
  await (o ? o.api.verify(o.key) : torbox.verifyKey(token));
}

export async function addMagnet(token: string, magnet: string, name?: string): Promise<{ torrent_id?: number; queued_id?: number; hash: string; name?: string }> {
  const o = other(token);
  if (!o) return torbox.addMagnet(token, magnet, name);
  // Unlike TorBox, these add a second copy of a torrent they already have.
  const hash = hashFromMagnet(magnet);
  if (hash) await list(token);
  const had = hash ? known.get(idFromHash(hash)) : undefined;
  if (had && !isStuck(had.torrent)) return { torrent_id: had.torrent.id, hash: had.torrent.hash, name: had.torrent.name };
  const res = await o.api.add(o.key, magnet, name);
  running = null; // a listing already under way would not have it
  // The dead copies it replaces. Marked as bought, or the marks can't be read: they stay.
  const replaced = had?.natives.filter((old) => old !== res.native) ?? [];
  if (replaced.length && await mayRemove(had!.torrent.hash).catch(() => false)) for (const old of replaced) await o.api.remove(o.key, old).catch(() => {});
  return { torrent_id: res.hash ? idFromHash(res.hash) : undefined, hash: res.hash, name: res.name };
}

export async function deleteTorrent(token: string, id: number): Promise<void> {
  const o = other(token);
  if (!o) return torbox.deleteTorrent(token, id);
  const hit = await find(token, id);
  // One copy that can't be removed doesn't keep the others, and trying again asks only for what is left.
  const left: string[] = [];
  let failure: unknown;
  for (const native of hit.natives) try { await o.api.remove(o.key, native); } catch (e) { left.push(native); failure ??= e; }
  running = null;
  if (!left.length) { known.delete(id); return; }
  hit.natives = left;
  if (!left.includes(hit.native)) hit.native = left[0];
  throw failure;
}

export async function reannounceTorrent(token: string, id: number): Promise<void> {
  const o = other(token);
  if (!o) return torbox.reannounceTorrent(token, id);
  await o.api.retry(o.key, (await find(token, id)).native);
}

export async function checkCached(token: string, hashes: string[]): Promise<Set<string>> {
  const o = other(token);
  if (!o) return torbox.checkCached(token, hashes);
  return o.api.cached(o.key, [...new Set(hashes.filter(Boolean).map((h) => h.toLowerCase()))]).catch(() => new Set<string>());
}

/** Whether the service can be asked who is sharing a torrent before it is added. Only TorBox can. */
export const canCheckSeeders = (token: string): boolean => !other(token);
export const isTorbox = (token: string): boolean => !other(token);
/** Narrator previews add a torrent and delete it again, which is only safe where the copy can be told from the user's own. */
export const canPreviewNarrator = (token: string): boolean => !other(token);
export const torrentHealth = torbox.torrentHealth;

export async function getStreamUrl(token: string, torrentId: number, fileId: number): Promise<string> {
  const o = other(token);
  if (!o) return torbox.getStreamUrl(token, torrentId, fileId);
  return o.api.url(o.key, (await find(token, torrentId)).native, fileId);
}

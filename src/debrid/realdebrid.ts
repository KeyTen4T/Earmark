// Real-Debrid. Its list names no files, so each finished torrent's files are asked for once and remembered. Pure.
// Written from https://api.real-debrid.com and never tried with a real account.
import { hashFromMagnet } from '../scrapers/bencode';
import { nameFitsAudiobook, type TBFile } from '../torbox';
import {
  baseName, DebridError, eachLimit, idFromText, keepOnly, maybeStale, remembered, rememberSoon, request, secondsLeft,
  type DebridService, type FileEntry, type Listed,
} from './common';

const BASE = 'https://api.real-debrid.com/rest/1.0';
const WHO = 'Real-Debrid';
/** New file lists asked for per refresh: the service allows 250 calls a minute. The rest follow at the next refresh. */
const MAX_NEW = 200;

const STATES: Record<string, string> = {
  magnet_error: 'error', error: 'error', virus: 'error', dead: 'failed',
  magnet_conversion: 'metaDL', waiting_files_selection: 'checking', queued: 'queuedDL',
  downloading: 'downloading', compressing: 'downloading', uploading: 'downloading', downloaded: 'completed',
};

async function call(key: string, path: string, opts?: Parameters<typeof request>[3]): Promise<any> {
  const { status, json } = await request(WHO, `${BASE}${path}`, key, opts);
  if (status >= 400 || json?.error) {
    if (status === 401 || json?.error_code === 8) throw new DebridError(`Your ${WHO} API key was rejected.`, true, status);
    throw new DebridError(`${WHO}: ${String(json?.error ?? `error ${status}`).replace(/_/g, ' ')}`, true, status);
  }
  return json;
}

const wanted = /\.(mp3|m4a|m4b|aac|ogg|oga|opus|flac|wav|wma|epub)$/i;

/** Tells Real-Debrid which files to fetch, once it knows them. False while it is still looking the torrent up. */
async function pickFiles(key: string, native: string): Promise<boolean> {
  const info = await call(key, `/torrents/info/${native}`);
  if (info?.status === 'magnet_conversion') return false;
  if (info?.status !== 'waiting_files_selection') return true;
  const ids = (info.files ?? []).filter((f: any) => wanted.test(f.path ?? '')).map((f: any) => f.id);
  await call(key, `/torrents/selectFiles/${native}`, { form: [['files', ids.length ? ids.join(',') : 'all']] });
  return true;
}

async function fetchFiles(key: string, native: string): Promise<FileEntry> {
  const info = await call(key, `/torrents/info/${native}`);
  const files: TBFile[] = (info?.files ?? []).filter((f: any) => f.selected).map((f: any) => ({
    id: idFromText(String(f.path)), name: `${info.filename ?? ''}/${String(f.path ?? '').replace(/^\/+/, '')}`, short_name: baseName(String(f.path ?? '')), size: Number(f.bytes) || 0,
  }));
  const entry = { files, links: Array.isArray(info?.links) ? info.links : [] };
  (await remembered()).files[`realdebrid:${native}`] = entry;
  rememberSoon();
  return entry;
}

export const realdebrid: DebridService = {
  async verify(key) { await call(key, '/user'); },

  async list(key) {
    const rows: any[] = (await call(key, '/torrents', { query: [['limit', '5000']] })) ?? [];
    const mem = await remembered();
    await keepOnly('realdebrid', new Set(rows.map((r) => String(r.id))));

    const missing = rows.filter((r) => r.status === 'downloaded' && !mem.files[`realdebrid:${r.id}`] && nameFitsAudiobook(r.filename ?? '')).slice(0, MAX_NEW);
    let limited = false;
    await eachLimit(missing, 5, async (r) => {
      if (limited) return;
      try { await fetchFiles(key, String(r.id)); } catch (e) {
        if (e instanceof DebridError && e.status === 429) limited = true;
      }
    });
    // A torrent this app added waits until its files are picked. One added elsewhere is left to whoever added it.
    const waiting = rows.filter((r) => r.status === 'waiting_files_selection' && mem.mine.includes(String(r.hash).toLowerCase()));
    await eachLimit(waiting, 3, (r) => pickFiles(key, String(r.id)).then(() => {}, () => {}));

    return rows.map((r): Listed => {
      const done = r.status === 'downloaded';
      const progress = done ? 1 : (Number(r.progress) || 0) / 100;
      const size = Number(r.bytes) || 0, speed = Number(r.speed) || 0;
      const stalled = r.status === 'downloading' && !speed && r.seeders === 0;
      return {
        native: String(r.id),
        torrent: {
          name: r.filename || r.hash, hash: String(r.hash).toLowerCase(), size, created_at: r.added,
          download_state: stalled ? 'stalled' : STATES[r.status] ?? String(r.status ?? ''), download_finished: done, download_present: done,
          progress, download_speed: speed, eta: secondsLeft(size, progress, speed), seeds: typeof r.seeders === 'number' ? r.seeders : undefined,
          files: done ? mem.files[`realdebrid:${r.id}`]?.files ?? null : null,
        },
      };
    });
  },

  async add(key, magnet) {
    const res = await call(key, '/torrents/addMagnet', { form: [['magnet', magnet]] });
    const native = String(res?.id ?? '');
    if (!native) throw new DebridError(`${WHO} did not accept the torrent.`, true);
    let hash = hashFromMagnet(magnet);
    if (!hash) hash = String((await call(key, `/torrents/info/${native}`))?.hash ?? '').toLowerCase();
    const mem = await remembered();
    if (hash && !mem.mine.includes(hash)) { mem.mine = [...mem.mine, hash].slice(-300); rememberSoon(); }
    // Known torrents can be picked from at once; for the others the next listings go on trying.
    for (let i = 0; i < 4; i++) {
      if (await pickFiles(key, native).catch(() => false)) break;
      await new Promise((r) => setTimeout(r, 1200));
    }
    return { native, hash };
  },

  async remove(key, native) { await call(key, `/torrents/delete/${native}`, { method: 'DELETE' }); },
  async retry() { throw new DebridError(`${WHO} can’t retry a torrent. Add it again instead.`); },
  async cached() { return new Set(); }, // Real-Debrid stopped answering this in 2024

  async url(key, native, fileId) {
    const attempt = async (entry: FileEntry) => {
      const at = entry.files.findIndex((f) => f.id === fileId);
      if (at < 0) throw new DebridError(`That file is no longer in your ${WHO}.`);
      if (entry.links.length !== entry.files.length) throw new DebridError(`${WHO} packed this book into an archive, which can’t be streamed. Remove it and add it again.`);
      const res = await call(key, '/unrestrict/link', { form: [['link', entry.links[at]]] });
      if (typeof res?.download !== 'string') throw new DebridError(`${WHO} gave no link for this file.`, true);
      return res.download as string;
    };
    const known = (await remembered()).files[`realdebrid:${native}`];
    if (known) {
      try { return await attempt(known); } catch (e) {
        if (!maybeStale(e)) throw e;
      }
    }
    return attempt(await fetchFiles(key, native));
  },
};

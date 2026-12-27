// AllDebrid. Listing and file lists were checked against its public demo key; playing and adding were not. Pure.
import { hashFromMagnet } from '../scrapers/bencode';
import { nameFitsAudiobook, type TBFile } from '../torbox';
import {
  baseName, DebridError, idFromText, isoFromUnix, keepOnly, maybeStale, remembered, rememberSoon, request, secondsLeft,
  type DebridService, type FileEntry, type Listed,
} from './common';

const BASE = 'https://api.alldebrid.com';
const WHO = 'AllDebrid';

async function call(key: string, path: string, form?: [string, string][]): Promise<any> {
  const { status, json } = await request(WHO, `${BASE}${path}`, key, form ? { form } : {});
  if (json?.status !== 'success') {
    const code = String(json?.error?.code ?? '');
    if (status === 401 || /^AUTH_(BAD|MISSING)/.test(code)) throw new DebridError(`Your ${WHO} API key was rejected.`, true, status);
    throw new DebridError(json?.error?.message ? `${WHO}: ${json.error.message}` : `${WHO} error ${status}`, true, status);
  }
  return json.data;
}

/** The service's nested file list ({ n, s, l } files, { n, e } folders) as flat paths. */
export function flatten(nodes: any, prefix = ''): { path: string; size: number; link: string }[] {
  if (!Array.isArray(nodes)) return [];
  return nodes.flatMap((n) => (Array.isArray(n?.e)
    ? flatten(n.e, `${prefix}${n.n}/`)
    : n?.l ? [{ path: `${prefix}${n.n}`, size: Number(n.s) || 0, link: String(n.l) }] : []));
}

async function fetchFiles(key: string, natives: string[]): Promise<void> {
  const mem = await remembered();
  for (let i = 0; i < natives.length; i += 50) {
    const data = await call(key, '/v4/magnet/files', natives.slice(i, i + 50).map((id) => ['id[]', id]));
    for (const m of data?.magnets ?? []) {
      if (m?.error || !m?.files) continue;
      const flat = flatten(m.files);
      const files: TBFile[] = flat.map((f) => ({ id: idFromText(f.path), name: f.path, short_name: baseName(f.path), size: f.size }));
      mem.files[`alldebrid:${m.id}`] = { files, links: flat.map((f) => f.link) };
    }
  }
  rememberSoon();
}

/** statusCode: 0 queued, 1 downloading, 2 and 3 packing and uploading, 4 ready, anything above an error. */
const stateOf = (code: number, speed: number, seeders: unknown): string =>
  (code === 0 ? 'queued' : code === 1 ? (!speed && seeders === 0 ? 'stalled' : 'downloading') : code < 4 ? 'downloading' : code === 4 ? 'completed' : 'error');

export const alldebrid: DebridService = {
  async verify(key) { await call(key, '/v4/user'); },

  async list(key) {
    const data = await call(key, '/v4.1/magnet/status', []);
    const rows: any[] = Array.isArray(data?.magnets) ? data.magnets : data?.magnets ? Object.values(data.magnets) : [];
    const mem = await remembered();
    await keepOnly('alldebrid', new Set(rows.map((r) => String(r.id))));
    const missing = rows.filter((r) => r.statusCode === 4 && !mem.files[`alldebrid:${r.id}`] && nameFitsAudiobook(r.filename ?? '')).map((r) => String(r.id));
    if (missing.length) await fetchFiles(key, missing);
    return rows.map((r): Listed => {
      const done = r.statusCode === 4;
      const size = Number(r.size) || 0, speed = Number(r.downloadSpeed) || 0;
      const progress = done ? 1 : size ? Math.min(1, (Number(r.downloaded) || 0) / size) : 0;
      return {
        native: String(r.id),
        torrent: {
          name: r.filename || r.hash, hash: String(r.hash ?? '').toLowerCase(), size, created_at: isoFromUnix(r.uploadDate),
          download_state: stateOf(Number(r.statusCode), speed, r.seeders), download_finished: done, download_present: done,
          progress, download_speed: speed, eta: secondsLeft(size, progress, speed), seeds: typeof r.seeders === 'number' ? r.seeders : undefined,
          files: done ? mem.files[`alldebrid:${r.id}`]?.files ?? null : null,
        },
      };
    }).filter((l) => l.torrent.hash);
  },

  async add(key, magnet) {
    const m = (await call(key, '/v4/magnet/upload', [['magnets[]', magnet]]))?.magnets?.[0];
    if (!m || m.error) throw new DebridError(`${WHO}: ${m?.error?.message ?? 'the torrent was not accepted'}`, true);
    return { native: String(m.id), hash: String(m.hash ?? hashFromMagnet(magnet) ?? '').toLowerCase(), name: m.name };
  },

  async remove(key, native) { await call(key, '/v4/magnet/delete', [['id', native]]); },
  async retry(key, native) { await call(key, '/v4/magnet/restart', [['id', native]]); },
  async cached() { return new Set(); }, // AllDebrid no longer says

  async url(key, native, fileId) {
    const attempt = async (entry?: FileEntry) => {
      const at = entry?.files.findIndex((f) => f.id === fileId) ?? -1;
      if (at < 0) throw new DebridError(`That file is no longer in your ${WHO}.`);
      const d = await call(key, '/v4/link/unlock', [['link', entry!.links[at]]]);
      if (d?.link) return String(d.link);
      // Some links are made on the spot: ask until it is there.
      for (let i = 0; d?.delayed && i < 8; i++) {
        await new Promise((r) => setTimeout(r, 2500));
        const later = await call(key, '/v4/link/delayed', [['id', String(d.delayed)]]);
        if (later?.link) return String(later.link);
        if (later?.status === 3) break;
      }
      throw new DebridError(`${WHO} gave no link for this file.`);
    };
    const known = (await remembered()).files[`alldebrid:${native}`];
    if (known) {
      try { return await attempt(known); } catch (e) {
        if (!maybeStale(e)) throw e;
      }
    }
    await fetchFiles(key, [native]);
    return attempt((await remembered()).files[`alldebrid:${native}`]);
  },
};

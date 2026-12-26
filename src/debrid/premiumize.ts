// Premiumize. It keeps files, not torrents, and names no hash: a book is a folder of the cloud, and its hash is made
// from that folder's name, which is also the name its transfer had. Pure.
// Written from https://www.premiumize.me/api and never tried with a real account.
import {
  baseName, DebridError, idFromText, isoFromUnix, remembered, rememberSoon, request, shaText,
  type DebridService, type Listed,
} from './common';

const BASE = 'https://www.premiumize.me/api';
const WHO = 'Premiumize';

async function call(key: string, path: string, opts?: Parameters<typeof request>[3]): Promise<any> {
  const { status, json } = await request(WHO, `${BASE}${path}`, key, opts);
  if (json?.status !== 'success') {
    const why = String(json?.message ?? '');
    if (status === 401 || /auth|customer_id|not logged in|api ?key/i.test(`${json?.code ?? ''} ${why}`)) throw new DebridError(`Your ${WHO} API key was rejected.`, true, status);
    throw new DebridError(why ? `${WHO}: ${why}` : `${WHO} error ${status}`, true, status);
  }
  return json;
}

type Item = { id: string; name: string; path: string; size: number; created_at?: number; mime_type?: string };
export type Folder = { dir: string; name: string; hash: string; items: Item[] };

const DISC = /^(cd|dis[ck]|part)[ ._-]*\d+$/i;
export const madeUpHash = (name: string): string => shaText(`premiumize:${name.trim().toLowerCase()}`);

/** The account's files as books: one per folder, with "CD 1" folders counted as part of the one above. Pure. */
export function groupFiles(items: Item[]): Folder[] {
  const byDir = new Map<string, Item[]>();
  for (const item of items) {
    const parts = String(item.path ?? item.name).split('/').filter(Boolean);
    const dirs = parts.slice(0, -1);
    while (dirs.length > 1 && DISC.test(dirs[dirs.length - 1])) dirs.pop();
    // A file loose in the root is a book of its own.
    const dir = dirs.length ? dirs.join('/') : parts.join('/');
    byDir.set(dir, [...(byDir.get(dir) ?? []), { ...item, path: parts.join('/') }]);
  }
  const taken = new Set<string>();
  return [...byDir.keys()].sort().map((dir) => {
    const name = baseName(dir);
    let hash = madeUpHash(name);
    if (taken.has(hash)) hash = madeUpHash(dir); // two folders of the same name
    taken.add(hash);
    return { dir, name, hash, items: byDir.get(dir)! };
  });
}

const allItems = async (key: string): Promise<Item[]> => (await call(key, '/item/listall'))?.files ?? [];
const fileId = (item: Item) => idFromText(String(item.id));
const itemIds = new Map<number, string>(); // file id -> the service's own, from the last listing

export const premiumize: DebridService = {
  async verify(key) { await call(key, '/account/info'); },

  async list(key) {
    const [items, transfers] = await Promise.all([allItems(key), call(key, '/transfer/list').then((r) => r?.transfers ?? [])]);
    const out: Listed[] = groupFiles(items).map((g) => {
      for (const i of g.items) itemIds.set(fileId(i), String(i.id));
      return {
        native: `folder:${g.dir}`,
        torrent: {
          name: g.name, hash: g.hash, size: g.items.reduce((n, i) => n + (Number(i.size) || 0), 0),
          created_at: isoFromUnix(Math.max(...g.items.map((i) => Number(i.created_at) || 0))),
          download_state: 'completed', download_finished: true, download_present: true, progress: 1,
          files: g.items.map((i) => ({ id: fileId(i), name: i.path, short_name: baseName(i.path), size: Number(i.size) || 0, mimetype: i.mime_type })),
        },
      };
    });
    const have = new Set(out.map((l) => l.torrent.hash));
    for (const t of transfers) {
      const name = String(t.name ?? '');
      const hash = madeUpHash(name);
      if (!name || /finished|seeding|success/i.test(t.status ?? '') || have.has(hash)) continue;
      have.add(hash);
      const bad = /error|timeout|banned|deleted/i.test(t.status ?? '');
      out.push({
        native: `transfer:${t.id}`,
        torrent: {
          name, hash, size: 0, created_at: isoFromUnix(t.created_at),
          download_state: bad ? 'error' : /queued/i.test(t.status ?? '') ? 'queued' : 'downloading',
          download_finished: false, download_present: false, progress: Number(t.progress) || 0, files: null,
        },
      });
    }
    return out;
  },

  async add(key, magnet, name) {
    const mem = await remembered();
    // "Add again" only knows the made-up hash, so it is turned back into the magnet it stood for.
    const asked = /btih:([0-9a-f]{40})/i.exec(magnet)?.[1].toLowerCase();
    const src = (asked && mem.magnets[asked]) || magnet;
    const res = await call(key, '/transfer/create', { form: [['src', src]] });
    const hash = madeUpHash(String(res?.name || name || src));
    mem.magnets[hash] = src;
    const old = Object.keys(mem.magnets);
    for (const k of old.slice(0, Math.max(0, old.length - 300))) delete mem.magnets[k];
    rememberSoon();
    return { native: res?.id ? `transfer:${res.id}` : undefined, hash, name: res?.name };
  },

  async remove(key, native) {
    if (native.startsWith('transfer:')) { await call(key, '/transfer/delete', { form: [['id', native.slice(9)]] }); return; }
    const dir = native.slice(7);
    const items = await allItems(key);
    const mine = groupFiles(items).find((g) => g.dir === dir)?.items ?? [];
    if (!mine.length) return;
    // The folder goes as a whole only when everything under it is this book; otherwise just this book's files.
    const under = items.filter((i) => String(i.path).split('/').filter(Boolean).join('/').startsWith(`${dir}/`));
    const loose = under.length !== mine.length;
    const id = loose ? null : (await call(key, '/folder/list', { query: [['path', dir]] }))?.folder_id;
    if (id) { await call(key, '/folder/delete', { form: [['id', String(id)]] }); return; }
    for (const i of mine) await call(key, '/item/delete', { form: [['id', String(i.id)]] });
  },

  async retry(key, native) {
    if (native.startsWith('transfer:')) await call(key, '/transfer/retry', { form: [['id', native.slice(9)]] });
  },

  async cached(key, hashes) {
    const out = new Set<string>();
    for (let i = 0; i < hashes.length; i += 50) {
      const chunk = hashes.slice(i, i + 50);
      const res = await call(key, '/cache/check', { form: chunk.map((h) => ['items[]', `magnet:?xt=urn:btih:${h}`]) });
      chunk.forEach((h, n) => { if (res?.response?.[n]) out.add(h); });
    }
    return out;
  },

  async url(key, _native, id) {
    if (!itemIds.has(id)) for (const i of await allItems(key)) itemIds.set(fileId(i), String(i.id));
    const item = itemIds.get(id);
    if (!item) throw new DebridError(`That file is no longer in your ${WHO}.`);
    const link = (await call(key, '/item/details', { query: [['id', item]] }))?.link;
    if (!link) throw new DebridError(`${WHO} gave no link for this file.`, true);
    return String(link);
  },
};

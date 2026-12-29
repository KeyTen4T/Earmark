// A second person on one TorBox account, with a library of their own. This side holds the account's key; the person's app
// is given a code instead and is answered here as if it were TorBox. It sees only its own books, and can touch nothing else.
//
// Which books are theirs is kept in a file. In the account they carry a label, by which the owner's app leaves them out:
// "earmarkother" is only this person's, "earmarkshared" is in both libraries (src/debrid/index.ts is the owner's side).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const API = 'https://api.torbox.app/v1/api';
export const OTHER = 'earmarkother', SHARED = 'earmarkshared';
/** How long an address for playing works: longer than the app keeps one, and than most pauses. */
const TICKET_MS = 12 * 3_600_000;
/** TorBox's own links run out after a few hours. */
const LINK_MS = 3_600_000;
const AUDIO = { mp3: 'audio/mpeg', m4a: 'audio/mp4', m4b: 'audio/mp4', mp4: 'audio/mp4', aac: 'audio/aac', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', flac: 'audio/flac', wav: 'audio/wav' };
const FIELDS = ['id', 'name', 'hash', 'size', 'created_at', 'download_state', 'download_finished', 'download_present', 'progress', 'download_speed', 'eta', 'seeds', 'peers'];
const MAX_LABELS_AT_ONCE = 5;
/** A book asked for that only turns up later than this may well be one the owner added since: it then counts as both's. */
const SURELY_OWN_MS = 24 * 3_600_000;
/** In the account since before it was asked for here: it is the owner's, also when TorBox's list left it out at that moment. */
const wasThere = (t, b) => Date.parse(t.created_at) < b.added - 10 * 60_000;

export function hashOf(magnet) {
  const m = /[?&]xt=urn:btih:([0-9a-f]{40}|[a-z2-7]{32})(?:&|$)/i.exec(String(magnet ?? ''));
  if (!m) return null;
  if (m[1].length === 40) return m[1].toLowerCase();
  let bits = '';
  for (const c of m[1].toUpperCase()) bits += 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0');
  return bits.match(/.{4}/g).map((b) => parseInt(b, 2).toString(16)).join('');
}

/** The same link naming that one book only: TorBox could go by another hash in it than the one checked here. */
export function onlyBook(magnet) {
  const hash = hashOf(magnet), m = /^magnet:\?(.+)$/i.exec(String(magnet ?? '').trim());
  if (!hash || !m) return null;
  const nameOf = (part) => { try { return decodeURIComponent(part.split('=')[0]); } catch { return 'xt'; } };
  return [`magnet:?xt=urn:btih:${hash}`, ...m[1].split('&').filter((x) => x && !/^xt(\.|$)/i.test(nameOf(x)))].join('&');
}

class Refused extends Error { constructor(status, detail, error = 'NOT_ALLOWED') { super(detail); this.status = status; this.error = error; } }
const tagsOf = (t) => (Array.isArray(t.tags) ? t.tags : []);

/** `dir` holds `torbox-key` (put there by the owner), `code` (made here) and `library.json`. */
export function sharedAccount({ dir, fetchImpl = fetch }) {
  const at = (name) => path.join(dir, name);
  const read = (name) => { try { return fs.readFileSync(at(name), 'utf8'); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } };
  const write = (name, text) => { fs.writeFileSync(at(`${name}.new`), text, { mode: 0o600 }); fs.renameSync(at(`${name}.new`), at(name)); };

  const key = (read('torbox-key') ?? '').trim();
  if (!key) throw new Error(`No TorBox key: put it in ${at('torbox-key')}`);
  if (!read('code')) write('code', `earmark-${crypto.randomBytes(18).toString('base64url')}\n`);
  const code = read('code').trim();
  // A damaged list stops the server: starting again with an empty one would lose track of whose books are whose.
  const saved = read('library.json');
  const books = new Map(Object.entries(saved ? JSON.parse(saved).books : {})); // hash -> { added, own, labelled }
  const save = () => write('library.json', JSON.stringify({ v: 1, books: Object.fromEntries(books) }));

  const same = (a, b) => { const h = (x) => crypto.createHash('sha256').update(x).digest(); return crypto.timingSafeEqual(h(a), h(b)); };
  // One at a time: adding, removing and labelling all start from what the account holds at that moment.
  let last = Promise.resolve();
  const inTurn = (fn) => { const p = last.then(fn); last = p.catch(() => {}); return p; };

  async function ask(route, init = {}) {
    let res;
    try { res = await fetchImpl(`${API}${route}`, { ...init, redirect: 'manual', headers: { authorization: `Bearer ${key}`, ...init.headers }, signal: AbortSignal.timeout(60_000) }); }
    catch { throw new Refused(502, 'TorBox could not be reached.', 'UNREACHABLE'); }
    const d = await res.json().catch(() => null);
    if (d?.success) return d.data;
    // The owner's key failing is not this person's code failing.
    if (res.status === 401 || /AUTH_ERROR|BAD_TOKEN/.test(d?.error ?? '')) throw new Refused(502, 'TorBox did not accept the key on the server.', 'SERVER_KEY');
    throw new Refused(res.status >= 400 ? res.status : 502, String(d?.detail ?? d?.error ?? `TorBox error ${res.status}`), String(d?.error ?? 'TORBOX'));
  }
  const post = (route, body, method = 'POST') => ask(route, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const label = (t, tag) => post('/torrents/edittorrent', { torrent_id: t.id, tags: [...tagsOf(t).filter((x) => x !== OTHER && x !== SHARED), ...(tag ? [tag] : [])] }, 'PUT');
  const account = async () => { const all = await ask('/torrents/mylist?bypass_cache=true'); return Array.isArray(all) ? all : []; };
  const theirs = (t) => books.has(String(t.hash ?? '').toLowerCase());

  /** This person's books, with the labels in the account and the list here brought in line. */
  async function mine() {
    const found = (await account()).filter(theirs);
    let changed = false, room = MAX_LABELS_AT_ONCE;
    for (const t of found) {
      const hash = t.hash.toLowerCase(), b = books.get(hash), tags = tagsOf(t), before = JSON.stringify(b);
      if (tags.includes(OTHER)) { b.own = true; b.labelled = true; }
      else {
        // The label it was once seen with is gone: the owner has it too now.
        if (tags.includes(SHARED) || b.labelled || wasThere(t, b) || Date.now() - b.added > SURELY_OWN_MS) b.own = false;
        const want = b.own ? OTHER : SHARED;
        if (!tags.includes(want) && room-- > 0) {
          try { await label(t, want); if (!b.own) b.labelled = false; } catch { /* tried again at the next look */ }
        }
      }
      changed ||= JSON.stringify(b) !== before;
    }
    if (changed) save();
    return found;
  }
  const one = async (id, all) => {
    const t = Number.isInteger(id) ? (all ?? await account()).find((x) => x.id === id) : null;
    if (!t || !theirs(t)) throw new Refused(404, 'This book is not in your library.', 'NOT_FOUND');
    return t;
  };

  async function add(magnet, name) {
    const hash = hashOf(magnet), link = onlyBook(magnet);
    if (!link) throw new Refused(400, 'That is not a magnet link.');
    const had = (await account()).find((t) => t.hash?.toLowerCase() === hash);
    const dead = had && !(had.download_finished && had.download_present) && /^(expired|incomplete|failed|error|reported missing|missing)/i.test(had.download_state ?? '');
    if (had && !dead) {
      if (!books.has(hash)) { books.set(hash, { added: Date.now(), own: tagsOf(had).includes(OTHER), labelled: tagsOf(had).includes(OTHER) }); save(); }
      return { torrent_id: had.id, hash, name: had.name };
    }
    const form = new FormData();
    form.append('magnet', link);
    if (name) form.append('name', String(name).slice(0, 199));
    // Noted before it is asked for: an answer that gets lost must not leave a book of unknown ownership.
    const known = books.has(hash);
    if (!known) { books.set(hash, { added: Date.now(), own: !had, labelled: false }); save(); }
    try {
      const d = await ask('/torrents/createtorrent', { method: 'POST', body: form });
      return { torrent_id: d?.torrent_id ?? undefined, queued_id: d?.queued_id ?? undefined, hash, name: d?.name };
    } catch (e) {
      if (!known && e.error !== 'UNREACHABLE') { books.delete(hash); save(); }
      throw e;
    }
  }

  async function control({ torrent_id: id, operation }) {
    const all = await account(), t = await one(id, all);
    if (operation === 'reannounce') return post('/torrents/controltorrent', { torrent_id: id, operation });
    if (operation !== 'delete') throw new Refused(400, 'Not possible here.');
    const hash = t.hash.toLowerCase(), b = books.get(hash), tags = tagsOf(t);
    // Really removed only when nobody else has it. In doubt it stays in the account.
    if (tags.includes(OTHER) || (b.own && !b.labelled && !tags.includes(SHARED) && !wasThere(t, b) && Date.now() - b.added <= SURELY_OWN_MS)) await post('/torrents/controltorrent', { torrent_id: id, operation });
    else if (tags.includes(SHARED)) await label(t, null);
    // A dead copy that was just replaced has the same hash as the new one, which stays.
    if (!all.some((x) => x !== t && x.hash?.toLowerCase() === hash)) { books.delete(hash); save(); }
    return null;
  }

  // ---- Playing. TorBox puts the account's key in every link to a file, so the app gets an address on this server instead,
  // and the server passes the sound on (server.mjs). The address itself is the permission, and for this one file only: an
  // iPhone's player may ask without the cookie or any header of ours. New `code`, and the old ones stop working. ----
  const sign = (what) => crypto.createHmac('sha256', code).update(`stream|${what}`).digest('base64url');
  const ticket = (id, file) => { const what = `${id}.${file}.${Date.now() + TICKET_MS}`; return `${what}.${sign(what)}`; };
  const links = new Map(); // "id.file" -> { at, link }
  async function linkTo(id, file) {
    const t = await one(id), name = t.files?.find((f) => f.id === file)?.name ?? '';
    const url = await ask(`/torrents/requestdl?${new URLSearchParams({ token: key, torrent_id: String(id), file_id: String(file), redirect: 'false' })}`);
    return { url, type: AUDIO[/\.(\w+)$/.exec(name)?.[1].toLowerCase()] ?? 'application/octet-stream' };
  }
  function linkFor(id, file, fresh) {
    const k = `${id}.${file}`, had = links.get(k);
    if (had && !fresh && Date.now() - had.at < LINK_MS) return had.link;
    const entry = { at: Date.now(), link: linkTo(id, file) };
    links.delete(k);
    links.set(k, entry);
    if (links.size > 50) links.delete(links.keys().next().value);
    entry.link.catch(() => { if (links.get(k) === entry) links.delete(k); });
    return entry.link;
  }

  /** Answers one request of the app. `route` is what follows /v1/api. */
  async function answer({ method, route, query, given, type, body, origin = '' }) {
    if (!given || !same(given, code)) throw new Refused(401, 'This code is not known here.', 'BAD_TOKEN');
    const json = () => { try { return JSON.parse(body.toString('utf8')) ?? {}; } catch { throw new Refused(400, 'Not readable.'); } };
    const form = async () => { try { return await new Response(body, { headers: { 'content-type': type ?? '' } }).formData(); } catch { throw new Refused(400, 'Not readable.'); } };
    switch (`${method} ${route}`) {
      case 'GET /user/me': return {}; // nothing about the owner
      case 'GET /webdl/mylist': return [];
      case 'GET /torrents/mylist': return (await inTurn(mine)).map((t) => ({
        ...Object.fromEntries(FIELDS.map((f) => [f, t[f]])),
        files: t.files?.map(({ id, name, short_name, size, mimetype }) => ({ id, name, short_name, size, mimetype })) ?? null,
      }));
      case 'GET /torrents/requestdl': {
        const id = Number(query.get('torrent_id')), file = Number(query.get('file_id'));
        if (!Number.isInteger(file)) throw new Refused(400, 'Which file?');
        await linkFor(id, file, true); // what is wrong with the book is said now, not by the player
        return `${origin}/stream/${ticket(id, file)}`;
      }
      case 'GET /torrents/checkcached': {
        const hashes = (query.get('hash') ?? '').split(',').filter((h) => /^[0-9a-f]{40}$/i.test(h)).slice(0, 100);
        return hashes.length ? ask(`/torrents/checkcached?hash=${hashes.join(',')}&format=list&list_files=false`) : [];
      }
      case 'POST /torrents/torrentinfo': {
        const magnet = onlyBook((await form()).get('magnet'));
        if (!magnet) throw new Refused(400, 'That is not a magnet link.');
        const f = new FormData();
        f.append('magnet', magnet); f.append('timeout', '10');
        return ask('/torrents/torrentinfo', { method: 'POST', body: f });
      }
      case 'POST /torrents/createtorrent': { const f = await form(); return inTurn(() => add(f.get('magnet'), f.get('name'))); }
      case 'POST /torrents/controltorrent': { const j = json(); return inTurn(() => control(j)); }
      default: throw new Refused(404, 'Not possible on this phone.');
    }
  }
  return {
    knows: (given) => !!given && same(given, code),
    /** Where the sound behind one of those addresses is, for this server only: { url, type }. Null when it is none, or too old. */
    async stream(text, fresh = false) {
      const m = /^((\d{1,15})\.(\d{1,9})\.(\d{1,15}))\.([\w-]{43})$/.exec(text);
      return m && same(m[5], sign(m[1])) && Date.now() < Number(m[4]) ? linkFor(Number(m[2]), Number(m[3]), fresh) : null;
    },
    async handle(request) {
      try { return { status: 200, body: { success: true, error: null, detail: '', data: (await answer(request)) ?? null } }; }
      catch (e) {
        if (!(e instanceof Refused)) console.error('Failed:', e?.code ?? e?.name); // never the message: it could hold an address with the key
        return { status: e instanceof Refused ? e.status : 500, body: { success: false, error: e.error ?? 'SERVER', detail: e instanceof Refused ? e.message : 'Something went wrong on the server.', data: null } };
      }
    },
  };
}

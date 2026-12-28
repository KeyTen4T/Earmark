// Audiobooks on this computer. The page can't read files (main.js blocks file://), so it asks for a folder or files with
// the system's own dialog, and only audio in what the user picked there is ever listed or served to it. What was picked
// is kept in a file, so the books still play after a restart.
const fs = require('node:fs');
const path = require('node:path');
const { Readable } = require('node:stream');

const TYPES = {
  '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.m4b': 'audio/mp4', '.aac': 'audio/aac', '.ogg': 'audio/ogg', '.oga': 'audio/ogg',
  '.opus': 'audio/ogg', '.flac': 'audio/flac', '.wav': 'audio/wav', '.wma': 'audio/x-ms-wma',
};
const PREFIX = '/local-file/';
const MAX_DEPTH = 6;
const isAudio = (file) => path.extname(file).toLowerCase() in TYPES;

/** `store`: the path of the list of what was picked. `choose(kind)`: shows the dialog, answers paths. */
function createLocalFiles({ store, choose, origin }) {
  const read = () => { try { const v = JSON.parse(fs.readFileSync(store(), 'utf8')); return Array.isArray(v) ? v.filter((p) => typeof p === 'string') : []; } catch { return []; } };
  const allow = (paths) => {
    const file = store(), all = [...new Set([...read(), ...paths])];
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(`${file}.new`, JSON.stringify(all));
    fs.renameSync(`${file}.new`, file);
  };
  /** The real file behind a path, or null unless it is audio in something the user picked. */
  const permitted = (wanted) => {
    let real;
    try { real = fs.realpathSync(wanted); } catch { return null; }
    if (!isAudio(real)) return null;
    return read().some((p) => { try { const r = fs.realpathSync(p); return real === r || real.startsWith(r.endsWith(path.sep) ? r : r + path.sep); } catch { return false; } }) ? real : null;
  };
  const entry = (file, rel) => ({ path: rel.split(path.sep).join('/'), size: fs.statSync(file).size, uri: `${origin}${PREFIX}${encodeURIComponent(file)}` });

  async function list(root) {
    const files = [];
    const walk = async (dir, depth) => {
      for (const e of await fs.promises.readdir(dir, { withFileTypes: true })) {
        if (e.name.startsWith('.')) continue;
        const at = path.join(dir, e.name);
        // A folder inside that may not be read is no reason to lose the others.
        if (e.isDirectory()) { if (depth < MAX_DEPTH) await walk(at, depth + 1).catch(() => {}); }
        else if (e.isFile() && isAudio(e.name)) files.push(entry(at, path.relative(root, at)));
      }
    };
    await walk(root, 0);
    return { root, name: path.basename(root), files };
  }

  return {
    async pick(kind) {
      const picked = await choose(kind === 'files' ? 'files' : 'folder');
      if (!picked?.length) return null;
      if (kind !== 'files') { allow([picked[0]]); return list(picked[0]); }
      const audio = picked.filter(isAudio);
      allow(audio);
      return { root: '', name: '', files: audio.map((f) => entry(f, path.basename(f))) };
    },
    async scan(root) {
      if (!read().includes(root)) throw new Error('That folder was not picked');
      return list(root);
    },
    /** Answers a request for one of these files, or null when it is for something else. */
    serve(request) {
      const { pathname } = new URL(request.url);
      if (!pathname.startsWith(PREFIX)) return null;
      let wanted = '';
      try { wanted = decodeURIComponent(pathname.slice(PREFIX.length)); } catch { /* stays empty */ }
      const file = path.isAbsolute(wanted) ? permitted(wanted) : null;
      if (!file) return new Response('Not found', { status: 404 });
      const { size } = fs.statSync(file);
      const headers = { 'content-type': TYPES[path.extname(file).toLowerCase()], 'accept-ranges': 'bytes' };
      const m = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('range') ?? '');
      let from = 0, to = size - 1;
      if (m && (m[1] || m[2])) {
        if (m[1]) { from = Number(m[1]); if (m[2]) to = Math.min(to, Number(m[2])); } else from = Math.max(0, size - Number(m[2]));
        if (from > to) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${size}` } });
        headers['content-range'] = `bytes ${from}-${to}/${size}`;
      }
      headers['content-length'] = String(Math.max(0, to - from + 1));
      const body = size ? Readable.toWeb(fs.createReadStream(file, { start: from, end: to })) : null;
      return new Response(body, { status: headers['content-range'] ? 206 : 200, headers });
    },
  };
}
module.exports = { createLocalFiles };

// The web version of the app with a made-up account, on this computer only. Nothing in it reaches a real service: the page's
// `fetch` answers for TorBox itself and refuses everything else.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { zipSync, strToU8 } from 'fflate';

/** Ten minutes of near silence. Small, as it is only 8-bit at 2 kHz... which browsers still play. */
function tone(seconds) {
  const rate = 3000, n = seconds * rate, b = Buffer.alloc(44 + n);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34); b.write('data', 36); b.writeUInt32LE(n, 40);
  for (let i = 0; i < n; i++) b[44 + i] = 128 + Math.round(4 * Math.sin(i / 3));
  return b;
}

const FILES = 12, SECONDS = 600, HASH = 'a'.repeat(40);
const paragraphs = Array.from({ length: 150 }, (_, i) => `Paragraph ${i} says that Maria walked to the harbour and counted ${i} boats before supper.`);
const epub = zipSync({
  'META-INF/container.xml': strToU8('<container><rootfiles><rootfile full-path="c.opf"/></rootfiles></container>'),
  'c.opf': strToU8('<package><metadata><dc:title>The Test Book</dc:title></metadata><manifest><item id="a" href="a.xhtml"/></manifest><spine><itemref idref="a"/></spine></package>'),
  'a.xhtml': strToU8(`<html><body>${paragraphs.map((p) => `<p>${p}</p>`).join('')}</body></html>`),
});
const WORDS = paragraphs[0].split(' ').length;
const record = {
  epub: { hash: 'b'.repeat(40), fileId: 1, title: 'The Test Book', paragraphs: paragraphs.length, paragraphsSha1: '' }, timing: 2, created: 1,
  files: Array.from({ length: FILES }, (_, i) => ({ id: i + 1, duration: SECONDS, anchors: paragraphs.map((_p, k) => [k * 4, k, k * WORDS]) })),
};
const torrent = {
  id: 7, hash: HASH, name: 'Jane Tester - The Test Book', size: 1, created_at: '2026-12-01T00:00:00Z', download_finished: true, download_present: true,
  download_state: 'completed', progress: 1,
  files: Array.from({ length: FILES }, (_, i) => { const n = `${String(i + 1).padStart(2, '0')}.mp3`; return { id: i + 1, name: `b/${n}`, short_name: n, size: 2_400_000, mimetype: 'audio/mpeg' }; }),
};

/** Runs in the page before the app. `?nokey` has no account, `?ai` adds an AI key, `?noread` has no read-along, `?kindle` syncs
 *  with a page turned on a Kindle a moment ago, `?build` can build a read-along from an EPUB that is a direct download,
 *  `?sources` finds one book nobody is sharing, `?build&queue` builds on a read-along server that is busy with another book. */
function setUp(torrent, record) {
  const real = window.fetch.bind(window), q = new URLSearchParams(location.search);
  const put = (k, on, v) => (on ? localStorage.setItem(k, v) : localStorage.removeItem(k));
  put('secret:torbox_api_key', !q.has('nokey'), 'made-up');
  put('secret:ai_api_key', q.has('ai'), 'AIza-made-up');
  put(`readalong:${torrent.hash}`, !q.has('noread'), JSON.stringify(record));
  put('ebook_search_url', q.has('build'), '"https://epubs.example/search"');
  put('secret:github_sync_token', q.has('kindle'), 'made-up-github');
  put('sync_gist_id', q.has('kindle'), '"main"');
  put('kindle_gist', q.has('kindle'), '"kindle"');
  put('scrapers', q.has('sources'), JSON.stringify([{ id: 'posts', name: 'Posts', type: 'html', baseUrl: 'https://posts.example',
    search: { url: 'https://posts.example/page/{page}/?s={query|urlencode}' },
    results: { itemRegex: '<h2><a href="(?<href>[^"]+)"[^>]*>(?<title>.*?)</a>', fields: { title: '{title|clean|regex:^(.*) - }', detailUrl: '{href|abs}' } },
    detail: { regex: 'Info Hash:</td>\\s*<td>\\s*([0-9a-fA-F]{40})', fields: { infoHash: '{1|lower}' } } }]));
  window.__gists = {
    main: { 'earmark-sync.json': { content: '' } },
    kindle: {
      'earmark-to-reader.json': { content: '{"v":1,"books":{}}' },
      'earmark-from-reader.json': { content: JSON.stringify({ v: 1, books: { [torrent.hash]: { xp: '/body/DocFragment/body/p[101]/text().12', epub: '', at: Date.now() - 1000 } } }) },
    },
  };
  window.__errors = [];
  addEventListener('error', (e) => window.__errors.push(String(e.message)));
  addEventListener('unhandledrejection', (e) => window.__errors.push(`rejected: ${e.reason?.message ?? e.reason}`));
  window.__saved = {};
  window.earmarkDesktop = {
    backup: { save: async (day, text) => { if (window.__noDisk) throw new Error('disk full'); window.__saved[day] = text; return day; }, remove: async (day) => { delete window.__saved[day]; } },
    readalong: { status: async () => ({ available: false, python: '', script: '' }), readEpub: async () => new Uint8Array(await (await real('/book.epub')).arrayBuffer()), onEvent: () => () => {}, cancel: async () => {} },
  };
  // What the desktop's own dialogs would answer: a folder with two books in it.
  const picked = { root: '/books', name: 'Audiobooks', files: ['Jane Austen/Emma/1.mp3', 'Jane Austen/Emma/2.mp3', 'The Harbour.mp3'].map((p, i) => ({ path: p, size: 2_400_000 + i, uri: `${location.origin}/a.mp3?${i}` })) };
  window.earmarkDesktop.local = { pick: async () => picked, scan: async () => picked };
  if (q.has('build')) {
    Object.assign(window.earmarkDesktop.readalong, {
      status: async () => ({ available: true, python: 'x', script: 'x' }),
      fetchEpub: async (url) => { window.__epubFrom = url; return new Uint8Array(await (await real('/book.epub')).arrayBuffer()); },
      run: async (o) => ({
        version: 1, hash: o.hash, epub: { title: o.title, paragraphs: o.paragraphs.length, words: 9, source: 'paragraphs', paragraphsSha1: '' },
        files: o.fileIds.map((id) => ({ id, name: 'x', duration: 600, anchors: [{ t: 0, para: 0, word: 0, conf: 1 }, { t: 9, para: 2, word: 30, conf: 1 }] })),
      }),
    });
  }
  put('readalong_server_url', q.has('queue') || q.has('kindle'), '"https://readalong.example"');
  put('secret:readalong_server_token', q.has('queue') || q.has('kindle'), 'made-up');
  put('readalong_pending', q.has('queue'), JSON.stringify({ ['9'.repeat(40)]: { jobId: 'old', submittedAt: 1, title: 'The Harbour Book' } }));
  if (q.has('queue')) window.earmarkDesktop.readalong.status = async () => ({ available: false, python: '', script: '' });
  let web = [], sent = [];
  const json = (d, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } });
  window.fetch = async (u, init) => {
    u = String(u?.url ?? u);
    if (q.has('nokey') && u.includes('api.torbox.app')) window.__errors.push(`asked TorBox without an account: ${u}`);
    if ((q.has('nokey') || q.has('charts')) && u.startsWith('https://itunes.apple.com/us/rss/')) return json({ feed: { entry: [{ id: { label: 'https://books.apple.com/1', attributes: { 'im:id': '1' } }, 'im:name': { label: 'The Chart Book' }, 'im:artist': { label: 'Ann Author' } }] } });
    if (u.includes('/torrents/mylist')) return json({ success: true, data: [torrent, ...sent] });
    if (u.includes('/torrents/requestdl')) return json({ success: true, data: `${location.origin}/a.mp3` });
    if (q.has('sources')) {
      const page = (body) => new Response(body, { status: 200, headers: { 'content-type': 'text/html' } });
      if (/^https:\/\/posts\.example\/page\//.test(u)) return page(`<div class="post"><div class="postTitle"><h2><a href="/abss/lonely/" rel="bookmark">The Lonely Book - Nobody</a></h2></div><div class='postMeta'></div></div>`);
      if (u === 'https://posts.example/abss/lonely/') return page(`<table><tr><td>Info Hash:</td>\n<td>${'f'.repeat(40)}</td></tr></table>`);
      if (u.includes('/torrents/checkcached')) return json({ success: true, data: {} });
      if (u.includes('/torrents/torrentinfo')) { window.__lookups = (window.__lookups ?? 0) + 1; return json({ success: true, data: { seeds: 0, peers: 0 } }); }
      if (u.includes('/torrents/createtorrent')) {
        sent = [{ id: 8, hash: 'f'.repeat(40), name: 'The Lonely Book', size: 1, created_at: new Date().toISOString(), download_finished: false, download_present: false,
          download_state: 'metaDL', progress: 0, seeds: 0, peers: 0, files: null }];
        return json({ success: true, data: { torrent_id: 8, hash: 'f'.repeat(40) } });
      }
      if (u.includes('/torrents/controltorrent')) { sent = []; return json({ success: true, data: null }); }
    }
    if (q.has('queue') && u.startsWith('https://readalong.example/')) {
      if (init?.method === 'POST') return json({ id: 'new', status: 'queued', position: 2 });
      if (u.endsWith('/jobs/old')) return json({ id: 'old', status: 'building', position: 1, done: 3, total: 9, partialDone: 0, createdAt: 1, updatedAt: 2 });
      if (u.endsWith('/jobs/new')) return json({ id: 'new', status: 'queued', position: 2, partialDone: 0, createdAt: 3, updatedAt: 3 });
    }
    if (q.has('build')) {
      if (u.startsWith('https://epubs.example/search')) {
        return json({ results: [
          { title: 'The Test Book (epub)', format: 'ebook', infoHash: 'c'.repeat(40), magnetUrl: `magnet:?xt=urn:btih:${'c'.repeat(40)}`, seeders: 3 },
          { title: 'The Test Book, plain file', format: 'ebook', fileType: 'epub', accessType: 'direct', downloadUrl: 'https://www.books.example/1.epub' },
        ] });
      }
      if (u.startsWith('https://raw.githubusercontent.com/')) return json({}, 503); // as the real one does now and then
      if (u === 'https://api.github.com/repos/who/presets/contents/ebooks.json?ref=main') {
        return json({ name: 'More books', contentType: 'ebook', adapters: { search: { request: { method: 'POST', url: 'https://more.example/search' } } } });
      }
      if (u === 'https://api.github.com/repos/who/presets/contents/site.json?ref=main') {
        return json({ id: 'site-ebooks', name: 'A site itself', kind: 'ebook', type: 'json', search: { url: 'https://site.example/find?q={query|urlencode}' },
          results: { path: 'books', fields: { title: '{name}', format: 'epub', fileUrl: '{file}' } } });
      }
      if (u.startsWith('https://site.example/find?q=')) {
        return json({ books: [{ name: `Asked for ${decodeURIComponent(u.split('=')[1])}`, file: 'https://site.example/book.epub' }] });
      }
      if (u === 'https://more.example/search') {
        if (window.__moreDown) return json({}, 503);
        return json({ results: [{ title: 'The Test Book from more', format: 'epub', magnetUrl: `magnet:?xt=urn:btih:${'e'.repeat(40)}`, seeders: 9 }] });
      }
      if (u.includes('/webdl/mylist')) return json({ success: true, data: web });
      if (u.includes('/webdl/createwebdownload')) {
        window.__asked = decodeURIComponent(init.body);
        web = [{ id: 7, hash: 'd'.repeat(32), name: 'x', size: 1, progress: 1, download_finished: true, download_present: true, download_state: 'completed',
          files: [{ id: 0, name: 'x/1.epub', size: 1, mimetype: 'application/epub+zip' }] }];
        return json({ success: true, data: { webdownload_id: 7, hash: 'd'.repeat(32) } });
      }
      if (u.includes('/webdl/requestdl')) return json({ success: true, data: `https://cdn.example/${/web_id=\d+/.exec(u)[0]}` });
    }
    if (q.has('kindle') && u === 'https://readalong.example/readalong/v1/pickups') {
      window.__pickup = JSON.parse(init.body);
      return json({ id: 'e'.repeat(32), code: 'c0de', size: 9, expires: Date.now() + 9e6 });
    }
    const gist = /^https:\/\/api\.github\.com\/gists\/(\w+)$/.exec(u);
    if (gist && q.has('kindle')) {
      const files = window.__gists[gist[1]];
      if (init?.method === 'PATCH') Object.assign(files, JSON.parse(init.body).files);
      return json({ id: gist[1], files });
    }
    if (u.startsWith(location.origin) || u.startsWith('/')) return real(u, init);
    return json({ error: 'made-up account' }, 503);
  };
}

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mp3': 'audio/wav', '.ttf': 'font/ttf', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.css': 'text/css' };

/** Serves `web` (an `expo export --platform web`). Resolves with the address and a way to stop. `extra.script` runs in the page
 *  after the made-up account is there, `extra.files` are served too, by path. */
export function serve(web, port = 0, extra = {}) {
  const root = path.resolve(web);
  const start = `<script>(${setUp})(${JSON.stringify(torrent)},${JSON.stringify(record)});${extra.script ?? ''}</script>`.replace(/<\/(?!script>$)/g, '<\\/');
  const page = fs.readFileSync(path.join(root, 'index.html'), 'utf8').replace('<head>', () => `<head>${start}`);
  const made = { '/a.mp3': tone(SECONDS), '/book.epub': Buffer.from(epub), ...extra.files };
  const server = http.createServer((req, res) => {
    const p = decodeURIComponent(new URL(req.url, 'http://x').pathname), file = path.join(root, p);
    let body = made[p];
    if (!body && file.startsWith(root + path.sep) && fs.existsSync(file) && fs.statSync(file).isFile() && p !== '/index.html') body = fs.readFileSync(file);
    if (!body) { res.setHeader('content-type', 'text/html'); return res.end(page); }
    res.setHeader('content-type', TYPES[path.extname(p)] ?? 'application/octet-stream');
    res.setHeader('accept-ranges', 'bytes');
    const m = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? '');
    if (!m) return res.end(body);
    const a = +m[1], b = Math.min(m[2] ? +m[2] : Infinity, body.length - 1);
    res.writeHead(206, { 'content-range': `bytes ${a}-${b}/${body.length}` });
    res.end(body.subarray(a, b + 1));
  });
  return new Promise((done) => server.listen(port, '127.0.0.1', () => done({ url: `http://127.0.0.1:${server.address().port}/`, stop: () => { server.closeAllConnections(); server.close(); } })));
}

// `node tools/screens/site.mjs <web folder> [port]` keeps it open, to look around by hand.
if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) serve(process.argv[2] ?? 'dist', Number(process.argv[3] ?? 8792)).then((s) => console.log(s.url));

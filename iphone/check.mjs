// Uses the iPhone site in headless Chrome, with made-up books and a made-up TorBox:  node iphone/check.mjs [site] [folder for pictures] [part of one check's name]
// Chrome is not Safari: what iOS does with the phone locked can only be seen on an iPhone.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { open, startChrome, wait } from '../tools/screens/page.mjs';
import { createServer } from './server.mjs';
import { sharedAccount } from './shared-account.mjs';

const [root = 'dist-iphone', shots, only] = process.argv.slice(2);
const no = (ok, what) => { if (!ok) throw new Error(what); };
const listen = (s) => new Promise((r) => s.listen(0, '127.0.0.1', () => r(s.address().port)));

const RATE = 4000;
function wav(seconds) {
  const n = seconds * RATE, b = Buffer.alloc(44 + n, 128);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(RATE, 24); b.writeUInt32LE(RATE, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34); b.write('data', 36); b.writeUInt32LE(n, 40);
  return b;
}
// Where TorBox's files are: another address, which gives a page's script no permission to read them. As the real one.
const sound = wav(40);
const cdn = http.createServer((req, res) => {
  const m = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? '');
  const a = m ? +m[1] : 0, b = m?.[2] ? Math.min(+m[2], sound.length - 1) : sound.length - 1;
  res.writeHead(m ? 206 : 200, { 'content-type': 'audio/wav', 'accept-ranges': 'bytes', 'content-length': b - a + 1, ...(m ? { 'content-range': `bytes ${a}-${b}/${sound.length}` } : {}) });
  res.end(sound.subarray(a, b + 1));
});
const cdnPort = await listen(cdn);
const relayed = [];
const theirs = { id: 4, hash: 'b'.repeat(40), name: 'The Owner’s Book', size: 9e6, created_at: '2026-12-01T00:00:00Z', download_finished: true, download_present: true, download_state: 'cached', progress: 1,
  files: [{ id: 1, name: 'x/01.mp3', size: 9e6, mimetype: 'audio/mpeg' }] };
const book = { id: 5, hash: 'a'.repeat(40), name: 'Jane Tester - The Far Book', size: 9e6, created_at: '2026-12-01T00:00:00Z', download_finished: true, download_present: true, download_state: 'cached', progress: 1,
  files: [1, 2].map((id) => ({ id, name: `The Far Book/0${id}.mp3`, size: sound.length, mimetype: 'audio/mpeg' })) };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'earmark-check-'));
fs.writeFileSync(path.join(dir, 'torbox-key'), 'made-up-key');
fs.writeFileSync(path.join(dir, 'library.json'), JSON.stringify({ v: 1, books: { [book.hash]: { added: Date.now(), own: true, labelled: false } } }));
const account = sharedAccount({ dir, fetchImpl: async (url, init) => {
  relayed.push({ url, auth: init.headers.authorization });
  const json = (data) => new Response(JSON.stringify({ success: true, data }), { headers: { 'content-type': 'application/json' } });
  if (url.includes('/torrents/mylist')) return json([theirs, book]);
  if (url.includes('/requestdl')) return json(`http://localhost:${cdnPort}/${/file_id=(\d+)/.exec(url)[1]}.mp3?token=made-up-key`);
  return json([]);
} });
const code = fs.readFileSync(path.join(dir, 'code'), 'utf8').trim();
// Her setup: a made-up source on a site that, like the real ones, says nothing about being read by a web page.
const source = { id: 'madeup', name: 'Made-up Books', type: 'html', baseUrl: 'https://books.example.org', search: { url: 'https://books.example.org/?s={query|urlencode}' },
  results: { itemRegex: '<a href="([^"]+)">(.*?)</a>', fields: { title: '{2}', detailUrl: '{1|abs}' } }, detail: { regex: 'Hash: ([0-9a-f]{40})', fields: { infoHash: '{1}' } } };
const setup = { sources: [source], disabled: [], ebookSearchUrl: '', ebookServers: [] };
const searched = [];
const site = createServer(root, { account, setup: () => setup, fetchImpl: async (u, init) => {
  if (u.startsWith(`http://localhost:${cdnPort}/`)) return fetch(u, init);
  if (!u.startsWith('https://books.example.org/')) return new Response('{}');
  searched.push(u);
  return new Response('<a href="/emma">Emma Found There</a>', { headers: { 'content-type': 'text/html' } });
} });
const url = `http://127.0.0.1:${await listen(site)}/`;
// Without an account there is no code: only the books on the phone.
const noAccount = createServer(root);
const plainUrl = `http://127.0.0.1:${await listen(noAccount)}/`;
const browser = await startChrome();

/** Answers the next file dialog with these made-up files. */
const answer = (names, seconds) => `(() => {
  const n = ${seconds} * ${RATE}, b = new Uint8Array(44 + n).fill(128); b.set(Uint8Array.from(atob('${Buffer.from(wav(seconds).subarray(0, 44)).toString('base64')}'), (c) => c.charCodeAt(0)));
  HTMLInputElement.prototype.click = function () { const d = new DataTransfer(); for (const x of ${JSON.stringify(names)}) d.items.add(new File([b], x, { type: 'audio/wav' })); this.files = d.files; this.onchange(); };
})()`;
const spy = `(() => { window.__els = new Set(); const p = HTMLMediaElement.prototype.play; HTMLMediaElement.prototype.play = function () { __els.add(this); return p.call(this); }; window.__sounding = () => [...__els].filter((e) => !e.paused && e.src); })()`;
const stored = (p) => p.run(`new Promise((ok) => { const r = indexedDB.open('earmark-files', 1); r.onsuccess = () => { const q = r.result.transaction('files').objectStore('files').getAllKeys(); q.onsuccess = () => ok(q.result.length); }; })`);
const until = async (what, test, ms = 9000) => { for (const end = Date.now() + ms; Date.now() < end; await wait(100)) if (await test()) return; throw new Error(`never: ${what}`); };
const at = (p) => p.run('__sounding()[0]?.currentTime ?? -1');
const addressed = (p) => p.run('__sounding()[0]?.src ?? ""');

const type = (p, text) => p.run(`(() => { document.querySelector('#enter input').value = ${JSON.stringify(text)}; document.querySelector('#enter button').click(); })()`);
/** Opens the app and enters the code. */
const start = async (p) => {
  await p.go('');
  await until('the code is asked for', () => p.run(`!!document.getElementById('enter')`));
  await type(p, code);
  await until('the code is taken', () => p.run(`!document.getElementById('enter')`));
};

const checks = {
  'the launch page greets, goes away by itself, and the app behind it is on paper': async (p) => {
    if (!fs.readFileSync(path.join(root, 'index.html'), 'utf8').includes('id="launch"')) return console.log('     (built without EARMARK_GREETING)');
    await p.go('');
    await wait(1100);
    no(await p.run(`document.fonts.check('40px Launch') && !!document.querySelector('#launch svg')`), 'the page is not there, or not in its own letters');
    await p.picture('launch');
    await until('it is gone', () => p.run(`!document.getElementById('launch')`));
    no(await p.run(`!!document.getElementById('enter')`), 'the code is not asked for');
    await start(p);
    await p.offers(/The Far Book/);
    no(await p.run(`localStorage.getItem('theme')`) === '"paper"', 'not the Paper theme');
    await p.picture('after-launch');
    await p.run(`localStorage.setItem('theme', '"ember"')`);
    await p.go('?again');
    await p.run(`document.getElementById('launch').click()`);
    await until('a tap takes it away', () => p.run(`!document.getElementById('launch')`), 2000);
    no(await p.run(`localStorage.getItem('theme')`) === '"ember"', 'her own choice of theme was undone');
  },
  'books from the phone: added, played on into the next file, kept, and cleared away once removed': async (p) => {
    await p.go('');
    await p.run(spy);
    await p.run(answer(['Emma 01.mp3', 'Emma 02.mp3'], 40));
    await p.picture('empty');
    await p.tap(/^Add audiobooks$/);
    await p.tap(/^Choose audio files$/);
    await p.offers(/^Emma/);
    no(await stored(p) === 2, 'the files were not copied');
    await p.picture('library');
    await p.tap(/^Emma/);
    await until('it plays', async () => await at(p) > 0.5);
    await wait(900);
    await p.picture('player');
    const first = await addressed(p);
    no(first.startsWith('blob:'), `plays ${first}`);
    await p.run('__sounding()[0].currentTime = 38');
    await until('the second file', async () => { const s = await addressed(p); return s && s !== first; });
    await until('it plays on', async () => await at(p) > 0.5);
    no(await at(p) < 20, 'the second file did not start at its beginning');
    no(await p.run('__els.size') === 1, 'another element played, which a locked iPhone would not allow');
    // The end of the book is an end: it must not start over.
    await p.run('__sounding()[0].currentTime = 38');
    await until('the end', async () => await at(p) < 0, 6000);
    await wait(1500);
    no(await at(p) < 0, 'the book went round again');

    await p.go('?again');
    await p.offers(/^Emma/);
    await p.run(spy);
    await p.run('window.confirm = () => true');
    await p.run(`[...document.querySelectorAll('[aria-label^="Emma"]')].pop().dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}))`);
    await p.tap(/^Remove from library$/);
    await wait(500);
    await p.go('?third');
    await p.offers(/^Add audiobooks$/);
    await until('the copies are gone', async () => await stored(p) === 0);
  },
  'a jump to the start is no end': async (p) => {
    await p.go('');
    await p.run(spy);
    await p.run(answer(['Solo 01.mp3', 'Solo 02.mp3'], 40));
    await p.tap(/^Add audiobooks$/);
    await p.tap(/^Choose audio files$/);
    await p.tap(/^Solo/);
    await until('it plays', async () => await at(p) > 0.5);
    const first = await addressed(p);
    await p.run('__sounding()[0].currentTime = 30');
    await wait(800);
    await p.run('__sounding()[0].currentTime = 0');
    await wait(1500);
    no(await addressed(p) === first, 'it went on to the next file');
  },
  'the code sets everything up: TorBox with only their own books, the sources, and nothing secret in an address': async (p) => {
    await p.go('');
    await until('the launch page is gone', () => p.run(`!document.getElementById('launch')`));
    no(await p.run(`!!document.getElementById('enter') && !document.getElementById('root').childElementCount`), 'the app shows without the code');
    await p.picture('code');
    await type(p, 'earmark-wrong');
    await until('a wrong code is refused', async () => /not the right code/.test(await p.text()));
    await type(p, ` ${code} \n`);
    await p.offers(/The Far Book/);
    no(!/Owner/.test(await p.text()), 'the owner’s book shows');
    await p.picture('her-library');
    no(await p.run(`JSON.parse(localStorage.getItem('scrapers')).map((s) => s.id).join()`) === 'madeup', 'the source did not come along');
    const found = await p.run(`fetch('https://books.example.org/?s=emma').then(async (r) => r.url + ' ' + await r.text())`);
    no(found === 'https://books.example.org/?s=emma <a href="/emma">Emma Found There</a>', `the source answered ${found}`);
    await p.run(spy);
    await p.tap(/The Far Book/);
    await until('it streams', async () => await at(p) > 0.5);
    no((await addressed(p)).startsWith(`${url}stream/`), 'the sound did not come through the server, which keeps the key');
    await p.run('__sounding()[0].currentTime = 30');
    await until('it plays on after a jump', async () => await at(p) > 30.3);
    no(relayed.some((r) => /token=made-up-key/.test(r.url)), 'no link was asked for');
    const secrets = await p.run(`performance.getEntriesByType('resource').map((e) => e.name).filter((n) => /made-up-key|earmark-[\\w-]{20}/.test(n))`);
    no(!secrets.length, `the key or code was in an address: ${secrets}`);
    // A source removed here stays away, and the code isn't asked for again.
    await p.run(`localStorage.setItem('scrapers', '[]')`);
    await p.go('?again');
    await p.offers(/The Far Book/);
    no(await p.run(`localStorage.getItem('scrapers')`) === '[]', 'a removed source came back');
  },
  'searching in the app asks the source': async (p) => {
    await start(p);
    await p.offers(/The Far Book/);
    await p.tap(/^(Search|Discover)$/);
    await p.offers(/^(Search|Discover)$/);
    await p.tap(/^My sources$/);
    await wait(400);
    const field = `[...document.querySelectorAll('input')].find((x) => x.offsetParent)`;
    await p.run(`(() => { const i = ${field}; i.focus(); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, 'emma'); i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await wait(200);
    await p.run(`${field}.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, bubbles: true }))`);
    await p.offers(/Emma Found There/).catch(async (e) => { throw new Error(`${e.message}; asked ${searched}; ${(await p.text()).slice(0, 300)}`); });
    no(searched.some((u) => /s=emma/i.test(u)), 'the source was not asked');
    await p.picture('search');
  },
  'without a connection the app still opens': async (p) => {
    await start(p);
    await until('the copy is made', () => p.run('navigator.serviceWorker.ready.then((r) => !!r.active && caches.keys().then((k) => k.length === 1))'), 20000);
    await wait(500);
    down = true;
    try { await p.go('?offline'); await p.offers(/^Library$/); no(await p.run(`!document.getElementById('enter')`), 'the code is asked for again'); } finally { down = false; }
  },
};
let down = false;
site.prependListener('connection', () => {});
const answerAs = site.listeners('request')[0];
site.removeAllListeners('request');
site.on('request', (req, res) => (down ? req.socket.destroy() : answerAs(req, res)));

let failed = 0;
for (const [name, check] of Object.entries(checks)) {
  if (only && !name.includes(only)) continue;
  const p = await open({ port: browser.port, url: /^(books from the phone|a jump)/.test(name) ? plainUrl : url, shots }, 393, 852, shots ? 2 : 1);
  try { await check(p); console.log(`ok   ${name}`); } catch (e) { failed++; console.log(`FAIL ${name}\n     ${e.message}`); await p.picture(`failed-${failed}`).catch(() => {}); } finally { p.close(); }
}
await browser.stop();
for (const s of [site, noAccount, cdn]) { s.closeAllConnections(); s.close(); }
fs.rmSync(dir, { recursive: true, force: true });
process.exit(failed ? 1 : 0);

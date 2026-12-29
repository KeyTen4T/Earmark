// The iPhone site's server: what it passes on, and the second library on one TorBox account.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
// @ts-ignore -- plain JavaScript
import { hostsOf, readSetup } from '../iphone/setup.mjs';
import { accountOf, createServer, linkSecret, relayTarget } from '../iphone/server.mjs';

// @ts-ignore
import { onlyBook, sharedAccount } from '../iphone/shared-account.mjs';
import * as debrid from '../src/debrid';

test('only the catalogue is passed on as it is', () => {
  assert.equal(relayTarget('GET', '/relay/audible/1.0/catalog/products?x=1').href, 'https://api.audible.com/1.0/catalog/products?x=1');
  for (const [method, url] of [
    ['GET', '/relay/torbox/v1/api/torrents/mylist'], ['GET', '/relay/constructor/1.0/catalog/x'], ['GET', '/relay/audible//evil.example/1.0/catalog/'],
    ['GET', '/relay/audible/1.0/catalog/../../user'], ['GET', '/relay/audible/1.0/catalog/%2e%2e/%2e%2e/user'], ['GET', '/relay/audible/1.0/catalog/..%2f..%2fuser'],
    ['GET', '/relay/audible@evil.example/1.0/catalog/x'], ['POST', '/relay/audible/1.0/catalog/products'],
  ]) assert.equal(relayTarget(method, url), null, `${method} ${url}`);
});

const KEY = 'the-owners-key', magnet = (h: string) => `magnet:?xt=urn:btih:${h}`;
const [A, B, C] = ['a', 'b', 'c'].map((x) => x.repeat(40));

/** A made-up TorBox account that both people use. */
function torbox() {
  let next = 10, hidden = false;
  const items: any[] = [];
  const asked: { url: string; auth: string; method: string }[] = [];
  const put = (hash: string, tags: string[] = []) => { const t = { id: next++, hash, name: `Book ${hash[0]}`, size: 5, auth_id: 'private', tags, download_finished: true, download_present: true, progress: 1, files: [{ id: 0, name: 'x/1.mp3', size: 5, s3_path: 'private' }] }; items.push(t); return t; };
  const fetcher = async (url: string, init: any = {}) => {
    const headers = new Headers(init.headers), u = new URL(url), method = init.method ?? 'GET';
    asked.push({ url, auth: headers.get('authorization') ?? '', method });
    const say = (data: any, status = 200, error: string | null = null) => new Response(JSON.stringify({ success: status === 200, error, detail: error ?? '', data }), { status });
    if (headers.get('authorization') !== `Bearer ${KEY}`) return say(null, 401, 'BAD_TOKEN');
    const route = u.pathname.replace('/v1/api', ''), json = () => JSON.parse(init.body), at = (id: number) => items.find((t) => t.id === id);
    if (route === '/torrents/mylist') return say(hidden ? null : structuredClone(items));
    if (route === '/torrents/createtorrent') {
      const hash = /btih:(\w+)/.exec(init.body.get('magnet'))![1], had = items.find((t) => t.hash === hash);
      return say({ torrent_id: (had ?? put(hash)).id, hash });
    }
    if (route === '/torrents/edittorrent') { const j = json(); if (!at(j.torrent_id)) return say(null, 404, 'ITEM_NOT_FOUND'); at(j.torrent_id).tags = j.tags.map((x: string) => x.replace(/[^\w ]/g, '')); return say(null); } // TorBox drops what is no letter
    if (route === '/torrents/controltorrent') { const j = json(); if (j.operation === 'delete') items.splice(items.indexOf(at(j.torrent_id)), 1); return say(null); }
    if (route === '/torrents/requestdl') return say(`https://cdn.example/${u.searchParams.get('torrent_id')}/${u.searchParams.get('file_id')}?token=${KEY}`);
    return say(null, 500, 'UNEXPECTED');
  };
  return { items, asked, put, fetcher, blind: (on: boolean) => { hidden = on; } };
}

async function household(run: (h: any) => Promise<void>) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'earmark-shared-')), box = torbox(), real = globalThis.fetch;
  fs.writeFileSync(path.join(dir, 'torbox-key'), `${KEY}\n`);
  const start = () => sharedAccount({ dir, fetchImpl: box.fetcher });
  let account = start();
  const code = fs.readFileSync(path.join(dir, 'code'), 'utf8').trim();
  const her = async (method: string, route: string, o: any = {}) => {
    const [r, q] = route.split('?');
    const form = o.form && new Response(Object.entries(o.form).reduce((f, [k, v]) => (f.append(k, String(v)), f), new FormData()));
    return account.handle({ method, route: r, query: new URLSearchParams(q), given: 'given' in o ? o.given : code, type: form ? form.headers.get('content-type') : 'application/json',
      body: form ? Buffer.from(await form.arrayBuffer()) : Buffer.from(JSON.stringify(o.json ?? {})) });
  };
  globalThis.fetch = box.fetcher as any;
  try {
    await run({ ...box, dir, code, her, restart: () => { account = start(); },
      hers: async () => (await her('GET', '/torrents/mylist')).body.data.map((t: any) => t.hash),
      his: async () => (await debrid.listBooks(KEY)).map((t) => t.hash),
      sheAdds: (h: string) => her('POST', '/torrents/createtorrent', { form: { magnet: magnet(h) } }),
      sheRemoves: (id: number) => her('POST', '/torrents/controltorrent', { json: { torrent_id: id, operation: 'delete' } }),
    });
  } finally { globalThis.fetch = real; fs.rmSync(dir, { recursive: true, force: true }); }
}

test('one TorBox account, two libraries', () => household(async ({ put, items, his, hers, sheAdds, sheRemoves, restart }) => {
  put(A, ['my own label']);
  assert.deepEqual(await hers(), [], 'she sees his books');
  await sheAdds(B);
  assert.deepEqual(await hers(), [B]);
  assert.deepEqual(await his(), [A], 'he sees hers');

  // She takes one he has: both have it, and his label stays.
  const { body } = await sheAdds(A);
  assert.equal(body.data.torrent_id, items[0].id);
  assert.deepEqual((await hers()).sort(), [A, B]);
  assert.deepEqual(await his(), [A]);
  assert.deepEqual(items[0].tags, ['my own label', 'earmarkshared']);
  restart();
  assert.deepEqual((await hers()).sort(), [A, B], 'forgotten after a restart');

  await sheRemoves(items[0].id); // hers no longer, still his
  assert.deepEqual(await hers(), [B]);
  assert.deepEqual(await his(), [A]);
  assert.deepEqual(items[0].tags, ['my own label']);
  await sheRemoves(items[1].id); // nobody else's: gone
  assert.deepEqual(items.map((t: any) => t.hash), [A]);
}));

test('he adds one of hers, and either can remove it without the other losing it', () => household(async ({ items, his, hers, sheAdds, sheRemoves }) => {
  await sheAdds(B); await hers(); await his();
  const n = items.length;
  await debrid.addMagnet(KEY, magnet(B));
  assert.equal(items.length, n);
  assert.deepEqual(await his(), [B]);
  assert.deepEqual(await hers(), [B]);
  await debrid.deleteTorrent(KEY, items[0].id);
  assert.deepEqual(await his(), []);
  assert.deepEqual(await hers(), [B], 'his removing took hers away');
  await debrid.addMagnet(KEY, magnet(B)); await his();
  await sheRemoves(items[0].id);
  assert.deepEqual(await his(), [B], 'her removing took his away');
  await debrid.deleteTorrent(KEY, items[0].id);
  assert.equal(items.length, 0);
}));

test('he removes one of both before his app has looked', () => household(async ({ put, items, sheAdds, hers }) => {
  put(A); await sheAdds(A); await hers();
  await debrid.deleteTorrent(KEY, items[0].id);
  assert.deepEqual(await hers(), [A]);
  put(B);
  await debrid.deleteTorrent(KEY, items[1].id);
  assert.equal(items.length, 1, 'one of his alone is really removed');
}));

test('her book plays through the server, and the key stays there', () => household(async ({ dir, put, items, fetcher, sheAdds }) => {
  put(A); await sheAdds(B);
  const sound = Buffer.from(Array.from({ length: 5000 }, (_, i) => i % 251)), far: any[] = [];
  let cut = 0, refuse = 0;
  const cdn = async (url: string, init: any) => {
    far.push({ url, ...init });
    if (refuse-- > 0) return new Response('expired', { status: 401 });
    const m = /bytes=(\d+)-(\d*)/.exec(init.headers.range ?? ''), a = m ? +m[1] : 0, b = m?.[2] ? +m[2] : sound.length - 1;
    if (a >= sound.length) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${sound.length}` } });
    const all = sound.subarray(a, b + 1), stop = cut-- > 0 ? 700 : 0;
    const body = new ReadableStream({ start(c) { c.enqueue(new Uint8Array(stop ? all.subarray(0, stop) : all)); if (!stop) c.close(); }, pull(c) { if (stop) c.error(new Error('hung up')); } });
    return new Response(body, { status: m ? 206 : 200, headers: { 'content-type': 'text/html', 'set-cookie': 'a=b', 'content-length': String(all.length), ...(m ? { 'content-range': `bytes ${a}-${b}/${sound.length}` } : {}) } });
  };
  const account = sharedAccount({ dir, fetchImpl: fetcher }), code = fs.readFileSync(path.join(dir, 'code'), 'utf8').trim();
  const server = createServer(dir, { account, secret: linkSecret(dir), fetchImpl: cdn });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as any;
  const get = (p: string, headers: any = {}, method = 'GET') => new Promise<any>((done, fail) => { http.request({ port, host: '127.0.0.1', path: p, headers, method }, (res) => { const parts: Buffer[] = []; res.on('data', (d) => parts.push(d)); res.on('end', () => done({ status: res.statusCode, headers: res.headers, body: Buffer.concat(parts) })); res.on('error', fail); }).on('error', fail).end(); });
  const link = async (id: number, origin = '') => (await account.handle({ method: 'GET', route: '/torrents/requestdl', query: new URLSearchParams({ torrent_id: String(id), file_id: '0' }), given: code, origin })).body.data;
  try {
    assert.equal(await link(items[0].id), null, 'one of his');
    const at = await link(items[1].id);
    assert.ok((await link(items[1].id, 'https://x.example')).startsWith('https://x.example/stream/'));
    const all = await get(at); // no cookie, no headers: as an iPhone's player may ask
    assert.equal(all.status, 200);
    assert.ok(all.body.equals(sound));
    assert.equal(all.headers['content-type'], 'audio/mpeg');
    assert.equal(all.headers['set-cookie'], undefined);
    assert.ok(!JSON.stringify([all.headers, at]).includes(KEY));
    const part = await get(at, { range: 'bytes=100-199' });
    assert.equal(part.status, 206);
    assert.equal(part.headers['content-range'], 'bytes 100-199/5000');
    assert.ok(part.body.equals(sound.subarray(100, 200)));
    assert.equal((await get(at, { range: 'bytes=9000-' })).status, 416);
    assert.equal((await get(at, {}, 'HEAD')).body.length, 0);
    assert.equal((await get(at, {}, 'POST')).status, 405);
    cut = 3; // TorBox hangs up three times on the way
    assert.ok((await get(at, { range: 'bytes=50-' })).body.equals(sound.subarray(50)), 'the rest was not asked for');
    refuse = 1; // a link that ran out
    assert.equal((await get(at)).status, 200);
    refuse = 9;
    const failed = await get(at);
    assert.equal(failed.status, 502);
    assert.ok(!String(failed.body).includes(KEY));
    refuse = 0;

    const before = far.length, [id, file, until, mac] = at.slice('/stream/'.length).split('.');
    for (const bad of ['', 'x', `${items[0].id}.${file}.${until}.${mac}`, `${id}.1.${until}.${mac}`, `${id}.${file}.${+until + 1}.${mac}`, `${id}.${file}.${until}.${'a'.repeat(43)}`, `${id}.${file}.${until}`])
      assert.equal((await get(`/stream/${bad}`)).status, 404, bad);
    const now = Date.now;
    Date.now = () => now() + 13 * 3_600_000;
    try { assert.equal((await get(at)).status, 404, 'too old'); } finally { Date.now = now; }
    assert.equal(far.length, before);
  } finally { server.closeAllConnections(); server.close(); }
}));

test('added by him when his app did not know it was hers yet', () => household(async ({ his, hers, sheAdds }) => {
  await his();
  await sheAdds(C); await hers();
  await debrid.addMagnet(KEY, magnet(C));
  assert.deepEqual(await his(), [C]);
  assert.deepEqual(await hers(), [C]);
}));

test('she can reach nothing of his, and learns nothing about the account', () => household(async ({ put, items, asked, her, sheRemoves, sheAdds, hers }) => {
  put(A);
  for (const given of [undefined, '', 'wrong', KEY]) assert.equal((await her('GET', '/torrents/mylist', { given })).status, 401);
  assert.equal(asked.length, 0, 'TorBox was asked for a stranger');
  assert.equal((await sheRemoves(items[0].id)).status, 404);
  assert.equal((await her('POST', '/torrents/controltorrent', { json: { all: true, operation: 'delete' } })).status, 404);
  assert.equal((await her('GET', `/torrents/requestdl?torrent_id=${items[0].id}&file_id=0`)).status, 404);
  for (const [m, r] of [['PUT', '/torrents/edittorrent'], ['GET', '/user/settings'], ['GET', '/torrents/exportdata'], ['POST', '/webdl/createwebdownload'], ['GET', '/torrents/mylist/../../user/me']]) assert.equal((await her(m, r)).status, 404, r);
  assert.equal(items.length, 1);
  await sheAdds(B);
  await hers();
  const all = [await her('GET', '/torrents/mylist'), await her('GET', '/user/me'), await her('GET', `/torrents/requestdl?torrent_id=${items[1].id}&file_id=0&token=x`)];
  assert.match(all[2].body.data, new RegExp(`^/stream/${items[1].id}\\.0\\.\\d+\\.[\\w-]{43}$`), 'the link with his key went out');
  assert.ok(!/private|the-owners-key|earmark(other|shared)/.test(JSON.stringify(all)), 'something of the owner’s leaked');
}));

test('a book of his that TorBox left out of one answer stays his', async () => {
  for (const look of [true, false]) await household(async ({ put, items, blind, his, hers, sheAdds, sheRemoves }) => {
    put(A).created_at = '2026-01-01T00:00:00Z';
    blind(true); await sheAdds(A); blind(false);
    if (look) await hers();
    await sheRemoves(items[0].id);
    assert.deepEqual(await his(), [A], 'his book was taken for hers');
  });
});

test('a link names one book only', () => {
  assert.equal(onlyBook(`magnet:?dn=x&xt=urn:btih:${A}&xt=urn:btih:${B}&%78t.1=urn:btih:${C}&tr=udp%3A%2F%2Ft`), `magnet:?xt=urn:btih:${A}&dn=x&tr=udp%3A%2F%2Ft`);
  for (const no of ['', `https://evil.example/?xt=urn:btih:${A}`, 'magnet:?dn=x']) assert.equal(onlyBook(no), null, no);
});

test('a page left halfway leaves no file open', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'earmark-half-')), big = path.join(dir, 'big.js');
  fs.writeFileSync(big, Buffer.alloc(30e6));
  const server = createServer(dir);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as any;
  let closed = 0;
  const real = fs.createReadStream;
  (fs as any).createReadStream = (...a: any[]) => (real as any)(...a).on('close', () => { closed++; });
  try {
    await new Promise<void>((r) => { http.get({ port, host: '127.0.0.1', path: '/big.js' }, (res) => { assert.match(String(res.headers['strict-transport-security']), /max-age/); res.once('data', () => { res.destroy(); r(); }); }); });
    for (let i = 0; i < 40 && !closed; i++) await new Promise((r) => setTimeout(r, 50));
    assert.equal(closed, 1);
  } finally { (fs as any).createReadStream = real; server.closeAllConnections(); server.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a damaged list of her books stops the server instead of starting empty', () => household(async ({ dir, sheAdds, restart }) => {
  await sheAdds(B);
  fs.writeFileSync(path.join(dir, 'library.json'), '{"v":1,"bo');
  assert.throws(restart);
}));

test('the site: files, keys as headers, and nothing for other sites', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'earmark-iphone-'));
  fs.mkdirSync(path.join(root, 'site'));
  fs.writeFileSync(path.join(root, 'site', 'index.html'), 'the app');
  fs.writeFileSync(path.join(root, 'secret'), 'not for you');
  const asked: any[] = [];
  let answer = () => new Response('{"success":true}', { headers: { 'content-type': 'application/json', 'set-cookie': 'a=b' } });
  const server = createServer(path.join(root, 'site'), { fetchImpl: async (url: string, init: any) => { asked.push({ url, ...init }); return answer(); },
    account: { handle: async (r: any) => ({ status: 200, body: { method: r.method, route: r.route, file: r.query.get('file_id'), given: r.given, body: String(r.body) } }) } });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as any;
  // Not fetch: it tidies addresses up and refuses the sec- headers.
  const ask = (url: string, headers: Record<string, string> = {}, method = 'GET', body?: Buffer) => new Promise<any>((done, fail) => {
    const req = http.request({ port, host: '127.0.0.1', path: url, method, headers }, (res) => {
      let text = ''; res.on('data', (d) => { text += d; }); res.on('end', () => done({ status: res.statusCode, headers: res.headers, text }));
    });
    req.on('error', fail); req.end(body);
  });
  const own = { 'sec-fetch-site': 'same-origin' };
  try {
    assert.equal((await ask('/')).text, 'the app');
    for (const p of ['/../secret', '/%2e%2e/secret', '/..%2fsecret', '/nothing', '/%00']) assert.notEqual((await ask(p)).status, 200, p);

    const key = { authorization: 'Bearer K', 'x-relay-token': 'K', cookie: 'c=1' };
    assert.equal((await ask('/relay/audible/1.0/catalog/x', key)).status, 403);
    assert.equal((await ask('/relay/torbox/v1/api/x', { ...key, 'sec-fetch-site': 'cross-site' })).status, 403);
    assert.equal(asked.length, 0);

    const ok = await ask('/relay/audible/1.0/catalog/products', { ...own, ...key });
    assert.equal(ok.text, '{"success":true}');
    assert.equal(ok.headers['set-cookie'], undefined);
    assert.equal(asked[0].headers, undefined, 'something of the visitor’s was passed on');
    answer = () => new Response('<script>', { headers: { 'content-type': 'text/html' } });
    assert.equal((await ask('/relay/audible/1.0/catalog/x', own)).headers['content-type'], 'application/octet-stream');
    answer = () => new Response(null, { status: 302, headers: { location: 'http://10.0.0.1/' } });
    assert.equal((await ask('/relay/audible/1.0/catalog/x', own)).status, 502);

    const mine = await ask('/relay/torbox/v1/api/torrents/requestdl?file_id=2', { ...own, ...key }, 'POST', Buffer.from('hi'));
    assert.deepEqual(JSON.parse(mine.text), { method: 'POST', route: '/torrents/requestdl', file: '2', given: 'K', body: 'hi' });
    assert.equal((await ask('/relay/torbox/v1/api/x', own, 'POST', Buffer.alloc(2 * 1024 * 1024))).status, 413);
  } finally { server.closeAllConnections(); server.close(); fs.rmSync(root, { recursive: true, force: true }); }
});

test('nothing is shown without the private link', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'earmark-gate-')), site = path.join(root, 'site');
  fs.mkdirSync(site);
  fs.writeFileSync(path.join(site, 'index.html'), '<link href="/manifest.webmanifest">Hello you');
  fs.writeFileSync(path.join(site, 'manifest.webmanifest'), '{"start_url":"/","scope":"/"}');
  for (const f of ['shell.js', 'sw.js', 'app-icon.png']) fs.writeFileSync(path.join(site, f), f);
  const secret = linkSecret(root);
  assert.equal(linkSecret(root), secret);
  assert.equal(fs.statSync(path.join(root, 'link')).mode & 0o77, 0);
  const server = createServer(site, { secret, account: accountOf(root), fetchImpl: async () => assert.fail('a stranger was served') });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as any;
  const ask = (url: string, headers: any = {}) => new Promise<any>((done) => http.get({ port, host: '127.0.0.1', path: url, headers }, (res) => { let text = ''; res.on('data', (d) => { text += d; }); res.on('end', () => done({ status: res.statusCode, headers: res.headers, text })); }));
  try {
    const own = { 'sec-fetch-site': 'same-origin' };
    for (const u of ['/', '/index.html', '/shell.js', '/sw.js', '/manifest.webmanifest', '/in/', '/in/wrong', `/in/${secret}x`, `/in/${secret}/shell.js`, `/${secret}`, `/?${secret}`, '/relay/audible/1.0/catalog/x', '/relay/torbox/v1/api/user/me']) {
      for (const cookie of ['', '__Host-earmark=wrong', `__Host-earmark=${secret}`]) {
        const r = await ask(u, { ...own, cookie });
        assert.equal(`${r.status} ${r.text}`, '404 Not found', u);
        assert.equal(r.headers['set-cookie'], undefined);
      }
    }
    const page = await ask(`/in/${secret}`);
    assert.match(page.text, /Hello you/);
    const set = page.headers['set-cookie'][0];
    assert.match(set, /Secure; HttpOnly/);
    assert.ok(!set.includes(secret));
    const manifest = await ask(/href="([^"]+)"/.exec(page.text)![1]);
    assert.equal(JSON.parse(manifest.text).start_url, `/in/${secret}`);
    const cookie = set.split(';')[0];
    assert.equal((await ask('/shell.js', { cookie })).text, 'shell.js');
    assert.ok(!(await ask('/', { cookie })).text.includes(secret));
    assert.equal((await ask('/relay/setup', { ...own, cookie })).status, 404);
    const torbox = await ask('/relay/torbox/v1/api/user/me', { ...own, cookie });
    assert.equal(torbox.status, 503);
    assert.match(torbox.text, /not set up/);
  } finally { server.closeAllConnections(); server.close(); fs.rmSync(root, { recursive: true, force: true }); }
});

test('the setup and its sources: only with the code, and only the sites in it', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'earmark-setup-'));
  fs.writeFileSync(path.join(dir, 'torbox-key'), 'the-owners-key');
  const source = (url: string, more = {}) => ({ id: url, name: 'x', type: 'html', search: { url: `${url}/?s={query}`, headers: { 'x-extra': '1' } }, results: { fields: { title: '{1}' } }, detail: { fields: {} }, ...more });
  const file = { app: 'earmark', kind: 'setup', version: 1, data: { sources: [source('https://books.example.org'), source('http://192.168.1.5:9117'), source('http://readalong-server:8080'), source('http://localhost')], disabled: ['a'], ebookSearchUrl: '', ebookServers: [{ url: 'https://epubs.example.net/find', name: 'E' }] } };
  fs.writeFileSync(path.join(dir, 'setup.json'), JSON.stringify(file));
  assert.deepEqual([...hostsOf(readSetup(dir))].filter((h) => !h.startsWith('www.')), ['books.example.org', 'epubs.example.net']);
  const asked: any[] = [];
  let answer = (_u: string) => new Response('<b>found</b>', { headers: { 'content-type': 'text/html', 'set-cookie': 'a=b' } });
  const server = createServer(dir, { account: accountOf(dir), setup: () => readSetup(dir), fetchImpl: async (url: string, init: any) => { asked.push({ url, ...init }); return answer(url); } });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as any;
  const ask = (url: string, headers: any = {}, method = 'GET', body = '') => new Promise<any>((done) => { http.request({ port, host: '127.0.0.1', path: url, method, headers: { 'sec-fetch-site': 'same-origin', ...headers } }, (res) => { let text = ''; res.on('data', (d) => { text += d; }); res.on('end', () => done({ status: res.statusCode, headers: res.headers, text })); }).end(body); });
  try {
    const far = { 'x-far-address': 'https://books.example.org/?s=emma' };
    assert.equal((await ask('/relay/setup')).status, 401);
    const token = { 'x-relay-token': fs.readFileSync(path.join(dir, 'code'), 'utf8').trim() };
    for (const h of [far, { ...far, 'x-relay-token': 'wrong' }]) assert.equal((await ask('/relay/source', h)).status, 401);
    assert.equal((await ask('/relay/source', { ...token, ...far, 'sec-fetch-site': 'cross-site' })).status, 403);
    const got = await ask('/relay/setup', token);
    assert.equal(JSON.parse(got.text).sources.length, 4);
    assert.ok(!/the-owners-key/.test(got.text));
    for (const a of ['', 'x', 'http://192.168.1.5:9117/', 'http://readalong-server:8080/', 'http://localhost/', 'https://books.example.org.evil.com/', 'https://books.example.org@evil.com/', 'https://u:p@books.example.org/', 'https://books.example.org:8443/', 'file:///etc/passwd'])
      assert.equal((await ask('/relay/source', { ...token, 'x-far-address': a })).status, 403, a);
    assert.equal(asked.length, 0);

    const ok = await ask('/relay/source', { ...token, ...far, cookie: 'c=1' });
    assert.equal(ok.text, '<b>found</b>');
    assert.equal(ok.headers['content-type'], 'application/octet-stream');
    assert.equal(ok.headers['set-cookie'], undefined);
    assert.deepEqual(Object.keys(asked[0].headers).sort(), ['user-agent', 'x-extra']);
    answer = (u) => (/moved/.test(u) ? new Response('there') : new Response(null, { status: 301, headers: { location: '/moved' } }));
    const moved = await ask('/relay/source', { ...token, ...far });
    assert.equal(moved.text, 'there');
    assert.equal(moved.headers['x-far-address'], 'https://books.example.org/moved');
    answer = () => new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/' } });
    const before = asked.length;
    assert.equal((await ask('/relay/source', { ...token, ...far })).status, 403);
    assert.equal(asked.length, before + 1);

    fs.writeFileSync(path.join(dir, 'setup.json'), '{"app":');
    assert.deepEqual(JSON.parse((await ask('/relay/setup', token)).text).sources, []);
  } finally { server.closeAllConnections(); server.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

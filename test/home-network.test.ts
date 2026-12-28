import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { homePermit, homeServer, permittedHome, publicAddress, publicCover, serverOf, setHomePermits } from '../src/scrapers/home-network';
import { runSearch, fetchDetail, resolveMagnet, validateScraper } from '../src/scrapers/engine';
import { LIBRIVOX } from '../src/scrapers/builtin';
import { POST_SITE } from './post-site';

const { isHome, redirectGuard } = createRequire(import.meta.url)('../desktop/home-network.js');

const HOME = [
  'http://192.168.1.1/admin', 'HTTPS://10.0.0.1', 'http://172.16.0.9', 'http://172.31.255.255:8080/x', 'http://127.0.0.1:9117', 'http://169.254.1.1',
  'http://100.100.1.1', 'http://0.0.0.0', 'http://255.255.255.255', 'http://localhost:3000', 'http://nas', 'http://nas.local/', 'http://router.lan',
  'http://a.localhost', 'http://fritz.box', 'http://x.home.arpa', 'http://192.168.1.1./', 'http://nas.local.',
  // Other spellings of the same addresses.
  'http://3232235777', 'http://0xc0a80101/', 'http://192.168.257', 'http://0300.0250.1.1', 'http://127.1', 'http://user:pw@192.168.1.1', 'http://a.com@192.168.1.1/',
  'http:/192.168.1.1', 'http:\\\\192.168.1.1\\x', 'http://192.168.1.1\\@a.com/', 'http://192.168.1.1#@a.com', 'http://192.168\t.1.1', ' http://192.168.1.1',
  'http://%31%39%32.168.1.1', 'http://\uff11\uff19\uff12.168.1.1', 'http://192\u3002168\u30021\u30021', 'http://192.168.1\u200b.1', 'http://loc\u00adalhost.local',
  'http://[::1]/', 'http://[::]', 'http://[fe80::1]', 'http://[fd00::1]:80', 'http://[::ffff:192.168.1.1]', 'http://[::ffff:c0a8:101]', 'http://[64:ff9b::c0a8:101]', 'http://[2002:c0a8:101::]',
];
const PUBLIC = ['https://archive.org/x', 'https://posts.example/page/1/?s=a', 'http://8.8.8.8/', 'http://172.32.0.1', 'http://192.169.1.1', 'http://100.128.0.1',
  'https://a.pages.dev:8443/s?u=http://192.168.1.1', 'https://b\u00fccher.example/', 'https://my_host.example.com', 'https://localhost.example.com', 'https://[2606:4700::1111]/', 'https://1337x.to'];

test('a source may use addresses on the public internet only, however a home address is written', () => {
  for (const u of HOME) assert.equal(publicAddress(u), false, u);
  for (const u of PUBLIC) assert.equal(publicAddress(u), true, u);
  for (const u of ['', 'file:///etc/passwd', 'ftp://a.com', '//a.com/x', 'http://', 'http://a..com']) assert.equal(publicAddress(u), false, u);
  assert.equal(publicCover('data:image/png;base64,AA'), 'data:image/png;base64,AA');
  for (const u of ['http://192.168.1.1/reboot', 'file:///x.png', 'content://x', undefined]) assert.equal(publicCover(u), undefined);
});

test('searches, book pages, torrents and covers of a source all stay off the home network', async () => {
  const asked: string[] = [];
  const reply = (body: string, url?: string) => async (u: string) => { asked.push(u); const r = new Response(body); if (url) Object.defineProperty(r, 'url', { value: url }); return r; };
  const def = (url: string) => validateScraper({ id: 'x', name: 'X', type: 'json', search: { url }, results: { fields: { title: '{t}', cover: '{c}', detailUrl: '{d}' } }, detail: { fields: { infoHash: '{h}' } } });
  const item = (over: object) => ({ id: '1', scraperId: 'x', scraperName: 'X', title: 't', vars: {}, ...over });
  const ok = def('https://a.example/{query}');
  await assert.rejects(runSearch(def('http://192.168.1.5:9117/{query}'), 'q', reply('[]')), /home network/);
  await assert.rejects(fetchDetail(ok, item({ detailUrl: 'http://192.168.1.1/reboot' }), reply('')), /home network/);
  await assert.rejects(resolveMagnet(ok, item({ torrentUrl: 'http://nas.local/a.torrent' }), reply('')), /home network/);
  assert.deepEqual(asked, []);
  // A public site that sent the request on: the answer is not used.
  await assert.rejects(runSearch(ok, 'q', reply('[]', 'http://192.168.1.1/')), /home network/);
  const [a, b] = await runSearch(ok, 'q', reply(JSON.stringify([{ t: 'A', c: 'http://10.0.0.1/x.jpg', d: 'https://a.example/1' }, { t: 'B', c: 'https://a.example/b.jpg', d: 'https://a.example/2' }]), 'https://a.example/q'));
  assert.deepEqual([a.title, a.cover, b.cover], ['A', undefined, 'https://a.example/b.jpg']);
  for (const s of [LIBRIVOX, POST_SITE]) assert.ok(publicAddress(s.search.url), s.name);
});

test('the desktop stops a public site from sending a request on to the home network', () => {
  for (const u of HOME.filter((h) => { try { return !!new URL(h); } catch { return false; } })) assert.equal(isHome(u), true, u);
  for (const u of PUBLIC) assert.equal(isHome(u), false, u);
  const g = redirectGuard();
  assert.equal(g.before({ id: 1, url: 'http://192.168.1.9/readalong/v1/jobs', resourceType: 'xhr' }), false); // the user's own server
  assert.equal(g.before({ id: 2, url: 'http://192.168.1.1/reboot', resourceType: 'image' }), true);
  assert.equal(g.before({ id: 3, url: 'https://a.example/', resourceType: 'xhr' }), false);
  assert.equal(g.before({ id: 3, url: 'http://192.168.1.1/', resourceType: 'xhr' }), true);
  g.after({ id: 3 });
  assert.equal(g.before({ id: 3, url: 'http://192.168.1.1/', resourceType: 'xhr' }), false);
});

test('a source the user allowed reaches its own server at home and nothing else there', async () => {
  const asked: string[] = [];
  const fetcher = async (u: string) => { asked.push(u); return new Response(JSON.stringify([{ t: 'A', c: 'http://192.168.1.5:9117/a.jpg', u: 'http://192.168.1.5:9117/a.torrent' }])); };
  const mine = (over: object = {}) => validateScraper({ id: 'jackett', name: 'Mine', type: 'json', search: { url: 'http://192.168.1.5:9117/s?q={query}' }, results: { fields: { title: '{t}', cover: '{c}', torrentUrl: '{u}' } }, ...over });
  const item = (torrentUrl: string) => ({ id: '1', scraperId: 'jackett', scraperName: 'Mine', title: 't', vars: {}, torrentUrl });
  try {
    await assert.rejects(runSearch(mine(), 'q', fetcher), /open it in Settings/);
    // The file cannot give itself permission.
    await assert.rejects(runSearch(mine({ homeAllowed: true, sources_home: true }), 'q', fetcher), /open it in Settings/);
    assert.deepEqual(asked, []);
    setHomePermits({ jackett: homePermit(mine()) });
    const [r] = await runSearch(mine(), 'q', fetcher);
    assert.equal(r.title, 'A');
    assert.equal(r.cover, undefined);
    asked.length = 0;
    for (const u of ['http://192.168.1.1/', 'http://192.168.1.5/', 'http://192.168.1.5:80/', 'https://192.168.1.5:9117/', 'http://localhost:9117/', 'http://192.168.1.5:9117@192.168.1.1/',
      'http://192.168.1.5:9117\\@192.168.1.1/', 'http://192.168.1.5:91177/', 'file:///etc/passwd']) await assert.rejects(resolveMagnet(mine(), item(u), fetcher), /home network|http/, u);
    await assert.rejects(resolveMagnet(undefined, item('http://192.168.1.5:9117/a.torrent'), fetcher), /home network/);
    assert.deepEqual(asked, []);
    // Its server sends the request on to the router: the answer is not used.
    await assert.rejects(runSearch(mine(), 'q', async () => { const x = new Response('[]'); Object.defineProperty(x, 'url', { value: 'http://192.168.1.1/' }); return x; }), /home network/);
    // Replaced by an import, even one naming the same server: blocked until allowed again. So is another id.
    assert.equal(permittedHome(mine({ description: 'changed' })), null);
    assert.equal(permittedHome(mine({ id: 'other' })), null);
    assert.equal(permittedHome(mine({ id: 'constructor' })), null);
    // Saved and read back, with its keys in another order, it is the same source.
    assert.equal(permittedHome(Object.fromEntries(Object.entries(JSON.parse(JSON.stringify(mine()))).reverse()) as never), 'http://192.168.1.5:9117');
  } finally { setHomePermits({}); }
});

test('only a plainly written server can be allowed', () => {
  assert.equal(serverOf('HTTP://NAS.local:80/x'), 'http://nas.local');
  assert.equal(serverOf('https://[fd00::1]:8443?q'), 'https://[fd00::1]:8443');
  for (const url of ['http://{query}/', 'http://{query}.lan/', 'http://192.168.1.{query}/', 'http://192.168.1.5:{query}/', 'http://a@192.168.1.5/', 'http://192.168.1.5\\x', '{query}', 'file:///x'])
    assert.equal(homeServer({ search: { url } }), null, url);
  assert.equal(homeServer({ search: { url: 'https://archive.org/?q={query}' } }), null);
});

test('an answer far too large to be a torrent file is refused before it is read', async () => {
  let read = false;
  const huge = async () => ({ ok: true, status: 200, url: 'https://a.example/a.torrent', headers: new Headers({ 'content-length': String(5 * 1024 ** 3) }), arrayBuffer: async () => { read = true; return new ArrayBuffer(0); } }) as unknown as Response;
  await assert.rejects(resolveMagnet(undefined, { id: '1', scraperId: 'x', scraperName: 'X', title: 't', vars: {}, torrentUrl: 'https://a.example/a.torrent' }, huge), /too large/);
  assert.equal(read, false);
});

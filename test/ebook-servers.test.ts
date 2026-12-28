import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dropServer, listServers, parseEbookServers, putServer, replacedBy, serverId, type EbookServerState } from '../src/readalong/ebook-servers';
import { presetLink, queriesFor, searchServers, searchSource, serverFromFile, serverFromPreset } from '../src/readalong/ebookSearch';
import { githubApi, readRemoteFile } from '../src/scrapers/remote-file';
import { providerToScraper } from '../src/scrapers/provider';
import { emptyDoc, mergeDocs, parseDoc } from '../src/sync/merge';

const A = 'https://a.example/search', B = 'https://b.example/search', C = 'https://c.example/search';
const none: EbookServerState = { first: '', saved: {} };
const urls = (s: EbookServerState) => listServers(s).map((x) => x.url);

test('the one address of an older version is a server in the list', () => {
  assert.deepEqual(listServers({ first: A, saved: {} }), [{ url: A, name: 'a.example' }]);
  assert.deepEqual(listServers(none), []);
});

test('adding keeps the first address for older versions, and removing it passes that on', () => {
  let s = putServer(none, { url: B, name: ' Bee ' }, null, 1);
  assert.equal(s.first, B);
  s = putServer(s, { url: A, name: '' }, null, 2);
  assert.equal(s.first, B);
  assert.deepEqual(listServers(s), [{ url: A, name: 'a.example' }, { url: B, name: 'Bee' }]);
  s = dropServer(s, B, 3);
  assert.equal(s.first, A);
  assert.deepEqual(urls(s), [A]);
  s = dropServer(s, A, 4);
  assert.deepEqual([s.first, urls(s)], ['', []]);
});

test('an address set by an older version can be named, moved and removed', () => {
  const old = { first: A, saved: {} };
  assert.deepEqual(listServers(putServer(old, { url: A, name: 'Mine' }, A, 1)), [{ url: A, name: 'Mine' }]);
  const moved = putServer(old, { url: C, name: 'Mine' }, A, 1);
  assert.deepEqual([moved.first, urls(moved)], [C, [C]]);
  assert.deepEqual(urls(dropServer(old, A, 1)), []);
});

test('sync: servers added on two devices both stay, a removal wins over the older entry, junk is dropped', () => {
  const doc = (s: EbookServerState) => ({ ...emptyDoc(), ebookServers: s.saved });
  const one = putServer(none, { url: A, name: 'A' }, null, 1), two = putServer(none, { url: B, name: 'B' }, null, 2);
  const both = mergeDocs(doc(one), doc(two));
  assert.deepEqual(Object.keys(both.ebookServers).sort(), [A, B]);
  assert.deepEqual(mergeDocs(doc(two), doc(one)).ebookServers[A], both.ebookServers[A]);
  assert.equal(mergeDocs(both, doc(dropServer(one, A, 5))).ebookServers[A].value, null);
  assert.deepEqual(parseDoc({ v: 1 }).ebookServers, {});
  assert.deepEqual(parseEbookServers({ [A]: { value: { name: 5 }, updated: 'x' }, 'file:///x': { value: { name: 'n' }, updated: 1 }, [B]: 3, [C]: { value: null, updated: 2 } }),
    { [A]: { value: { name: '' }, updated: 0 }, [C]: { value: null, updated: 2 } });
  assert.deepEqual(parseEbookServers([1]), {});
  assert.equal(serverId(A), `epub:${A}`);
});

const hash = (c: string) => c.repeat(40);
const magnet = (c: string) => `magnet:?xt=urn:btih:${hash(c)}`;
/** Answers per server: rows, or a status to fail with. */
const servers = (by: Record<string, object[] | number>) => (async (url: string) => {
  const r = by[url];
  return typeof r === 'number' ? { ok: false, status: r } : { ok: true, status: 200, json: async () => ({ results: r }) };
}) as unknown as typeof fetch;
const list = [{ url: A, name: 'A' }, { url: B, name: 'B' }];

test('all servers are asked, and the same EPUB found twice shows once, as the one that can be added', async () => {
  const { results, failed } = await searchServers(list, 'x', '', { fetchImpl: servers({
    [A]: [{ title: 'one', format: 'epub', infoHash: hash('a') }, { title: 'a pdf', format: 'pdf', infoHash: hash('c') }],
    [B]: [{ title: 'one again', format: 'epub', magnetUrl: magnet('a') }, { title: 'two', fileType: 'epub', accessType: 'direct', url: 'https://x.example/2' }],
  }) });
  assert.deepEqual(results.map((r) => r.title), ['one again', 'two']);
  assert.deepEqual(failed, []);
});

test('a server that is down is named and does not hold back the others; all down is an error', async () => {
  const some = await searchServers(list, 'x', '', { fetchImpl: servers({ [A]: 503, [B]: [{ title: 'two', format: 'epub', infoHash: hash('b') }] }) });
  assert.deepEqual([some.results.length, some.failed], [1, ['A']]);
  await assert.rejects(searchServers(list, 'x', '', { fetchImpl: servers({ [A]: 503, [B]: 500 }) }), /None of your 2 EPUB servers answered.*50/);
  await assert.rejects(searchServers(list.slice(0, 1), 'x', '', { fetchImpl: servers({ [A]: 503 }) }), /^Error: Ebook search failed \(HTTP 503\)/);
});

test('a link to a preset file is told from a search address, and GitHub’s page about one is followed to it', () => {
  assert.equal(presetLink(A), null);
  assert.equal(presetLink('https://x.example/p.json?v=1'), 'https://x.example/p.json?v=1');
  assert.equal(presetLink(' https://github.com/who/what/blob/main/ebooks.json '), 'https://raw.githubusercontent.com/who/what/main/ebooks.json');
});

test('a preset file gives its server, unless it is for audiobooks or can’t be used', () => {
  const preset = (over: object = {}, req: object = {}) => ({ name: ' Books ', contentType: 'ebook', adapters: { search: { request: { method: 'POST', url: A, ...req } } }, ...over });
  assert.deepEqual(serverFromPreset(preset()), { url: A, name: 'Books' });
  assert.throws(() => serverFromPreset(preset({ contentType: 'audiobook' })), /under Sources/);
  assert.throws(() => serverFromPreset(preset({}, { method: 'GET' })), /doesn’t know/);
  assert.throws(() => serverFromPreset(preset({}, { url: `${A}?q={TITLE}` })), /doesn’t know/);
  assert.throws(() => serverFromPreset(preset({}, { url: 'http://192.168.1.2/search' })), /home network/);
  for (const junk of [null, [], {}, 'x']) assert.throws(() => serverFromPreset(junk), /doesn’t describe/);
  assert.throws(() => providerToScraper(preset()), /under EPUB servers/); // the other way round
});

test('a file link never reaches this device or the home network, also not through a redirect', async () => {
  let asked = 0;
  const f = (url: string) => (async () => { asked++; return { ok: true, status: 200, url, text: async () => 'x' }; }) as unknown as typeof fetch;
  for (const link of ['http://192.168.1.2/a.json', 'http://localhost:8080/a.json', 'http://nas/a.json']) await assert.rejects(readRemoteFile(link, f(link)), /home network/);
  assert.equal(asked, 0);
  await assert.rejects(readRemoteFile('https://x.example/a.json', f('http://10.0.0.1/a.json')), /home network/);
  assert.equal(await readRemoteFile('https://x.example/a.json', f('https://y.example/a.json')), 'x');
});

test('a file on GitHub is asked of its API when the raw address fails, but not when the file is missing', async () => {
  const raw = 'https://raw.githubusercontent.com/who/what/main/dir/a.json', api = 'https://api.github.com/repos/who/what/contents/dir/a.json?ref=main';
  assert.equal(githubApi(raw), api);
  assert.equal(githubApi('https://raw.githubusercontent.com/who/what/refs/heads/main/dir/a.json'), api);
  assert.equal(githubApi('https://x.example/a.json'), null);
  const site = (by: Record<string, string | number>) => {
    const asked: string[] = [];
    const f = (async (u: string) => {
      asked.push(u);
      const r = by[u];
      if (r === undefined) throw new Error('offline');
      return typeof r === 'number' ? { ok: false, status: r } : { ok: true, status: 200, text: async () => r };
    }) as unknown as typeof fetch;
    return { f, asked };
  };
  const page = 'https://github.com/who/what/blob/main/dir/a.json';
  const down = site({ [raw]: 503, [api]: 'yes' });
  assert.equal(await readRemoteFile(page, down.f), 'yes');
  assert.deepEqual(down.asked, [raw, api]);
  const fine = site({ [raw]: 'yes' });
  assert.equal(await readRemoteFile(page, fine.f), 'yes');
  assert.deepEqual(fine.asked, [raw]);
  const gone = site({ [raw]: 404 });
  await assert.rejects(readRemoteFile(page, gone.f), /no file at that link/);
  assert.equal(gone.asked.length, 1);
  await assert.rejects(readRemoteFile(page, site({ [raw]: 503, [api]: 403 }).f), /HTTP 503.*Try again/);
  await assert.rejects(readRemoteFile('https://x.example/a.json', site({}).f), /Couldn’t reach that link/);
});

const file = (n: string) => serverFromFile(readFileSync(new URL(`../scrapers/ebooks-${n}.json`, import.meta.url), 'utf8'));
/** A site that notes what it was asked and answers by the number of the question. */
const asked = (answers: object[]) => {
  const seen: { url: string; body?: any }[] = [];
  const f = (async (url: string, init: any) => {
    seen.push({ url, body: init?.body && JSON.parse(init.body) });
    const a = answers[Math.min(seen.length, answers.length) - 1];
    return { ok: true, status: 200, json: async () => a, text: async () => (a as any).text };
  }) as unknown as typeof fetch;
  return { f, seen };
};

test('the questions for a site go from the full title with the author to the title alone', () => {
  assert.deepEqual(queriesFor('Dune', 'Frank Herbert'), ['Dune Frank Herbert', 'Dune']);
  assert.deepEqual(queriesFor('Frankenstein; or, The Modern Prometheus', 'Mary Shelley, Someone Else'),
    ['Frankenstein or The Modern Prometheus Mary Shelley', 'Frankenstein Mary Shelley', 'Frankenstein or The Modern Prometheus']);
  assert.deepEqual(queriesFor('Emma', ''), ['Emma']);
  assert.deepEqual(queriesFor('', ''), []);
});

test('Knaben ebooks: asked directly, only EPUBs kept, and asked again when there are none', async () => {
  const s = file('knaben');
  assert.deepEqual([s.url, s.name], ['https://api.knaben.org/v1', 'Knaben']);
  const { f, seen } = asked([
    { hits: [{ title: 'Emma [PDF]', bytes: 1, seeders: 9, hash: hash('B'), magnetUrl: magnet('b') }] },
    { hits: [{ title: 'Emma &amp; more (epub)', bytes: 1048576, seeders: 3, hash: hash('A'), magnetUrl: magnet('a') }] },
  ]);
  const { results, failed } = await searchServers([s], 'Emma', 'Jane Austen', { fetchImpl: f });
  assert.deepEqual(seen.map((x) => x.body.query), ['Emma Jane Austen', 'Emma']);
  assert.deepEqual(seen[0].body.categories, [9001000]);
  assert.deepEqual(failed, []);
  assert.deepEqual(results.map((r) => [r.title, r.seeders, r.sizeLabel, r.infoHash, r.magnet, r.direct]),
    [['Emma & more (epub)', 3, '1.0 MB', hash('a'), magnet('a'), undefined]]);
});

test('TorrentCSV ebooks: asked for EPUBs, with a magnet made from the hash', async () => {
  const { f, seen } = asked([{ torrents: [{ name: 'Emma & co EPUB', infohash: hash('c'), size_bytes: 1048576, seeders: 4 }] }]);
  const [r] = await searchSource(file('torrentcsv').source!, 'Emma', 'Jane Austen', f);
  assert.match(seen[0].url, /q=Emma%20Jane%20Austen%20epub$/);
  assert.ok(r.magnet!.startsWith(`magnet:?xt=urn:btih:${hash('c')}&dn=Emma%20%26%20co%20EPUB&tr=udp`));
  assert.equal(r.seeders, 4);
});

test('Gutenberg ebooks: each book is a direct download, and audiobooks and other entries are left out', async () => {
  const entry = (id: string, title: string, by: string, picture: string) =>
    `<entry>\n<updated>x</updated>\n<id>https://www.gutenberg.org/ebooks${id}</id>\n<title>${title}</title>\n<content type="text">${by}</content>\n<link type="image/png" href="data:image/png;base64,${picture}"/>\n</entry>\n`;
  const { f } = asked([{ text: `<feed>${entry('/search.opds/?query=x', 'Sort by title', '', 'AAAB')}${entry('/84.opds', 'Emma &amp; co', 'Jane Austen', 'AAAB')}`
    + `${entry('/20038.opds', 'Emma', 'Jane Austen', 'GXRQAAAAZiS0dEAP8A')}${entry('/99.opds', 'Many books', '949 downloads', 'AAAB')}</feed>` }]);
  const found = await searchSource(file('gutenberg').source!, 'Emma', 'Jane Austen', f);
  assert.deepEqual(found.map((r) => [r.title, r.format, r.direct, r.seeders, r.magnet]), [
    ['Emma & co — Jane Austen', 'epub', 'https://www.gutenberg.org/ebooks/84.epub3.images', null, undefined],
    ['Many books', 'epub', 'https://www.gutenberg.org/ebooks/99.epub3.images', null, undefined],
  ]);
});

test('an ebook file is told from an audiobook one, and may not point home', () => {
  const src = file('knaben').source!;
  assert.throws(() => serverFromFile(JSON.stringify({ ...src, kind: undefined })), /under Sources/);
  assert.throws(() => serverFromFile(JSON.stringify({ ...src, search: { url: 'http://192.168.1.2/?q={query}' } })), /public internet/);
  assert.throws(() => serverFromFile(JSON.stringify({ ...src, results: { ...src.results, fields: { title: '{title}' } } })), /fileUrl/);
  assert.throws(() => serverFromFile('<html>'), /valid JSON/);
  assert.throws(() => serverFromFile('null'), /doesn’t describe/);
});

test('a file’s link home or to another scheme is never offered', async () => {
  const src = { ...file('knaben').source!, id: 'x' };
  src.results = { path: 'hits', fields: { title: '{t}', format: 'epub', fileUrl: '{u}' } };
  const { f } = asked([{ hits: [{ t: 'a', u: 'http://192.168.1.2/a.epub' }, { t: 'b', u: 'file:///etc/passwd' }, { t: 'c', u: 'https://ok.example/c.epub' }] }]);
  assert.deepEqual((await searchSource(src, 'x', '', f)).map((r) => r.title), ['c']);
});

test('a server with a source file is never the one older versions ask', () => {
  const k = file('knaben'), g = file('gutenberg');
  let s = putServer(none, k, null, 1);
  assert.deepEqual([s.first, listServers(s)[0].source?.id], ['', 'knaben-ebooks']);
  s = putServer(s, { url: A, name: 'A' }, null, 2);
  assert.equal(s.first, A);
  s = putServer(s, g, null, 3);
  assert.equal(dropServer(s, A, 4).first, '');
  assert.equal(putServer(s, g, A, 4).first, '');
  assert.equal(replacedBy(listServers(s), { ...k, url: C, source: { ...k.source!, search: { url: C } } })?.url, k.url);
  assert.equal(replacedBy(listServers(s), { url: B, name: 'B' }), undefined);
  // It comes back whole from sync and storage; one whose source is broken or for another address is dropped.
  const kept = parseEbookServers(JSON.parse(JSON.stringify(s.saved)));
  assert.deepEqual(kept, s.saved);
  assert.deepEqual(parseEbookServers({ [A]: { value: { name: 'x', source: k.source }, updated: 1 }, [B]: { value: { name: 'x', source: 5 }, updated: 1 } }), {});
});

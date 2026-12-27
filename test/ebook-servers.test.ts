import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dropServer, listServers, parseEbookServers, putServer, serverId, type EbookServerState } from '../src/readalong/ebook-servers';
import { presetLink, searchServers, serverFromPreset } from '../src/readalong/ebookSearch';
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

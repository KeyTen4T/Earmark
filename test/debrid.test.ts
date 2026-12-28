import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as debrid from '../src/debrid';
import { flatten } from '../src/debrid/alldebrid';
import { idFromHash } from '../src/debrid/common';
import { groupFiles, madeUpHash } from '../src/debrid/premiumize';
import { carryProgress, placeIndex } from '../src/progress-carry';
import { chapterList, prepStatus } from '../src/torbox';

const H = 'ab'.repeat(20), DEAD = 'cd'.repeat(20);
type Call = { method: string; path: string; body: string; auth: string };

/** Runs `job` with fetch answered by `reply`, and returns the calls it made. */
async function withApi(reply: (c: Call) => any, job: () => Promise<void>): Promise<Call[]> {
  const real = globalThis.fetch, calls: Call[] = [];
  debrid.setDebridStore(null); // nothing remembered from the test before
  globalThis.fetch = (async (url: string, init: any = {}) => {
    const u = new URL(url);
    const c = { method: init.method ?? 'GET', path: u.pathname + u.search, body: decodeURIComponent(init.body ?? ''), auth: init.headers?.Authorization ?? '' };
    calls.push(c);
    const r = reply(c);
    if (r instanceof Response) return r;
    return r === null ? new Response(null, { status: 204 }) : new Response(JSON.stringify(r), { status: 200 });
  }) as any;
  try { await job(); } finally { globalThis.fetch = real; }
  return calls;
}
const bad = (status: number, body: any) => new Response(JSON.stringify(body), { status });

test('a stored key says which service it is for', () => {
  assert.deepEqual(debrid.splitKey('1234-abcd'), { service: 'torbox', key: '1234-abcd' });
  assert.equal(debrid.joinKey('torbox', ' k '), 'k');
  assert.deepEqual(debrid.splitKey(debrid.joinKey('realdebrid', ' K:1 ')), { service: 'realdebrid', key: 'K:1' });
  debrid.rememberService('premiumize:x');
  assert.equal(debrid.debridName(), 'Premiumize');
  assert.match(prepStatus({ id: 1, name: 'x', hash: H, size: 0, download_finished: false, download_present: false, progress: 0, files: null, download_state: 'queued' }, 0).text, /Premiumize/);
  debrid.rememberService(null);
  assert.equal(debrid.debridName(), 'TorBox');
});

test('a bare key still talks to TorBox', async () => {
  const calls = await withApi(() => ({ success: true, data: [] }), async () => { assert.deepEqual(await debrid.listBooks('tb'), []); });
  assert.match(calls[0].path, /^\/v1\/api\/torrents\/mylist/);
});

const RD = debrid.joinKey('realdebrid', 'rk1');
test('Real-Debrid: lists, remembers files, and unlocks the right link', async () => {
  const info = {
    id: 'A1', filename: 'Dune', status: 'downloaded', links: ['https://rd/d/one', 'https://rd/d/two'],
    files: [{ id: 1, path: '/cover.jpg', bytes: 5, selected: 0 }, { id: 2, path: '/01.mp3', bytes: 10, selected: 1 }, { id: 3, path: '/02.mp3', bytes: 20, selected: 1 }],
  };
  const calls = await withApi((c) => {
    if (c.path.startsWith('/rest/1.0/torrents?')) return [
      { id: 'A1', filename: 'Dune', hash: H.toUpperCase(), bytes: 30, progress: 100, status: 'downloaded', added: '2026-01-01T00:00:00.000Z' },
      { id: 'V1', filename: 'Some.Movie.2160p.WEB-DL', hash: 'ef'.repeat(20), bytes: 30, progress: 100, status: 'downloaded' },
      { id: 'D1', filename: 'Gone', hash: DEAD, bytes: 30, progress: 0, status: 'dead' },
    ];
    if (c.path === '/rest/1.0/torrents/info/A1') return info;
    if (c.path === '/rest/1.0/unrestrict/link') return { download: `https://dl/${c.body}` };
    throw new Error(`unexpected ${c.path}`);
  }, async () => {
    const books = await debrid.listBooks(RD);
    assert.deepEqual(books.map((b) => b.name), ['Dune', 'Gone']);
    assert.equal(books[0].id, idFromHash(H));
    assert.deepEqual(chapterList(books[0]).map((f) => f.name), ['Dune/01.mp3', 'Dune/02.mp3']);
    assert.equal(await debrid.getStreamUrl(RD, books[0].id, books[0].files![1].id), 'https://dl/link=https://rd/d/two');
    await debrid.listBooks(RD);
  });
  assert.ok(calls.every((c) => c.auth === 'Bearer rk1'));
  assert.equal(calls.filter((c) => c.path.includes('/info/')).length, 1, 'files are asked for once, and never for the film');
});

test('Real-Debrid: an old link is replaced, a book packed into an archive says so, an empty account is fine', async () => {
  let infos = 0, links = ['old'];
  await withApi((c) => {
    if (c.path.includes('/torrents?')) return [{ id: 'A1', filename: 'Dune', hash: H, bytes: 1, progress: 100, status: 'downloaded' }];
    if (c.path.includes('/info/')) return { filename: 'Dune', links: infos++ ? links : ['old'], files: [{ id: 1, path: '/a.mp3', bytes: 1, selected: 1 }] };
    return c.body.includes('new') ? { download: 'https://dl/new' } : bad(503, { error: 'hoster_unavailable', error_code: 19 });
  }, async () => {
    const [b] = await debrid.listBooks(RD);
    links = ['new'];
    assert.equal(await debrid.getStreamUrl(RD, b.id, b.files![0].id), 'https://dl/new');
    links = ['one', 'two'];
    debrid.setDebridStore(null);
    await assert.rejects(debrid.getStreamUrl(RD, b.id, b.files![0].id), /archive/);
  });
  await withApi(() => null, async () => { assert.deepEqual(await debrid.listTorrents(RD), []); });
});

test('Real-Debrid: adding picks the audio files, replaces a dead copy and never adds twice', async () => {
  let rows: any[] = [{ id: 'D1', filename: 'Dune', hash: H, status: 'dead', progress: 0, bytes: 1 }];
  const reply = (c: Call) => {
    if (c.path.includes('/torrents?')) return rows;
    if (c.path.endsWith('/addMagnet')) return { id: 'N1' };
    if (c.path.endsWith('/info/N1')) return { status: 'waiting_files_selection', files: [{ id: 1, path: '/a.mp3' }, { id: 2, path: '/x.exe' }, { id: 3, path: '/b.epub' }] };
    if (c.path.includes('/selectFiles/') || c.method === 'DELETE') return null;
    throw new Error(c.path);
  };
  const calls = await withApi(reply, async () => {
    const res = await debrid.addMagnet(RD, `magnet:?xt=urn:btih:${H}`);
    assert.deepEqual([res.hash, res.torrent_id], [H, idFromHash(H)]);
  });
  assert.equal(calls.find((c) => c.path.includes('selectFiles'))!.body, 'files=1,3');
  assert.deepEqual(calls.filter((c) => c.method === 'DELETE').map((c) => c.path), ['/rest/1.0/torrents/delete/D1']);
  rows = [{ id: 'Q1', filename: 'Dune', hash: H, status: 'queued', progress: 0, bytes: 1 }];
  const again = await withApi(reply, async () => { await debrid.addMagnet(RD, `magnet:?xt=urn:btih:${H}`); });
  assert.ok(!again.some((c) => c.path.endsWith('/addMagnet')));
});

test('a dead copy of a book marked as bought is left alone, also when the marks can’t be read', async () => {
  const reply = (c: Call) => {
    if (c.path.includes('/torrents?')) return [{ id: 'D1', filename: 'Dune', hash: H, status: 'dead', progress: 0, bytes: 1 }];
    if (c.path.endsWith('/addMagnet')) return { id: 'N1' };
    if (c.path.endsWith('/info/N1')) return { status: 'waiting_files_selection', files: [{ id: 1, path: '/a.mp3' }] };
    return null;
  };
  const asked: string[] = [];
  try {
    for (const answer of [async () => false, async () => { throw new Error('unreadable'); }]) {
      debrid.setRemovalGuard((h) => { asked.push(h); return answer(); });
      const calls = await withApi(reply, async () => { await debrid.addMagnet(RD, `magnet:?xt=urn:btih:${H}`); });
      assert.ok(calls.some((c) => c.path.endsWith('/addMagnet')));
      assert.ok(!calls.some((c) => c.method === 'DELETE'));
    }
    assert.deepEqual(asked, [H, H]);
  } finally { debrid.setRemovalGuard(async () => true); }
});

test('removing a book held twice: one copy that fails doesn’t keep the other, and is asked for again alone', async () => {
  let refuse = true;
  const calls = await withApi((c) => {
    if (c.path.includes('/torrents?')) return ['A1', 'A2'].map((id) => ({ id, filename: 'Dune', hash: H, bytes: 1, progress: 0, status: 'dead' }));
    if (c.method === 'DELETE') return refuse && c.path.endsWith('/A1') ? bad(503, { error: 'x', error_code: 1 }) : null;
    throw new Error(c.path);
  }, async () => {
    const [b] = await debrid.listBooks(RD).then((l) => (l.length ? l : debrid.listTorrents(RD)));
    await assert.rejects(debrid.deleteTorrent(RD, b.id));
    refuse = false;
    await debrid.deleteTorrent(RD, b.id);
  });
  assert.deepEqual(calls.filter((c) => c.method === 'DELETE').map((c) => c.path.slice(-2)), ['A1', 'A2', 'A1']);
});

test('a refused key and a dead connection read differently', async () => {
  for (const [id, body] of [['realdebrid', { error: 'bad_token', error_code: 8 }], ['alldebrid', { status: 'error', error: { code: 'AUTH_BAD_APIKEY', message: 'x' } }],
    ['premiumize', { status: 'error', code: 'auth_required', message: 'Not logged in' }], ['debridlink', { success: false, error: 'badToken' }]] as const) {
    await withApi(() => bad(id === 'premiumize' ? 200 : 401, body), async () => { await assert.rejects(debrid.verifyKey(debrid.joinKey(id, 'x')), /key was rejected/, id); });
    await withApi(() => { throw new Error('offline'); }, async () => { await assert.rejects(debrid.verifyKey(debrid.joinKey(id, 'x')), /Could not reach/, id); });
  }
});

test('AllDebrid: nested files, a delayed link, and errors of one torrent', async () => {
  assert.deepEqual(flatten([{ n: 'CD1', e: [{ n: 'a.mp3', s: 3, l: 'L1' }] }, { n: 'b.mp3', s: 4, l: 'L2' }]).map((f) => f.path), ['CD1/a.mp3', 'b.mp3']);
  const AD = debrid.joinKey('alldebrid', 'k');
  const ok = (data: any) => ({ status: 'success', data });
  const calls = await withApi((c) => {
    if (c.path === '/v4.1/magnet/status') return ok({ magnets: [
      { id: 7, filename: 'Dune', hash: H, size: 7, statusCode: 4, uploadDate: 1700000000 },
      { id: 8, filename: 'Emma', hash: DEAD, size: 100, statusCode: 1, downloaded: 25, downloadSpeed: 5, seeders: 2 }] });
    if (c.path === '/v4/magnet/files') return ok({ magnets: [{ id: '7', files: [{ n: 'Dune', e: [{ n: '01.mp3', s: 3, l: 'L1' }, { n: '02.mp3', s: 4, l: 'L2' }] }] }] });
    if (c.path === '/v4/link/unlock') return ok({ link: `https://dl/${c.body.slice(5)}` });
    if (c.path === '/v4/magnet/delete') return ok({});
    return { status: 'error', error: { code: 'X', message: 'nope' } };
  }, async () => {
    const [dune, emma] = await debrid.listBooks(AD);
    assert.equal(await debrid.getStreamUrl(AD, dune.id, chapterList(dune)[1].id), 'https://dl/L2');
    assert.equal(emma.progress, 0.25);
    assert.match(prepStatus(emma, 0).text, /^Downloading/);
    await debrid.deleteTorrent(AD, emma.id);
  });
  assert.equal(calls.at(-1)!.body, 'id=8');
});

test('Premiumize: folders are books, discs belong to the folder above, and names give the hash', async () => {
  const items = ['Dune/CD 1/1.mp3', 'Dune/CD 2/1.mp3', 'Emma.m4b', 'Series/Dune/x.mp3'].map((path, i) => ({ id: `i${i}`, name: path.split('/').pop()!, path, size: 1 }));
  const groups = groupFiles(items);
  assert.deepEqual(groups.map((g) => [g.dir, g.items.length]), [['Dune', 2], ['Emma.m4b', 1], ['Series/Dune', 1]]);
  assert.equal(new Set(groups.map((g) => g.hash)).size, 3);
  const PM = debrid.joinKey('premiumize', 'k');
  const calls = await withApi((c) => {
    if (c.path === '/api/item/listall') return { status: 'success', files: items };
    if (c.path === '/api/transfer/list') return { status: 'success', transfers: [{ id: 't1', name: 'Dune', status: 'finished' }, { id: 't2', name: 'Ulysses', status: 'running', progress: 0.5 }] };
    if (c.path === '/api/transfer/create') return { status: 'success', id: 't3', name: 'Ulysses' };
    if (c.path.startsWith('/api/item/details')) return { status: 'success', link: `https://dl/${c.path.split('=')[1]}` };
    if (c.path === '/api/cache/check') return { status: 'success', response: [true, false] };
    if (c.path.startsWith('/api/folder/list')) return { status: 'success', folder_id: 'F' };
    return { status: 'success' };
  }, async () => {
    const books = await debrid.listBooks(PM);
    assert.deepEqual(books.map((b) => b.name), ['Dune', 'Emma.m4b', 'Dune', 'Ulysses']);
    assert.equal(await debrid.getStreamUrl(PM, books[0].id, chapterList(books[0])[1].id), 'https://dl/i1');
    assert.equal((await debrid.addMagnet(PM, `magnet:?xt=urn:btih:${H}`)).hash, madeUpHash('ulysses'));
    assert.deepEqual([...(await debrid.checkCached(PM, [H, DEAD]))], [H]);
    await debrid.deleteTorrent(PM, books[0].id);
  });
  assert.equal(calls.at(-1)!.path + calls.at(-1)!.body, '/api/folder/deleteid=F');
});

test('Premiumize: removing a book never takes the books in folders below it', async () => {
  const items = ['Books/a.mp3', 'Books/Emma/b.mp3'].map((path, i) => ({ id: `i${i}`, name: path, path, size: 1 }));
  const PM = debrid.joinKey('premiumize', 'k2');
  const calls = await withApi((c) => (c.path === '/api/item/listall' ? { status: 'success', files: items } : { status: 'success', transfers: [] }), async () => {
    const books = await debrid.listBooks(PM);
    await debrid.deleteTorrent(PM, books.find((b) => b.name === 'Books')!.id);
  });
  assert.deepEqual(calls.filter((c) => /delete/.test(c.path)).map((c) => c.path + c.body), ['/api/item/deleteid=i0']);
});

test('Debrid-Link: a zipped listing is opened up and links are asked for fresh', async () => {
  const DL = debrid.joinKey('debridlink', 'k');
  const files = [{ id: 'T-1', name: '01.mp3', length: 3, downloadUrl: 'https://dl/1' }, { id: 'T-2', name: '02.mp3', length: 4, downloadUrl: 'https://dl/2' }];
  const row = { id: 'T', name: 'Dune', hashString: H, totalSize: 7, percentDownload: 100, status: 100 };
  const calls = await withApi((c) => ({ success: true, value: [c.path.includes('ids=') ? { ...row, files } : { ...row, isZip: true, files: [{ id: 'T-z', name: 'Dune.zip' }] }] }), async () => {
    const [b] = await debrid.listBooks(DL);
    assert.equal(b.files!.length, 2);
    assert.equal(await debrid.getStreamUrl(DL, b.id, chapterList(b)[1].id), 'https://dl/2');
  });
  assert.equal(calls.length, 3);
});

test('a place follows the book to another service', () => {
  const book = (id: number, fileIds: number[]) => ({ id, name: 'Dune', hash: H, size: 1, download_finished: true, download_present: true, progress: 1, files: fileIds.map((f, i) => ({ id: f, name: `0${i}.mp3`, size: 1 })) });
  const p = { fileId: 1, chapterIndex: 1, chapterCount: 2, position: 50, duration: 100, updated: 9 };
  assert.deepEqual(carryProgress([book(900, [71, 72])], { 5: p, 6: { ...p, updated: 3 }, 7: p }, () => [5, 6, 900]), { 7: p, 900: { ...p, fileId: 72 } });
  const same = { 900: { ...p, fileId: 72 } };
  assert.equal(carryProgress([book(900, [71, 72])], same, () => [5]), same);
  // Two copies in the library keep a place each, and a different number of files is not guessed at.
  const two = { 5: p };
  assert.equal(carryProgress([book(900, [71, 72]), book(5, [0, 1])], two, () => [5, 900]), two);
  assert.equal(placeIndex([1, 2, 3], { fileId: 9, chapterIndex: 1, chapterCount: 2 }), -1);
});

test('TorBox: web downloads have ids of their own, are found by hash, and are fetched as what they are', async () => {
  const calls = await withApi((c) => {
    if (c.path.includes('/torrents/mylist')) return { success: true, data: [{ id: 7, name: 'A torrent', hash: H, files: [] }] };
    if (c.path.includes('/webdl/mylist')) {
      return { success: true, data: [{ id: 7, name: 'Emma', hash: DEAD, original_url: 'https://a.example/emma', files: [
        { id: 0, name: 'Emma/158', size: 9, mimetype: 'application/epub+zip' }, { id: 1, name: 'Emma/b.epub', size: 1, mimetype: 'application/epub+zip' }, { id: 2, name: 'Emma/page', size: 1, mimetype: 'text/html' }] }, { id: 8, name: 'new', hash: 'x', files: null }] };
    }
    if (c.path.includes('/webdl/createwebdownload')) return { success: true, data: { webdownload_id: 9, hash: 'EF' } };
    return { success: true, data: 'https://cdn.example/file' };
  }, async () => {
    assert.equal((await debrid.findInAccount('k', H.toUpperCase()))?.id, 7);
    const web = await debrid.findInAccount('k', ` ${DEAD} `);
    assert.equal(web?.id, -7);
    assert.deepEqual(web?.files?.map((f) => f.name), ['Emma/158.epub', 'Emma/b.epub', 'Emma/page']);
    assert.equal(await debrid.findInAccount('k', '99'), undefined);
    assert.equal(await debrid.findInAccount('k', ' '), undefined);
    assert.deepEqual(await debrid.addWebDownload('k', 'https://a.example/x?a=1&b=2', 'Emma'), { id: -9, hash: 'ef' });
    await debrid.getStreamUrl('k', -7, 0);
    await debrid.getStreamUrl('k', 7, 0);
  });
  assert.ok(!calls[1].path.includes('webdl')); // a torrent is found without asking for the web downloads
  const add = calls.find((c) => c.path.includes('createwebdownload'))!;
  assert.equal(add.method, 'POST');
  assert.equal(add.body, 'link=https://a.example/x?a=1&b=2&name=Emma');
  assert.match(calls.at(-2)!.path, /webdl\/requestdl\?.*web_id=7&file_id=0/);
  assert.match(calls.at(-1)!.path, /torrents\/requestdl\?.*torrent_id=7&file_id=0/);
});

test('an account that can’t be read is not taken for one without the EPUB', async () => {
  await withApi((c) => (c.path.includes('/webdl/') ? bad(500, { success: false, detail: 'down' }) : { success: true, data: [] }), async () => {
    await assert.rejects(debrid.findInAccount('k', H), /down/);
  });
});

test('the other services are never asked for web downloads', async () => {
  const calls = await withApi(() => [], async () => {
    assert.equal(debrid.canAddLinks('realdebrid:k'), false);
    assert.equal(debrid.canAddLinks('k'), true);
    assert.deepEqual(await debrid.listWebDownloads('realdebrid:k'), []);
  });
  assert.equal(calls.length, 0);
});

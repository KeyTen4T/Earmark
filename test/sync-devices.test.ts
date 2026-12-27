import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { lightEnough, newerGist, newestPlaces, parsePlaces, placesText, PLACES_KEPT, WHOLE_EVERY_MS } from '../src/sync/places';

register('./devices.mjs', import.meta.url);

type Sync = typeof import('../src/sync/index');
type Store = typeof import('../src/storage');
const MAIN = 'earmark-sync.json', SMALL = 'earmark-places.json';
const HASH = 'a'.repeat(40), OTHER = 'c'.repeat(40);
const g = globalThis as any;
g.__devices = {};
// Request timeouts and the wait before an edit is synced must not keep the tests open.
const real = { fetch: g.fetch, setTimeout: g.setTimeout };
test.before(() => { g.setTimeout = (f: () => void, ms?: number, ...rest: unknown[]) => { const t = real.setTimeout(f, ms, ...rest); if ((ms ?? 0) >= 5000) t.unref(); return t; }; });
test.after(() => { Object.assign(g, real); });

/** GitHub as far as sync knows it. `calls` is what went over the line, `broken` says which requests fail. */
function github() {
  const gists = new Map<string, { files: Record<string, { content: string }>; rev: number }>();
  const calls: string[] = [];
  const hub = { gists, calls, broken: (_: string) => false, bytes: 0, file: (name: string) => [...gists.values()].map((x) => x.files[name]?.content).find((c) => c !== undefined) };
  let made = 0;
  g.fetch = async (url: string, init: any = {}) => {
    const path = String(url).replace('https://api.github.com', ''), method = init.method ?? 'GET';
    const id = /^\/gists\/(\w+)$/.exec(path)?.[1], gist = id ? gists.get(id) : undefined;
    const body = init.body ? JSON.parse(init.body) : null;
    const names = body?.files ? Object.keys(body.files) : gist ? Object.keys(gist.files) : [];
    const what = `${method} ${names.join() || path}`;
    const answer = (status: number, data?: unknown, etag = '') => {
      const text = data === undefined ? null : JSON.stringify(data);
      calls.push(status === 304 ? `${what} 304` : what);
      hub.bytes += (init.body?.length ?? 0) + (text?.length ?? 0);
      return new Response(text, { status, headers: etag ? { etag } : {} });
    };
    if (hub.broken(what)) return answer(500, {});
    if (path === '/user') return answer(200, {});
    if (path.startsWith('/gists?')) return answer(200, [...gists].map(([gid, x]) => ({ id: gid, files: x.files })));
    if (method === 'POST') { const nid = `g${++made}`; gists.set(nid, { files: body.files, rev: 1 }); return answer(201, { id: nid }); }
    if (!gist) return answer(404, {});
    if (method === 'PATCH') { Object.assign(gist.files, body.files); gist.rev++; }
    const tag = `"${id}-${gist.rev}"`;
    if (method === 'GET' && init.headers['If-None-Match'] === tag) return answer(304);
    return answer(200, { id, files: gist.files }, tag);
  };
  return hub;
}

let count = 0;
async function device(from = '../src', torrentId = 7) {
  const name = `d${++count}`;
  g.__devices[name] = { items: new Map(), secrets: new Map() };
  const sync: Sync = await import(`${from}/sync/index.ts?dev=${name}`), store: Store = await import(`${from}/storage.ts?dev=${name}`);
  sync.setSyncLibrary([{ id: torrentId, hash: HASH }] as any);
  return {
    sync, store, items: g.__devices[name].items as Map<string, string>,
    hears: (position: number, updated: number) => store.saveProgress(torrentId, { fileId: 1, chapterIndex: 0, chapterCount: 1, position, duration: 9000, updated }),
    at: async () => (await store.loadProgress())[String(torrentId)]?.position,
  };
}
const record = { epub: { hash: 'b'.repeat(40), fileId: 1, title: 'T', paragraphs: 1, paragraphsSha1: '' }, timing: 2, created: 1, files: [{ id: 1, duration: 9000, anchors: Array.from({ length: 4000 }, (_, i) => [i * 2, i, i * 9] as [number, number, number]) }] };
const whole = (hub: ReturnType<typeof github>) => JSON.parse(hub.file(MAIN)!);

test('while a book plays only the places go over the line, and another device gets them', async () => {
  const hub = github(), a = await device(), b = await device('../src', 8);
  await a.store.saveReadalong(HASH, record);
  await a.hears(100, 1000);
  await a.sync.connectSync('t');
  await b.sync.connectSync('t');
  assert.equal(await b.at(), 100);
  assert.ok((await b.store.loadReadalong(HASH))!.files[0].anchors.length === 4000);
  assert.equal([...hub.gists.values()].filter((x) => x.files[SMALL]).length, 1);
  hub.calls.length = 0; hub.bytes = 0;
  await a.hears(160, 2000);
  assert.equal(await a.sync.syncNow({ light: true }), true);
  assert.deepEqual(hub.calls, [`GET ${SMALL}`, `PATCH ${SMALL}`]);
  assert.ok(hub.bytes < 2000, `${hub.bytes} bytes`);
  assert.equal(whole(hub).progress[HASH].position, 100);
  hub.calls.length = 0;
  assert.equal(await b.sync.syncNow(), true); // b opens the book: the new place, without the whole document again
  assert.equal(await b.at(), 160);
  assert.ok(!hub.calls.some((c) => c === `PATCH ${MAIN}`), hub.calls.join('; '));
  await a.sync.syncNow(); // a pauses
  assert.equal(whole(hub).progress[HASH].position, 160);
  hub.calls.length = 0;
  await a.sync.syncNow(); // nothing new: nothing is sent, and the document isn't fetched
  assert.deepEqual(hub.calls.sort(), [`GET ${SMALL}`, `GET ${MAIN} 304`]);
});

test('a small file that can’t be read is not an answer, but the rest still syncs', async () => {
  const hub = github(), a = await device();
  await a.hears(100, 1000);
  await a.sync.connectSync('t');
  hub.broken = (what) => what === `GET ${SMALL}`;
  await a.hears(200, 2000);
  let read = false;
  assert.equal(await a.sync.syncNow({ onRead: () => { read = true; } }), false);
  assert.equal(read, false);
  assert.equal(whole(hub).progress[HASH].position, 200);
  assert.match(a.sync.getSyncStatus().error, /500/);
  hub.broken = () => false;
  assert.equal(await a.sync.syncNow(), true);
  assert.equal(a.sync.getSyncStatus().error, '');
  assert.equal(parsePlaces(hub.file(SMALL))![HASH].position, 200);
});

test('without a small file sync works as it used to, and a deleted one is made again', async () => {
  const hub = github(), a = await device(), b = await device();
  hub.broken = (what) => what.startsWith('POST') && what.includes(SMALL);
  await a.hears(100, 1000);
  await a.sync.connectSync('t');
  assert.equal(a.sync.getSyncStatus().error, '');
  await a.hears(200, 2000);
  await a.sync.syncNow({ light: true });
  assert.equal(whole(hub).progress[HASH].position, 200);
  hub.broken = () => false;
  await a.sync.syncNow();
  await b.sync.connectSync('t');
  for (const [id, x] of hub.gists) if (x.files[SMALL]) hub.gists.delete(id);
  await a.hears(300, 3000);
  assert.equal(await a.sync.syncNow({ light: true }), false);
  assert.equal(await a.sync.syncNow({ light: true }), true); // a whole one, by itself
  assert.equal(parsePlaces(hub.file(SMALL))![HASH].position, 300);
  await b.sync.syncNow();
  assert.equal(await b.at(), 300);
  assert.equal([...hub.gists.values()].filter((x) => x.files[SMALL]).length, 1);
});

test('two devices that each make a small file end up with the same one', async () => {
  const hub = github(), a = await device(), b = await device();
  await a.sync.connectSync('t');
  await b.sync.connectSync('t');
  await a.hears(100, 1000);
  await b.store.savePlacesGist({ value: 'gone', updated: Date.now() + 9e6 }); // b's own counts as the later one, and is gone
  await b.sync.syncNow();
  await a.sync.syncNow();
  await b.sync.syncNow();
  assert.deepEqual(await a.store.loadPlacesGist(), await b.store.loadPlacesGist());
  assert.equal(await b.at(), 100);
});

test('an unreadable stored place is not taken for none', async () => {
  const hub = github(), a = await device();
  await a.hears(100, 1000);
  await a.sync.connectSync('t');
  const before = hub.file(SMALL);
  const get = a.items.get.bind(a.items);
  a.items.get = (k: string) => { if (k === 'progress') throw new Error('no'); return get(k); };
  assert.equal(await a.sync.syncNow({ light: true }), false);
  assert.equal(hub.file(SMALL), before);
});

test('a full sync asked for during a light one still runs in full', async () => {
  const hub = github(), a = await device();
  await a.sync.connectSync('t');
  await a.hears(100, 1000);
  const light = a.sync.syncNow({ light: true });
  assert.equal(await a.sync.syncNow(), true);
  await light;
  assert.equal(whole(hub).progress[HASH].position, 100);
});

test('the small file: its limits, and what is not one', () => {
  const p = (updated: number) => ({ fileId: 1, chapterIndex: 0, chapterCount: 1, position: 1, duration: 2, updated });
  const many = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`h${i}`, p(i)]));
  assert.equal(Object.keys(newestPlaces(many)).length, PLACES_KEPT);
  assert.ok(newestPlaces(many).h59 && !newestPlaces(many).h0);
  assert.deepEqual(parsePlaces(placesText({ [OTHER]: p(5) })), { [OTHER]: p(5) });
  assert.deepEqual([parsePlaces(undefined), parsePlaces('{'), parsePlaces('null'), parsePlaces('{"v":2}')], [{}, {}, {}, null]);
  assert.equal(newerGist({ updated: 1, value: 'b' }, { updated: 2, value: 'a' })!.value, 'a');
  assert.deepEqual([lightEnough(false, 0, 1000), lightEnough(true, 0, 1000), lightEnough(false, 0, WHOLE_EVERY_MS), lightEnough(false, 5000, 1000)], [true, false, false, false]);
});

// The sync of an earlier version, when a copy of its source is at hand: EARMARK_OLD=/path/to/src npm test
test('a device with an older version keeps in step', { skip: !process.env.EARMARK_OLD }, async () => {
  const hub = github(), a = await device(), old = await device(process.env.EARMARK_OLD, 9);
  await a.store.saveReadalong(HASH, record);
  await a.hears(100, 1000);
  await a.sync.connectSync('t');
  await old.sync.connectSync('t');
  assert.equal(await old.at(), 100);
  await old.hears(500, 5000);
  await old.sync.syncNow();
  assert.ok(whole(hub).placesGist, 'the older version dropped the key');
  await a.sync.syncNow(); // a opens the book
  assert.equal(await a.at(), 500);
  await a.hears(600, 6000);
  await a.sync.syncNow({ light: true });
  await a.sync.syncNow(); // pause
  await old.sync.syncNow();
  assert.equal(await old.at(), 600);
  hub.calls.length = 0;
  for (let i = 0; i < 3; i++) { await old.sync.syncNow(); await a.sync.syncNow(); }
  assert.ok(!hub.calls.some((c) => c.startsWith('PATCH')), `they keep rewriting each other's: ${hub.calls.join('; ')}`);
});

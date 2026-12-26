import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { zipSync, strToU8 } from 'fflate';
import { likelyBooks } from '../src/player/likely';
import { atOnce, inSlices } from '../src/slices';
import { sha1Hex } from '../src/scrapers/sha1';
import { epubSteps, parseEpub, paragraphsSha1 } from '../src/readalong/epub';

test('likely books: the Continue book first, then those in progress, newest first, and no more than asked', () => {
  const books = [1, 2, 3, 4, 5].map((id) => ({ id }));
  const progress = { 1: { updated: 10 }, 2: { updated: 30 }, 3: { updated: 99, finished: true }, 4: { updated: 20 } };
  assert.deepEqual(likelyBooks(books, progress, 4, 9).map((b) => b.id), [4, 2, 1]);
  assert.deepEqual(likelyBooks(books, progress, 5, 2).map((b) => b.id), [5, 2]); // never started, but on the card
  assert.deepEqual(likelyBooks(books, progress, undefined, 9).map((b) => b.id), [2, 4, 1]);
  assert.deepEqual(likelyBooks(books, progress, 77, 1).map((b) => b.id), [2]); // the card's book has gone
});

test('work in slices gives the thread back whenever its time is used, and passes results and errors on', async () => {
  let t = 0, rests = 0;
  const run = (steps: () => Generator<void, string>) => inSlices(steps(), 8, () => t, async () => { rests++; });
  assert.equal(await run(function* () { for (let i = 0; i < 10; i++) { t += 4; yield; } return 'done'; }), 'done');
  assert.equal(rests, 6); // once before it starts, then after every second step
  await assert.rejects(run(function* () { yield; throw new Error('bad text'); }), /bad text/);
});

test('sha1 in steps matches the platform at every block and slice edge', () => {
  for (const n of [0, 1, 55, 56, 63, 64, 65, 16383, 16384, 16385, 70000]) {
    const b = randomBytes(n);
    assert.equal(sha1Hex(b), createHash('sha1').update(b).digest('hex'), `${n} bytes`);
  }
  for (const n of [0, 1, 99, 100, 101, 250]) {
    const list = Array.from({ length: n }, (_, i) => (i % 7 ? `párrafo ${i} 📖` : ''));
    assert.equal(paragraphsSha1(list), createHash('sha1').update(list.join('\n')).digest('hex'), `${n} paragraphs`);
  }
});

test('an EPUB of many files, odd names and repeats reads the same in slices, in spine order', async () => {
  const files: Record<string, Uint8Array> = {
    'META-INF/container.xml': strToU8('<container><rootfiles><rootfile full-path="O E/c.opf"/></rootfiles></container>'),
  };
  const ids = Array.from({ length: 60 }, (_, i) => i);
  for (const i of ids) files[`O E/part ${i}.xhtml`] = strToU8(`<html><body><p>Part ${i}</p>${`<div>line ${i}</div>`.repeat(i % 9 ? 3 : 4000)}</body></html>`);
  const order = [...ids].reverse().concat(5, 5);
  files['O E/c.opf'] = strToU8(`<package><metadata><dc:title>T</dc:title></metadata><manifest>${ids.map((i) => `<item id="i${i}" href="./part%20${i}.xhtml#x"/>`).join('')}<item id="gone" href="none.xhtml"/></manifest><spine><itemref idref="gone"/>${order.map((i) => `<itemref idref="i${i}"/>`).join('')}</spine></package>`);
  const zip = zipSync(files);
  const whole = parseEpub(zip);
  assert.deepEqual(whole.paragraphs.filter((p) => p.startsWith('Part')), order.map((i) => `Part ${i}`));
  assert.deepEqual(await inSlices(epubSteps(zip), 1), whole);
  assert.deepEqual(atOnce(epubSteps(zip)), whole);
});

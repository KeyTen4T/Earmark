// The e-reader sync: places in the EPUB against spots in the audio (src/kindle).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { strToU8, zipSync } from 'fflate';
import { atOnce } from '../src/slices';
import { parseEpub } from '../src/readalong/epub';
import { buildWordIndex, type ReadalongRecord } from '../src/readalong/anchors';
import { checkOf, parseFromReader, parseToReader, withBook, withWaiting, type BookForReader } from '../src/kindle/format';
import { liveFrom, middle, movedLive, narrowAhead, mustTell, textRetryMs, type Ahead, type Live, type Playing } from '../src/kindle/live';
import { audioAt, firstWord, paragraphAt, paragraphHeard, paragraphNear, placeSteps, probesOf } from '../src/kindle/places';

const page = (body: string) => strToU8(`<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>x</title></head><body>${body}</body></html>`);
const epub = zipSync({
  'META-INF/container.xml': strToU8('<container><rootfiles><rootfile full-path="OEBPS/c.opf"/></rootfiles></container>'),
  'OEBPS/c.opf': strToU8('<package><metadata><dc:title>T</dc:title></metadata><manifest><item id="a" href="a.xhtml"/><item id="b" href="b.xhtml"/></manifest><spine><itemref idref="a"/><itemref idref="b"/></spine></package>'),
  'OEBPS/a.xhtml': page('<h1>Chapter the very first one</h1><p>The harbour was quiet that morning.</p><img src="x.png"/><p>Maria <em>counted the</em> boats twice before supper.</p>'),
  'OEBPS/b.xhtml': page('<div class="c"><h2>Chapter the second of them</h2><p>Nobody had seen the lighthouse keeper.</p><p/><p>“He’ll be back,” said the old captain.</p></div>'),
});
const places = atOnce(placeSteps(epub));
const { paragraphs } = parseEpub(epub);
const words = buildWordIndex(paragraphs);
const para = (start: string) => paragraphs.findIndex((p) => p.startsWith(start));

test('every paragraph of the read-along has a path, in the same order', () => {
  assert.deepEqual(places.paragraphs.map((p) => p[1]), paragraphs.map(checkOf));
  assert.equal(places.paragraphs[para('Maria')][0], '/body/DocFragment[1]/body/p[2]');
  assert.equal(places.paragraphs[para('Chapter the first') < 0 ? 0 : 0][0], '/body/DocFragment[1]/body/h1');
  assert.match(places.paragraphs[para('Nobody')][0], /^\/body\/DocFragment\[2\]\/body\/div\/p\[1\]$/);
});

test('a place from KOReader finds its paragraph', () => {
  const at = (xp: string) => paragraphAt(places, xp);
  places.paragraphs.forEach(([xp], i) => assert.equal(at(`${xp}/text().0`), i));
  assert.equal(at('/body/DocFragment[1]/body/p[2]/em/text()[1].4'), para('Maria')); // inside a word in italics
  assert.equal(at('/body/DocFragment[1]/body/img.0'), para('Maria')); // a picture: the text after it
  assert.equal(at('/body/DocFragment[1]/body/h1[1]/text().3'), 0); // a lone one, numbered
  assert.equal(at('/body/DocFragment[2].0'), para('Chapter the second'));
  assert.equal(at('/body/DocFragment[2]/body/div/p[99]/text().0'), para('Chapter the second')); // unknown: what it is in
  assert.equal(at('/body/DocFragment[9]/body/p'), null);
  assert.equal(at(''), null);
});

test('a book with self-closed tags has KOReader’s paths, and the read-along’s numbers', () => {
  const book = zipSync({
    'META-INF/container.xml': strToU8('<container><rootfiles><rootfile full-path="c.opf"/></rootfiles></container>'),
    'c.opf': strToU8('<package><manifest><item id="a" href="a.xhtml"/></manifest><spine><itemref idref="a"/></spine></package>'),
    'a.xhtml': page('<a id="p1"/><h2>The first of the headings</h2><p>Some words before the anchor<a id="p2"/> and some words after it.</p><a id="p3"/><p>The last paragraph of this chapter.</p>'),
  });
  const { paragraphs: got } = atOnce(placeSteps(book));
  assert.equal(got.length, parseEpub(book).paragraphs.length);
  assert.deepEqual(got.map((p) => p[0].split('/body/').pop()), ['h2', 'p[1]', 'p[2]']);
});

const total = words.length;
const cut = firstWord(words, para('Chapter the second'));
const record = {
  epub: { hash: 'e', fileId: 1, title: 'T', paragraphs: paragraphs.length, paragraphsSha1: 's' }, timing: 2,
  files: [
    { id: 7, duration: 100, anchors: [[0, 0, 0], [90, words[cut - 1], cut - 1]] },
    { id: 8, duration: 200, anchors: [[10, words[cut], cut], [190, words[total - 1], total - 1]] },
  ],
} as unknown as ReadalongRecord;

test('from the page to the audio and back is the same paragraph, across files', () => {
  paragraphs.forEach((_, i) => {
    const audio = audioAt(record, words, i)!;
    assert.equal(audio.fileId, i < para('Chapter the second') ? 7 : 8);
    assert.equal(paragraphHeard(record, words, audio.fileId, audio.position + 0.2), i, paragraphs[i]);
  });
  assert.equal(audioAt({ ...record, files: [] }, words, 1), null);
  assert.equal(paragraphHeard(record, words, 99, 5), null);
});

test('the check ignores what two readers write differently, and says when it can’t tell', () => {
  assert.equal(checkOf('“He’ll be  back,” said the old captain.'), checkOf('"HELL be back" - said the old captain'));
  assert.notEqual(checkOf('Nobody had seen the lighthouse keeper.'), checkOf('Nobody had seen the lighthouse keepers.'));
  assert.equal(checkOf('Chapter 1'), 0);
  assert.equal(probesOf(places).length, 5);
});

test('the plugin counts the same way: its own test reads these numbers', () => {
  for (const [text, check] of JSON.parse(readFileSync('tools/koreader/checks.json', 'utf8'))) assert.equal(checkOf(text), check, text);
});

test('what the reader wrote is taken with care', () => {
  const now = 1_000_000_000;
  const f = (b: unknown) => parseFromReader(JSON.stringify({ v: 1, books: { AB: b } }), now);
  assert.deepEqual(f({ xp: '/x', epub: 's', at: 5 }), { ab: { xp: '/x', epub: 's', at: 5 } });
  assert.deepEqual(f({ xp: '/x', epub: 's', at: now + 3_600_000 }), {}, 'a wrong clock never beats what is listened to later');
  assert.deepEqual(f({ xp: 3, epub: 's', at: 5 }), {});
  for (const bad of ['', '[]', '{"books":[]}', 'x', undefined]) assert.deepEqual(parseFromReader(bad, now), {});
});

test('a book is told again only for a new place, and ten are kept', () => {
  const book = (xp: string, at: number): BookForReader => ({ title: 'T', epub: 's', probes: [], xp, check: 1, at });
  let file = withBook(parseToReader(undefined), 'a', book('/1', 1))!;
  assert.equal(withBook(file, 'a', book('/1', 9)), null);
  assert.equal(withBook(file, 'a', book('/2', 0)), null, 'an older place');
  for (let i = 2; i < 14; i++) file = withBook(file, `b${i}`, book('/1', i))!;
  assert.equal(Object.keys(file.books).length, 10);
  assert.ok(!file.books.a && file.books.b13);
  assert.deepEqual(parseToReader(JSON.stringify(file)), file);
});

const playing = (more: Partial<Playing> = {}): Playing => ({ book: 'h', file: 7, time: 0.5, at: 1_000_000, rate: 1, playing: true, ...more });

test('the reader gets each paragraph with the second it starts at, up to the end of the file', () => {
  const live = liveFrom(record, words, places, playing())!;
  const here = paragraphs.map((_, i) => i).filter((i) => i < para('Chapter the second'));
  assert.deepEqual(live.lines.map((l) => l[1]), here.map((i) => places.paragraphs[i][0]));
  live.lines.forEach(([t], n) => assert.equal(paragraphHeard(record, words, 7, t + 0.2), here[n]));
  assert.ok(live.whole);
  const second = liveFrom(record, words, places, playing({ file: 8, time: 15 }))!;
  assert.equal(second.lines[0][1], places.paragraphs[para('Chapter the second')][0]);
  assert.equal(second.to, undefined, 'nothing comes after the book');
  assert.equal(liveFrom(record, words, places, playing({ file: 99 })), null);
});

test('only half an hour of listening goes, and the paragraph after it is named', () => {
  const slow = { ...record, files: [{ id: 7, duration: 40_000, anchors: [[0, 0, 0], [36_000, words[total - 1], total - 1]] }] } as unknown as ReadalongRecord;
  const live = liveFrom(slow, words, places, playing())!;
  assert.ok(!live.whole && live.lines.length < paragraphs.length);
  assert.equal(live.to, places.paragraphs[live.lines.length][0]);
  const soon = playing({ time: live.until - 100, at: 1_000_000 + (live.until - 100) * 1000 });
  assert.ok(mustTell(live, soon));
  assert.equal(movedLive(live, soon), null, 'new lines are needed');
});

test('the reader is told when something other than time passing happened', () => {
  const live = liveFrom(record, words, places, playing())!;
  const later = (s: number, more: Partial<Playing> = {}) => playing({ time: 0.5 + s, at: 1_000_000 + s * 1000, ...more });
  assert.ok(!mustTell(live, later(40)));
  assert.ok(!mustTell(live, later(40, { time: 41.2 })), 'reports are uneven');
  assert.ok(mustTell(live, later(40, { playing: false })));
  assert.ok(mustTell(live, later(40, { time: 10 })), 'a seek');
  assert.ok(mustTell(live, later(40, { rate: 1.5 })));
  assert.ok(mustTell(live, later(40, { file: 8 })));
  assert.ok(mustTell(live, playing({ at: 900_000 })), 'the clock was put back');
  assert.ok(!mustTell(null, playing({ playing: false })) && mustTell(null, playing()));
  const moved = movedLive(live, later(40, { playing: false })) as Live;
  assert.ok(moved.lines === live.lines && !mustTell(moved, later(400, { playing: false, time: moved.time })));
  assert.equal(movedLive(live, later(0, { file: 8 })), null);
});

test('how far a clock is off is known better with each answer, and anew once it was set', () => {
  const off = -2224; // this phone is ahead of GitHub
  let range: Ahead | null = null;
  const ask = (at: number, by = off) => { range = narrowAhead(range, Math.floor((at + 150 + by) / 1000) * 1000, at, at + 300); return range; };
  for (const at of [1_000_000, 1_001_430, 1_002_900, 1_004_310]) { const [least, most] = ask(at); assert.ok(least <= off && off <= most); }
  assert.ok(Math.abs(middle(range) - off) < 350, String(range));
  ask(1_010_000, 60_000);
  assert.ok(Math.abs(middle(range) - 60_000) < 700);
  assert.equal(middle(null), 0);
});

test('a page from another copy of the book is found by its text', () => {
  const boats = para('Maria'), check = checkOf(paragraphs[boats]);
  assert.equal(paragraphNear(places, places.paragraphs[0][0], check), boats);
  assert.equal(paragraphNear(places, places.paragraphs[boats][0]), boats);
  assert.equal(paragraphNear(places, places.paragraphs[0][0], 12345), 0, 'not there: where the path says');
  assert.equal(paragraphNear(places, '/body/DocFragment[9]/body/p', check), null);
  const wrote = (check: unknown) => parseFromReader(JSON.stringify({ v: 1, books: { ab: { xp: '/x', epub: 's', at: 5, check } } }), 100).ab;
  assert.equal(wrote(7).check, 7);
  for (const bad of ['7', 0, null, undefined]) assert.ok(!('check' in wrote(bad)));
});

test('books waiting for the reader: sent again replaces, expired ones go, junk is no trouble', () => {
  const book = (id: string, expires: number) => ({ id, title: 'T', url: 'https://h/x', code: 'c', size: 1, expires });
  const ids = (text: string) => Object.entries(JSON.parse(text).books).map(([k, b]) => `${k}:${(b as { id: string }).id}`);
  let text = withWaiting(undefined, 'a', book('1', 100), 0);
  text = withWaiting(text, 'b', book('2', 300), 50);
  assert.deepEqual(ids(text), ['a:1', 'b:2']);
  assert.deepEqual(ids(withWaiting(text, 'b', book('3', 400), 150)), ['b:3']);
  assert.deepEqual(ids(withWaiting('nonsense', 'a', book('4', 9), 0)), ['a:4']);
});

test('a book whose text can’t be loaded is tried less and less often', () => {
  assert.deepEqual([1, 2, 3, 50].map(textRetryMs), [30_000, 60_000, 120_000, 30 * 60_000]);
});

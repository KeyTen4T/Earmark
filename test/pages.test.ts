import { test } from 'node:test';
import assert from 'node:assert/strict';
import { forward, backward, pagePieces, lineOfWord, toMeasure, followSpot, compareSpots, openAt, sideOf, pressReach } from '../src/readalong/pages';
import type { LineCount, Spot } from '../src/readalong/pages';
import { readSize, readText, storedReadStyle } from '../src/read-style';

const counts = (ns: number[]): LineCount => (p) => ns[p];

test('forward and backward: within, across, at ends, and when unknown', () => {
  const l = counts([3, 2]);
  assert.deepEqual(forward({ para: 0, line: 1 }, 1, l, 2), { para: 0, line: 2 });
  assert.deepEqual(backward({ para: 0, line: 2 }, 1, l), { para: 0, line: 1 });
  assert.deepEqual(forward({ para: 0, line: 1 }, 3, l, 2), { para: 1, line: 1 });
  assert.deepEqual(backward({ para: 1, line: 1 }, 2, l), { para: 0, line: 2 });
  // Exactly at a paragraph's end: forward moves to the next start, back to its last line.
  assert.deepEqual(forward({ para: 0, line: 2 }, 1, l, 2), { para: 1, line: 0 });
  assert.deepEqual(backward({ para: 1, line: 0 }, 1, l), { para: 0, line: 2 });
  // Book start and end.
  assert.deepEqual(forward({ para: 1, line: 1 }, 10, l, 2), { para: 2, line: 0 });
  assert.deepEqual(forward({ para: 2, line: 0 }, 5, l, 2), { para: 2, line: 0 });
  assert.deepEqual(backward({ para: 0, line: 0 }, 5, l), { para: 0, line: 0 });
  // Undefined when a needed paragraph has not been laid out.
  const unknown = (p: number) => (p === 0 ? 3 : undefined);
  assert.equal(forward({ para: 0, line: 1 }, 3, unknown, 2), undefined);
  assert.equal(backward({ para: 1, line: 0 }, 3, (p) => (p === 0 ? undefined : 2)), undefined);
});

const books = [[1], [50], [1, 50], [3, 1, 4, 1, 5, 9, 2, 6],
  Array.from({ length: 12 }, (_, i) => 1 + ((i * 17 + 5) % 50)),
  Array.from({ length: 50 }, (_, i) => 50 - i)];

test('pages property: turns forward and back, and pieces cover every line once in order', () => {
  for (const book of books) for (const size of [1, 7, 20]) {
    const lines = counts(book), N = book.length;
    const spots: Spot[] = [{ para: 0, line: 0 }];
    for (;;) {
      const next = forward(spots[spots.length - 1], size, lines, N);
      assert.ok(next);
      if (next.para === N) break;
      spots.push(next);
    }
    let back = spots[spots.length - 1];
    for (let i = spots.length - 1; i >= 0; i--) {
      assert.deepEqual(back, spots[i]);
      if (i > 0) {
        const prev = backward(back, size, lines);
        assert.ok(prev);
        back = prev;
      }
    }
    const seen: Spot[] = [];
    for (const at of spots) {
      for (const piece of pagePieces(at, size, lines, N))
        for (let k = 0; k < piece.count; k++) seen.push({ para: piece.para, line: piece.from + k });
    }
    const all: Spot[] = [];
    for (let p = 0; p < N; p++) for (let line = 0; line < book[p]; line++) all.push({ para: p, line });
    assert.deepEqual(seen, all);
  }
});

test('lineOfWord: first word, last word, zero words, and past the end', () => {
  assert.equal(lineOfWord(0, 10, 4), 0);
  assert.equal(lineOfWord(9, 10, 4), 3);
  assert.equal(lineOfWord(0, 0, 4), 0);
  assert.equal(lineOfWord(5, 0, 4), 0);
  assert.equal(lineOfWord(0, 5, 0), 0);
  assert.equal(lineOfWord(10, 10, 4), 3);
  assert.equal(lineOfWord(99, 10, 4), 3);
});

test('toMeasure: nothing when known, runs ahead/behind, bounded indices', () => {
  const all = counts([5, 5, 5, 5, 5, 5]);
  assert.deepEqual(toMeasure({ para: 1, line: 2 }, 10, 10, all, 6), []);
  const ahead = (p: number) => (p < 3 ? 5 : undefined);
  assert.deepEqual(toMeasure({ para: 1, line: 2 }, 0, 15, ahead, 8), [3, 4, 5, 6, 7]);
  const behind = (p: number) => (p >= 3 ? 5 : undefined);
  assert.deepEqual(toMeasure({ para: 3, line: 0 }, 1, 0, behind, 6), [2, 1, 0]);
  const cases: [number, Spot][] = [[0, { para: 0, line: 0 }], [5, { para: 0, line: 0 }], [5, { para: 5, line: 0 }]];
  for (const [N, from] of cases) {
    const need = toMeasure(from, 100, 100, () => undefined, N, 3);
    for (const p of need) assert.ok(Number.isInteger(p) && p >= 0 && p < N);
  }
  assert.deepEqual(toMeasure({ para: 0, line: 0 }, 100, 100, () => undefined, 0), []);
});

test('toMeasure: measuring what it returns ends with []', () => {
  const N = 30;
  const known: (number | undefined)[] = Array(N).fill(undefined);
  const from = { para: 0, line: 0 };
  let rounds = 0;
  for (;;) {
    const need = toMeasure(from, 100, 100, (p) => known[p], N);
    if (need.length === 0) break;
    for (const p of need) {
      assert.equal(known[p], undefined);
      known[p] = 1;
    }
    rounds++;
    assert.ok(rounds < N);
  }
  assert.equal(rounds, 2);
});

test('followSpot: stay, turn on, turn back, jump far, and deep jump', () => {
  const l = counts([4, 4, 4]);
  const at = { para: 0, line: 0 };
  assert.deepEqual(followSpot(at, { para: 0, line: 1 }, 2, l, 3), { kind: 'stay' });
  assert.deepEqual(followSpot(at, { para: 0, line: 2 }, 2, l, 3), { kind: 'turn', to: { para: 0, line: 2 } });
  assert.deepEqual(followSpot({ para: 1, line: 0 }, { para: 0, line: 3 }, 2, l, 3), { kind: 'turn', to: { para: 0, line: 2 } });
  assert.deepEqual(followSpot(at, { para: 2, line: 3 }, 2, l, 3), { kind: 'jump', to: { para: 2, line: 2 } });
  const long = counts([30]);
  const spot = { para: 0, line: 25 };
  const follow = followSpot({ para: 0, line: 0 }, spot, 7, long, 1);
  assert.equal(follow.kind, 'jump');
  if (follow.kind === 'jump') {
    assert.deepEqual(follow.to, { para: 0, line: 21 });
    const end = forward(follow.to, 7, long, 1);
    assert.ok(end);
    assert.ok(compareSpots(spot, follow.to) >= 0 && compareSpots(spot, end) < 0);
  }
});

test('storedReadStyle: known values, unknown string, null, number, toString', () => {
  const cases = [['scroll', 'scroll'], ['book', 'book'], ['unknown', 'scroll'], [null, 'scroll'], [3, 'scroll'], ['toString', 'scroll']] as const;
  for (const [v, want] of cases) assert.equal(storedReadStyle(v), want);
});

test('openAt: the pages opened at another text size have the same place on them', () => {
  const small = counts([4, 10, 6]), large = counts([7, 19, 11]);
  assert.deepEqual(openAt({ para: 1, share: 0, above: 0 }, 8, large), { para: 1, line: 0 });
  assert.deepEqual(openAt({ para: 1, share: 0.5, above: 3 }, 8, large), { para: 1, line: 6 });
  assert.deepEqual(openAt({ para: 0, share: 0, above: 3 }, 8, large), { para: 0, line: 0 });
  assert.deepEqual(openAt({ para: 2, share: 1, above: 0 }, 8, large), { para: 2, line: 10 }); // the very end is still a line
  assert.equal(openAt({ para: 1, share: 0.5, above: 0 }, 8, () => undefined), undefined);
  assert.equal(openAt({ para: 1, share: 0, above: 2 }, 8, (p) => (p === 0 ? undefined : 9)), undefined);
  for (let line = 0; line < 10; line++) for (const above of [0, 2, 7, 50]) {
    const at = openAt({ para: 1, share: line / 10, above }, 8, large)!;
    const end = forward(at, 8, large, 3)!;
    const spot = { para: 1, line: Math.floor((line / 10) * 19 + 1e-6) };
    assert.ok(compareSpots(at, spot) <= 0 && compareSpots(spot, end) < 0);
    assert.deepEqual(openAt({ para: 1, share: line / 10, above: 0 }, 8, small), { para: 1, line }); // the same size keeps the line
  }
});

test('the text size stays within its limits and lines are whole points', () => {
  assert.equal(readSize(undefined), 1);
  assert.equal(readSize('2'), 1);
  assert.equal(readSize(NaN), 1);
  assert.equal(readSize(0.1), 0.7);
  assert.equal(readSize(9), 2);
  assert.equal(readSize(1.13), 1.15);
  assert.deepEqual(readText(1), { fontSize: 18, lineHeight: 30 });
  for (let s = 0.7; s <= 2; s += 0.05) assert.equal(readText(readSize(s)).lineHeight % 1, 0);
});

test('sideOf: the left page until its last line, then the right one', () => {
  const l = counts([4, 10, 6]);
  assert.equal(sideOf({ para: 0, line: 0 }, { para: 0, line: 3 }, 6, l, 3), 0);
  assert.equal(sideOf({ para: 0, line: 0 }, { para: 1, line: 1 }, 6, l, 3), 0);
  assert.equal(sideOf({ para: 0, line: 0 }, { para: 1, line: 2 }, 6, l, 3), 1);
  assert.equal(sideOf({ para: 2, line: 0 }, { para: 2, line: 5 }, 6, l, 3), 0); // nothing on the right at the book's end
});

test('pressReach: a paragraph of the right page, slid into sight by Android, stays pressed while the finger trembles', () => {
  const pageW = 382, text = { left: 25, right: 357, top: 200, bottom: 350 }; // where the paragraph is seen
  const known = { ...text, left: text.left + pageW, right: text.right + pageW }; // where React Native takes it to be
  // As Pressability's _isTouchWithinResponderRegion has it.
  const holds = (x: number, y: number, r: typeof text, by = pressReach(pageW)) => x > r.left - by.left && x < r.right + by.right && y > r.top - by.top && y < r.bottom + by.bottom;
  for (const x of [text.left + 1, 190, text.right - 1]) {
    assert.ok(holds(x, 280, known), `right page, ${x}`);
    assert.ok(holds(x, 280, text), `left page, ${x}`);
  }
  assert.ok(!holds(190, 280, known, { left: 20, right: 20, top: 20, bottom: 30 }), 'without it the press is lost');
  assert.ok(!holds(190, 420, known), 'a finger that leaves for another paragraph presses nothing');
});

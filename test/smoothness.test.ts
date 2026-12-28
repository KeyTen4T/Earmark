import { test } from 'node:test';
import assert from 'node:assert/strict';
import { closesPlayer, flight, isPullDown } from '../src/player/dismiss';
import { smallCover } from '../src/cover-size';

test('pull down: only a clearly downward move takes over from a tap or a sideways stroke', () => {
  assert.equal(isPullDown(0, 4), false);
  assert.equal(isPullDown(0, 12), true);
  assert.equal(isPullDown(20, 12), false);
  assert.equal(isPullDown(0, -40), false);
});

test('pull down: far or flicked closes, short or thrown back up does not', () => {
  assert.equal(closesPlayer(200, 0, 900), true);
  assert.equal(closesPlayer(60, 0, 900), false);
  assert.equal(closesPlayer(60, 1.2, 900), true);
  assert.equal(closesPlayer(10, 1.2, 900), false);
  assert.equal(closesPlayer(300, -0.8, 900), false);
  assert.equal(closesPlayer(120, 0, 500), true); // a short screen needs less
});

test('the cover flies centre to centre and shrinks to the small one', () => {
  assert.deepEqual(flight({ x: 200, y: 300, size: 230 }, { x: 40, y: 800, size: 46 }), { x: -160, y: 500, scale: 0.2 });
  assert.equal(flight(null, { x: 1, y: 1, size: 46 }), null);
  assert.equal(flight({ x: 1, y: 1, size: 0 }, { x: 1, y: 1, size: 46 }), null);
});

test('small covers: Apple pictures shrink to fit, others stay', () => {
  const big = 'https://is1-ssl.mzstatic.com/image/thumb/a/b.jpg/600x600bb.jpg';
  assert.equal(smallCover(big, 168), 'https://is1-ssl.mzstatic.com/image/thumb/a/b.jpg/200x200bb.jpg');
  assert.equal(smallCover(big, 300), 'https://is1-ssl.mzstatic.com/image/thumb/a/b.jpg/300x300bb.jpg');
  assert.equal(smallCover(big, 520), big);
  assert.equal(smallCover('https://covers.openlibrary.org/b/id/1-M.jpg', 100), 'https://covers.openlibrary.org/b/id/1-M.jpg');
});

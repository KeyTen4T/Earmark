import { test } from 'node:test';
import assert from 'node:assert/strict';
import { closesPlayer, flight, isPullDown, spotAt } from '../src/player/dismiss';
import { smallCover } from '../src/cover-size';

test('pull down: only a clearly downward move takes over from a tap or a sideways stroke', () => {
  assert.equal(isPullDown(0, 4), false);
  assert.equal(isPullDown(0, 12), true);
  assert.equal(isPullDown(20, 12), false);
  assert.equal(isPullDown(0, -40), false);
});

test('pull down: it takes 1/3.5 of the screen, slow or fast', () => {
  assert.equal(closesPlayer(250, 0, 910), false);
  assert.equal(closesPlayer(260, 0, 910), true);
  assert.equal(closesPlayer(120, 5, 910), false); // a fast short flick
  assert.equal(closesPlayer(400, -0.8, 910), false); // thrown back up
});

test('a view with no size has no spot', () => {
  assert.deepEqual(spotAt(32, 126, 348), { x: 206, y: 300, size: 348 });
  assert.equal(spotAt(0, 0, 0), null);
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

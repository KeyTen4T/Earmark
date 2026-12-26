import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseColor, rgba, composite, mixColor, luminance, contrastRatio, bestInk } from '../src/contrast';

test('contrast: parses hex, short hex, rgba and transparent', () => {
  assert.deepEqual(parseColor('#fff'), [255, 255, 255, 1]);
  assert.deepEqual(parseColor('#00000080'), [0, 0, 0, 128 / 255]);
  assert.deepEqual(parseColor('#4ADE8026'), [0x4a, 0xde, 0x80, 0x26 / 255]);
  assert.deepEqual(parseColor('rgba(242,178,92,0.15)'), [242, 178, 92, 0.15]);
  assert.deepEqual(parseColor('transparent'), [0, 0, 0, 0]);
  assert.equal(rgba('#f2b25c', 0.15), 'rgba(242,178,92,0.15)');
  assert.throws(() => parseColor('nope'));
});

test('contrast: composites translucent colours and mixes opaque ones', () => {
  assert.equal(composite('rgba(255,255,255,0.5)', '#000000'), '#808080');
  assert.equal(composite('#ff0000', '#0000ff'), '#ff0000');
  assert.equal(mixColor('#ff0000', '#000000', 0.5), '#800000');
  assert.equal(luminance('#000000'), 0);
  assert.equal(luminance('#FFFFFF'), 1);
  assert.equal(contrastRatio('#FFFFFF', '#000000'), 21);
  assert.ok(Math.abs(contrastRatio('#777777', '#FFFFFF') - 4.478) < 0.01);
  assert.ok(Math.abs(contrastRatio('rgba(255,255,255,0.5)', '#000000') - contrastRatio('#808080', '#000000')) < 1e-9);
});

test('contrast: bestInk picks the readable of black and white', () => {
  assert.equal(bestInk('#FF6B6B'), '#000000');
  assert.equal(bestInk('#B3261E'), '#FFFFFF');
  assert.equal(bestInk('#000000'), '#FFFFFF');
  assert.equal(bestInk('#FFFFFF'), '#000000');
});

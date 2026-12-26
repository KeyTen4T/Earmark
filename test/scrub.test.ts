import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scrubStep } from '../src/player/scrub';

test('scrubStep moves by the step and stays inside the stretch', () => {
  assert.equal(scrubStep(100, 600, 15, 1), 115);
  assert.equal(scrubStep(100, 600, 15, -1), 85);
  assert.equal(scrubStep(590, 600, 15, 1), 600);
  assert.equal(scrubStep(5, 600, 15, -1), 0);
  assert.equal(scrubStep(100, 0, 15, 1), 0);
  assert.equal(scrubStep(NaN, 600, 15, 1), 15);
});

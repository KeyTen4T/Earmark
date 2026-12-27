import { test } from 'node:test';
import assert from 'node:assert/strict';
import { noteListed, sentState, type Sent } from '../src/added';

const H = 'a'.repeat(40);
const have = (...h: string[]) => new Set(h);

test('a result sent from Discover stays added until the library had it and lost it', () => {
  let sent: Record<string, Sent> = { r: { hash: H.toUpperCase(), seen: false } };
  assert.equal(sentState(sent.r, have()), 'added'); // not listed yet
  assert.equal(noteListed(sent, have()), sent); // the same object: nothing to draw again
  sent = noteListed(sent, have(H));
  assert.equal(sentState(sent.r, have(H)), 'added');
  assert.equal(noteListed(sent, have(H)), sent);
  assert.equal(sentState(sent.r, have('b')), undefined); // removed
  assert.equal(sentState(sent.r, have(H)), 'added'); // and back
});

test('one being sent, one never sent and one without a hash', () => {
  assert.equal(sentState('adding', have()), 'adding');
  assert.equal(sentState(undefined, have(H)), undefined);
  const sent: Record<string, Sent> = { a: 'adding', b: { seen: false } };
  assert.equal(noteListed(sent, have(H)), sent);
  assert.equal(sentState(sent.b, have()), 'added');
});

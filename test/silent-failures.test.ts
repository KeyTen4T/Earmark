import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createSaveWatch, WARN_AGAIN_MS } from '../src/player/save-watch';
import { withRetries } from '../src/retry';
import { crashText } from '../src/crash-text';
const { createSecrets } = createRequire(import.meta.url)('../desktop/secrets.js');

test('a place that cannot be saved is warned about once, then again only after a while', () => {
  let now = 0, warned = 0;
  const w = createSaveWatch(() => { warned++; }, () => now);
  w.shown(); w.saved();
  assert.equal(warned, 0);
  w.failed(true); w.failed(true);
  assert.equal(warned, 1);
  now += WARN_AGAIN_MS; w.failed(true);
  assert.equal(warned, 2);
});

test('a save that failed in the background is told on return, unless a later one worked', () => {
  let warned = 0;
  const w = createSaveWatch(() => { warned++; }, () => 0);
  w.failed(false); w.saved(); w.shown();
  assert.equal(warned, 0);
  w.failed(false);
  assert.equal(warned, 0);
  w.shown(); w.shown();
  assert.equal(warned, 1);
});

test('withRetries gives a passing failure another go and reports a lasting one', async () => {
  let n = 0;
  assert.equal(await withRetries(async () => { if (++n < 3) throw new Error('busy'); return 'key'; }, [0, 0]), 'key');
  n = 0;
  await assert.rejects(withRetries(async () => { throw new Error(`no ${++n}`); }, [0, 0]), /no 3/);
});

test('the crash text is short and has no addresses', () => {
  assert.equal(crashText(new TypeError('x is not a function')), 'TypeError: x is not a function');
  assert.doesNotMatch(crashText(new Error('bad https://api.example/requestdl?token=abc123 here')), /abc123|example/);
  assert.equal(crashText(undefined), 'undefined');
  assert.ok(crashText(new Error('y'.repeat(999))).length <= 200);
});

const fakeSafe = (over = {}) => ({
  isEncryptionAvailable: () => true,
  encryptString: (s: string) => Buffer.from(`enc:${s}`),
  decryptString: (b: Buffer) => { const s = b.toString(); if (!s.startsWith('enc:')) throw new Error('cannot decrypt'); return s.slice(4); },
  ...over,
});
const inTemp = (fn: (file: string, dir: string) => void) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'earmark-secrets-'));
  try { fn(path.join(dir, 'secrets.json'), dir); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
};

test('desktop keys: kept encrypted, readable by the owner only, and removed one at a time', () => inTemp((file, dir) => {
  const s = createSecrets({ file: () => file, safeStorage: fakeSafe() });
  assert.equal(s.get('a'), null);
  s.set('a', 'one'); s.set('b', 'two');
  assert.equal(s.get('a'), 'one');
  assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /one|two/);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  s.delete('a');
  assert.equal(s.get('a'), null);
  assert.equal(s.get('b'), 'two');
  assert.deepEqual(fs.readdirSync(dir), ['secrets.json']);
}));

test('desktop keys: a file from an older version still reads', () => inTemp((file) => {
  fs.writeFileSync(file, JSON.stringify({ a: { enc: true, data: Buffer.from('enc:old').toString('base64') }, b: { enc: false, data: 'plain' } }));
  const s = createSecrets({ file: () => file, safeStorage: fakeSafe() });
  assert.equal(s.get('a'), 'old');
  assert.equal(s.get('b'), 'plain');
}));

test('desktop keys: a save that is cut off leaves the old keys whole', (t) => inTemp((file, dir) => {
  const s = createSecrets({ file: () => file, safeStorage: fakeSafe() });
  s.set('a', 'one');
  const broken = t.mock.method(fs, 'renameSync', () => { throw new Error('cut off'); });
  assert.throws(() => s.set('b', 'two'), /cut off/);
  broken.mock.restore();
  assert.equal(s.get('a'), 'one');
  assert.deepEqual(fs.readdirSync(dir), ['secrets.json']);
  fs.writeFileSync(`${file}.new`, 'half'); // left by a power cut
  s.set('b', 'two');
  assert.equal(s.get('b'), 'two');
}));

test('desktop keys: damaged or locked is an error, not an empty store, and a damaged file is kept', () => inTemp((file) => {
  const s = createSecrets({ file: () => file, safeStorage: fakeSafe() });
  for (const bad of ['{"a": {"enc"', '', 'null', '[]']) {
    fs.writeFileSync(file, bad);
    assert.throws(() => s.get('a'), /can’t be read/);
  }
  fs.writeFileSync(file, 'half a fi');
  s.set('a', 'new');
  assert.equal(s.get('a'), 'new');
  assert.equal(fs.readFileSync(`${file}.damaged`, 'utf8'), 'half a fi');
  const locked = createSecrets({ file: () => file, safeStorage: fakeSafe({ decryptString: () => { throw new Error('locked'); } }) });
  assert.throws(() => locked.get('a'), /locked/);
  locked.set('b', 'x'); // the key that can't be opened now is still there afterwards
  assert.equal(s.get('a'), 'new');
}));

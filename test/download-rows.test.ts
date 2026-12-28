import { test } from 'node:test';
import assert from 'node:assert/strict';
import { downloadRows } from '../src/downloads/rows';
import { createBook, type BookStatus, type Downloads } from '../src/downloads/state';

const book = (hash: string, added: number, status: BookStatus, sizes: number[] = [100]) => ({
  ...createBook({ id: added, hash, name: hash, files: sizes.map((size, i) => ({ id: i + 1, name: `${i + 1}.mp3`, size })) }, added),
  status,
});

test('download-rows: unfinished first by status and age, complete last by largest', () => {
  const d: Downloads = {
    failed: book('failed', 10, 'failed'),
    paused: book('paused', 20, 'paused'),
    queued: book('queued', 30, 'queued'),
    downloading: book('downloading', 40, 'downloading'),
    queuedOld: book('queuedOld', 5, 'queued'),
    downloadingNew: book('downloadingNew', 1, 'downloading'),
    small: book('small', 50, 'complete', [100]),
    large: book('large', 60, 'complete', [100, 300]),
    medium: book('medium', 70, 'complete', [200]),
  };
  assert.deepEqual(downloadRows(d).map((b) => b.hash), [
    'downloadingnew', 'downloading',
    'queuedold', 'queued',
    'paused',
    'failed',
    'large', 'medium', 'small',
  ]);
});

test('download-rows: empty stays empty and the map is left as it was', () => {
  assert.deepEqual(downloadRows({}), []);
  const d = { b: book('b', 2, 'complete'), a: book('a', 1, 'queued') };
  const keys = Object.keys(d);
  downloadRows(d);
  assert.deepEqual(Object.keys(d), keys);
});

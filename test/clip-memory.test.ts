import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clipAge, clipMemory, parseClipMemory, type ClipMemory } from '../src/clip-memory';
import type { Clip } from '../src/clips';
import { localDayIndex } from '../src/listening-log';

const day = (n: number, hour = 12) => new Date(2026, 0, 1 + n, hour).getTime();
const clip = (id: string, created: number, extra: Partial<Clip> = {}): Clip =>
  ({ id, hash: 'h', fileId: 1, fileIndex: 0, position: 60, book: 'Emma', created, quote: 'Words.', ...extra });
const none = new Set<string>();
const fresh: ClipMemory = { shown: {} };

test('clip memory: only old clips, one a week, up for the whole day', () => {
  const clips = [clip('a', day(0)), clip('b', day(5))];
  assert.equal(clipMemory(clips, fresh, none, day(29)).clip, null);
  const first = clipMemory(clips, fresh, none, day(40, 8));
  assert.equal(first.clip?.id, 'a'); // the oldest first
  assert.equal(clipMemory(clips, first.state, none, day(40, 23)).clip?.id, 'a');
  assert.equal(clipMemory(clips, first.state, none, day(41)).clip, null);
  assert.equal(clipMemory(clips, first.state, none, day(46)).clip, null);
  const second = clipMemory(clips, first.state, none, day(47));
  assert.equal(second.clip?.id, 'b');
  assert.equal(clipMemory(clips, second.state, none, day(54)).clip, null); // both are resting
  assert.equal(clipMemory(clips, second.state, none, day(160)).clip?.id, 'a');
});

test('clip memory: dismissed or deleted, nothing takes its place until next week', () => {
  const clips = [clip('a', day(0)), clip('b', day(1))];
  const { state } = clipMemory(clips, fresh, none, day(40));
  assert.equal(clipMemory(clips, { ...state, dismissed: true }, none, day(40)).clip, null);
  assert.equal(clipMemory([clips[1]], state, none, day(40)).clip, null);
  const next = clipMemory([clips[1]], state, none, day(47));
  assert.equal(next.clip?.id, 'b');
  assert.deepEqual(Object.keys(next.state.shown), ['b']);
});

test('clip memory: clips with words first, and wordless ones only when they can be played', () => {
  const bare = clip('bare', day(0), { quote: undefined });
  assert.equal(clipMemory([bare, clip('b', day(5))], fresh, new Set(['h']), day(40)).clip?.id, 'b');
  assert.equal(clipMemory([bare], fresh, none, day(40)).clip, null);
  assert.equal(clipMemory([bare], fresh, new Set(['h']), day(40)).clip?.id, 'bare');
  assert.equal(clipMemory([{ ...bare, note: 'Mine' }], fresh, none, day(40)).clip?.id, 'bare');
});

test('clip memory: stored junk is dropped, and a clock set back does not block it for long', () => {
  for (const bad of [null, 5, 'x', { id: 3, day: 1 }, { id: 'a', day: 'x', shown: { a: 'y' } }]) assert.deepEqual(parseClipMemory(bad), { shown: {} });
  const { state } = clipMemory([clip('a', day(0))], fresh, none, day(40));
  assert.deepEqual(parseClipMemory(JSON.parse(JSON.stringify(state))), state);
  assert.equal(clipMemory([clip('a', day(0))], state, none, day(35)).clip?.id, 'a');
});

test('clip memory: a clock set back brings the stored day to today', () => {
  const clips = [clip('a', day(0))];
  const { state } = clipMemory(clips, fresh, none, day(40));
  const back = clipMemory(clips, state, none, day(35));
  assert.equal(back.clip?.id, 'a');
  assert.equal(back.state.day, localDayIndex(day(35)));
  assert.equal(clipMemory(clips, back.state, none, day(36)).clip, null);
  const dismissed = clipMemory(clips, { ...state, dismissed: true }, none, day(35));
  assert.equal(dismissed.clip, null);
  assert.equal(dismissed.state.day, localDayIndex(day(35)));
});

test('clip memory: how long ago', () => {
  assert.equal(clipAge(day(0), day(30)), 'a month ago');
  assert.equal(clipAge(day(0), day(152)), '5 months ago');
  assert.equal(clipAge(day(0), day(365)), 'a year ago');
  assert.equal(clipAge(day(0), day(800)), '2 years ago');
});

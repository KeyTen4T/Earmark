import { test } from 'node:test';
import assert from 'node:assert/strict';
// Plain-language TorBox status for the "Preparing" list is pure (src/torbox.ts).
import { prepStatus, isStuck, magnetForHash, type TBTorrent } from '../src/torbox';

const NOW = 1_700_000_000_000;
const old = new Date(NOW - 31 * 60 * 1000).toISOString();
const recent = new Date(NOW - 5 * 60 * 1000).toISOString();

const t = (over: Partial<TBTorrent>): TBTorrent => ({
  id: 1, name: 'x', hash: 'h'.repeat(40), size: 0,
  download_finished: false, download_present: false, progress: 0, files: null, ...over,
});

test('prepStatus maps each known state to plain language', () => {
  assert.equal(prepStatus(t({ download_state: 'metaDL' }), NOW).text, 'Looking for the torrent');
  assert.equal(prepStatus(t({ download_state: 'checking' }), NOW).text, 'Looking for the torrent');
  assert.equal(prepStatus(t({ download_state: 'checkingResumeData' }), NOW).text, 'Looking for the torrent');
  assert.equal(prepStatus(t({ download_state: 'queued' }), NOW).text, "Waiting in TorBox's queue");
  assert.equal(prepStatus(t({ download_state: 'queuedDL' }), NOW).text, "Waiting in TorBox's queue");
  assert.equal(prepStatus(t({ download_state: 'stalled' }), NOW).text, 'Nobody is sharing it right now');
  assert.equal(prepStatus(t({ download_state: 'stalledDL' }), NOW).text, 'Nobody is sharing it right now');
  assert.equal(prepStatus(t({ download_state: 'paused' }), NOW).text, 'Paused in TorBox');
  assert.equal(prepStatus(t({ download_state: 'pausedDL' }), NOW).text, 'Paused in TorBox');
  assert.equal(prepStatus(t({ download_state: 'uploading' }), NOW).text, 'Ready');
  assert.equal(prepStatus(t({ download_state: 'completed' }), NOW).text, 'Ready');
  assert.equal(prepStatus(t({ download_state: 'cached' }), NOW).text, 'Ready');
});

test('prepStatus builds the downloading text from speed and eta, omitting what is missing', () => {
  const speed = 4.2 * 1024 * 1024; // formatBytes -> 4.2 MB
  assert.equal(prepStatus(t({ download_state: 'downloading', download_speed: speed, eta: 350 }), NOW).text,
    'Downloading · 4.2 MB/s · about 6 min left');
  assert.equal(prepStatus(t({ download_state: 'downloading', download_speed: speed }), NOW).text, 'Downloading · 4.2 MB/s');
  assert.equal(prepStatus(t({ download_state: 'downloading', eta: 4800 }), NOW).text, 'Downloading · about 1 h 20 min left');
  assert.equal(prepStatus(t({ download_state: 'forcedDL' }), NOW).text, 'Downloading');
});

test('prepStatus capitalises an unknown state', () => {
  assert.equal(prepStatus(t({ download_state: 'weirdThing' }), NOW).text, 'WeirdThing');
});

test('prepStatus marks a stale 0% or stalled torrent as not moving', () => {
  const zero = prepStatus(t({ download_state: 'checking', created_at: old, progress: 0 }), NOW);
  assert.equal(zero.notMoving, true);
  assert.equal(zero.text, 'Not moving. Nobody seems to be sharing this.');

  const stalled = prepStatus(t({ download_state: 'stalledDL', created_at: old, progress: 0.4 }), NOW);
  assert.equal(stalled.notMoving, true);
  assert.equal(stalled.text, 'Not moving. Nobody seems to be sharing this.');

  // Recent, or no created_at at all, is not "not moving" yet.
  const fresh = prepStatus(t({ download_state: 'checking', created_at: recent, progress: 0 }), NOW);
  assert.equal(fresh.notMoving, false);
  assert.equal(fresh.text, 'Looking for the torrent');

  const freshStalled = prepStatus(t({ download_state: 'stalled', created_at: recent }), NOW);
  assert.equal(freshStalled.notMoving, false);
  assert.equal(freshStalled.text, 'Nobody is sharing it right now');

  const noDate = prepStatus(t({ download_state: 'checking', progress: 0 }), NOW);
  assert.equal(noDate.notMoving, false);
});

test('prepStatus does not call a queued or paused torrent dead', () => {
  const q = prepStatus(t({ download_state: 'queuedDL', created_at: old, progress: 0 }), NOW);
  assert.deepEqual(q, { text: "Waiting in TorBox's queue", notMoving: false });
  assert.equal(prepStatus(t({ download_state: 'pausedDL', created_at: old }), NOW).notMoving, false);
});

test('prepStatus ignores an eta of 30 days or more', () => {
  const speed = 1024 * 1024; // formatBytes -> 1.0 MB
  // A torrent stuck at 0% "checking" reports eta 8640000 (100 days); don't show it as a wait time.
  assert.equal(prepStatus(t({ download_state: 'downloading', download_speed: speed, eta: 8640000 }), NOW).text,
    'Downloading · 1.0 MB/s');
  assert.equal(prepStatus(t({ download_state: 'downloading', eta: 30 * 24 * 3600 }), NOW).text, 'Downloading');
  // Just under the cap is still shown.
  assert.equal(prepStatus(t({ download_state: 'downloading', eta: 29 * 24 * 3600 }), NOW).text,
    'Downloading · about 696 h left');
});

test('isStuck matches the states TorBox gives up on, including reported missing', () => {
  const stuck = (state: string) => isStuck(t({ download_state: state }));
  assert.equal(stuck('expired'), true);
  assert.equal(stuck('Incomplete'), true);
  assert.equal(stuck('failed'), true);
  assert.equal(stuck('error'), true);
  assert.equal(stuck('reported missing'), true);
  assert.equal(stuck('Missing'), true);
  assert.equal(stuck('checking'), false);
  assert.equal(stuck('downloading'), false);
  // A ready torrent is never stuck, whatever the state text says.
  assert.equal(isStuck(t({ download_state: 'expired', download_finished: true, download_present: true })), false);
});

test('magnetForHash builds a re-add magnet with an encoded display name', () => {
  const h = 'a'.repeat(40);
  assert.equal(magnetForHash(h), `magnet:?xt=urn:btih:${h}`);
  assert.equal(magnetForHash(h.toUpperCase(), 'Andy Weir - Project Hail Mary'),
    `magnet:?xt=urn:btih:${h}&dn=${encodeURIComponent('Andy Weir - Project Hail Mary')}`);
});

test('prepStatus says how many are sharing it, where the service gives a count', () => {
  const text = (over: Partial<TBTorrent>) => prepStatus(t(over), NOW).text;
  assert.equal(text({ download_state: 'metaDL', seeds: 0 }), 'Looking for the torrent · 0 seeders');
  assert.match(text({ download_state: 'downloading', seeds: 1 }), /^Downloading · 1 seeder(?: ·|$)/);
  assert.equal(text({ download_state: 'stalledDL', seeds: 2 }), 'Waiting for data · 2 seeders');
  assert.equal(text({ download_state: 'stalledDL', seeds: 0 }), 'Nobody is sharing it right now');
  assert.equal(text({ download_state: 'metaDL', seeds: null as any }), 'Looking for the torrent');
  const old = new Date(NOW - 3_600_000).toISOString();
  assert.equal(text({ download_state: 'stalledDL', created_at: old, seeds: 2 }), 'Not moving · 2 seeders');
  assert.equal(text({ download_state: 'stalledDL', created_at: old, seeds: 0 }), 'Not moving. Nobody seems to be sharing this.');
});

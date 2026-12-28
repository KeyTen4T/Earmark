import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  adopt, backoffMs, beginFile, bookKey, chapterSource, createBook, currentFile, enoughSpace, failFile, filesToMove, get, hold,
  isComplete, keepBytes, markForRedownload, MAX_FILE_ATTEMPTS, GAIN_BYTES, mayDownload, nextQueued, pause, placeFile, progressFraction, reconcileAfterRestart,
  keptFolder, remainingBytes, remove, resume, resumeAt, settleFile, settleStoppedFile, sharedFolderName, sharedNames, start, takeIds, upsert, usedBytes, verifyFiles,
  waitsFor, wanted,
  type DownloadBook, type Downloads,
} from '../src/downloads/state';

const files = (...sizes: number[]) => sizes.map((size, i) => ({ id: i + 1, name: `${i + 1}.mp3`, size }));

function enqueue(downloads: Downloads, id: number, hash: string, sizes: number[], now: number): Downloads {
  return upsert(downloads, createBook({ id, hash, name: hash, files: files(...sizes) }, now));
}

// ---- queue ordering ----

test('downloads: a book starts queued with every file pending', () => {
  const b = createBook({ id: 7, hash: 'AB', name: 'Book', files: files(100, 200) });
  assert.equal(b.status, 'queued');
  assert.equal(b.hash, 'ab');
  assert.deepEqual(b.files.map((f) => f.status), ['pending', 'pending']);
  assert.equal(remainingBytes(b), 300);
});

test('downloads: one book at a time, oldest first', () => {
  let d: Downloads = {};
  d = enqueue(d, 1, 'a', [100], 1000);
  d = enqueue(d, 2, 'b', [100], 2000);
  d = enqueue(d, 3, 'c', [100], 3000);
  assert.equal(nextQueued(d)?.hash, 'a');
  d = upsert(d, start(get(d, 'a')!));
  // While 'a' is downloading the queue is blocked and 'b' is next in line.
  assert.equal(nextQueued(d)?.hash, 'b');
  d = upsert(d, resume(get(d, 'a')!)); // resume puts it back in the queue
  assert.equal(nextQueued(d)?.hash, 'a');
});

// ---- resume skips done files ----

test('downloads: resume skips files already done', () => {
  let b = createBook({ id: 1, hash: 'h', name: 'B', files: files(100, 100, 100) });
  b = start(b);
  b = beginFile(b, 1);
  b = settleFile(b, 1, 100);
  b = beginFile(b, 2);
  b = pause(b);
  assert.equal(b.status, 'paused');
  assert.equal(currentFile(b)?.id, 2); // file 1 is done, file 2 still to fetch
  b = resume(b);
  assert.equal(b.status, 'queued');
  assert.deepEqual(b.files.map((f) => f.status), ['done', 'pending', 'pending']);
  assert.equal(remainingBytes(b), 200);
  assert.equal(usedBytes(b), 100);
});

// ---- size mismatch ----

test('downloads: a file is done only on an exact size match', () => {
  const b = createBook({ id: 1, hash: 'h', name: 'B', files: files(500) });
  const short = settleFile(b, 1, 499);
  assert.equal(short.files[0].status, 'pending'); // not done, retry queued
  assert.equal(short.files[0].attempts, 1);
  const exact = settleFile(b, 1, 500);
  assert.equal(exact.files[0].status, 'done');
  assert.ok(isComplete(exact));
});

test('downloads: settling a file into a paused or queued book keeps that status unless it completes', () => {
  let paused = pause(beginFile(start(createBook({ id: 1, hash: 'h', name: 'B', files: files(100, 100) })), 1));
  paused = settleStoppedFile(paused, 1, 100);
  assert.equal(paused.status, 'paused');
  assert.equal(paused.files[0].status, 'done');

  let queued = hold(beginFile(start(createBook({ id: 2, hash: 'q', name: 'Q', files: files(100, 100) })), 1));
  queued = settleStoppedFile(queued, 1, 100);
  assert.equal(queued.status, 'queued');
  assert.equal(queued.files[0].status, 'done');

  // A paused book whose last file is done completes.
  let last = pause(beginFile(start(createBook({ id: 3, hash: 'p', name: 'P', files: files(100) })), 1));
  last = settleStoppedFile(last, 1, 100);
  assert.equal(last.status, 'complete');
  assert.ok(isComplete(last));

  // A failed size on a paused book leaves it paused, not failed.
  let bad = pause(beginFile(start(createBook({ id: 4, hash: 'x', name: 'X', files: files(100) })), 1));
  bad = settleStoppedFile(bad, 1, 50);
  assert.equal(bad.status, 'paused');
});

test('downloads: verifyFiles drops done files whose bytes no longer match', () => {
  const b = { ...createBook({ id: 1, hash: 'h', name: 'B', files: files(100, 100) }), status: 'complete' as const,
    files: [{ id: 1, name: '1.mp3', size: 100, status: 'done' as const, received: 100, attempts: 0 },
            { id: 2, name: '2.mp3', size: 100, status: 'done' as const, received: 100, attempts: 0 }] };
  const verified = verifyFiles(b, { 1: 100, 2: 42 });
  assert.equal(verified.files[0].status, 'done');
  assert.equal(verified.files[1].status, 'pending');
  assert.equal(verified.status, 'paused'); // no longer complete; waits for a resume
});

// ---- disk space ----

test('downloads: unknown free space does not block, a genuinely full disk does', () => {
  assert.equal(enoughSpace(null, 100, 50), true); // unknown: cannot tell, so don't block
  assert.equal(enoughSpace(0, 100, 50), false); // full disk (0 bytes) must fail
  assert.equal(enoughSpace(150, 100, 50), true); // exactly needed plus margin
  assert.equal(enoughSpace(149, 100, 50), false);
  assert.equal(enoughSpace(50, 100, 50), false);
});

// ---- failure / backoff ----

test('downloads: backoff grows and a file fails after the cap', () => {
  assert.ok(backoffMs(1) < backoffMs(2));
  assert.ok(backoffMs(2) < backoffMs(3));
  assert.equal(backoffMs(9), backoffMs(MAX_FILE_ATTEMPTS)); // capped

  let b = createBook({ id: 1, hash: 'h', name: 'B', files: files(100) });
  b = start(b);
  b = beginFile(b, 1);
  for (let i = 1; i < MAX_FILE_ATTEMPTS; i++) {
    b = failFile(b, 1, 'boom');
    assert.equal(b.status, 'downloading', `attempt ${i} still retrying`);
    assert.equal(b.files[0].status, 'pending');
  }
  b = failFile(b, 1, 'boom');
  assert.equal(b.status, 'failed');
  assert.equal(b.files[0].status, 'failed');
  assert.equal(b.error, 'boom');
  // Resuming resets the file so the user gets another full set of attempts.
  b = resume(b);
  assert.equal(b.status, 'queued');
  assert.equal(b.files[0].attempts, 0);
});

// ---- remove while downloading ----

test('downloads: removing the active book leaves the queue for the next one', () => {
  let d: Downloads = {};
  d = enqueue(d, 1, 'a', [100], 1000);
  d = enqueue(d, 2, 'b', [100], 2000);
  d = upsert(d, start(get(d, 'a')!));
  const after = remove(d, 'a');
  assert.equal(get(after, 'a'), undefined);
  assert.equal(nextQueued(after)?.hash, 'b');
  // remove is pure: the original map still holds the removed book.
  assert.ok(get(d, 'a'));
});

// ---- partial book: per-chapter local vs stream ----

test('downloads: a partly downloaded book plays local files where present', () => {
  let b = createBook({ id: 1, hash: 'h', name: 'B', files: files(100, 100, 100) });
  b = start(b);
  b = beginFile(b, 1);
  b = settleFile(b, 1, 100);
  b = beginFile(b, 2);
  b = settleFile(b, 2, 100);
  assert.equal(chapterSource(b, 1), 'local');
  assert.equal(chapterSource(b, 2), 'local');
  assert.equal(chapterSource(b, 3), 'stream');
  assert.equal(chapterSource(undefined, 1), 'stream');
  assert.equal(progressFraction(b), Math.min(1, 200 / 300));

  // Local playback failed for chapter 2: it must be fetched again, not left as done.
  b = markForRedownload(b, 2);
  assert.equal(chapterSource(b, 2), 'stream');
  const complete = [1, 2, 3].reduce((x, id) => settleFile(x, id, 100), start(b));
  assert.ok(isComplete(complete));
  assert.equal(markForRedownload(complete, 1).status, 'paused');
});

// ---- restart reconciliation ----

test('downloads: a stalled book becomes paused, the active one is offered for resume', () => {
  let d: Downloads = {};
  d = enqueue(d, 1, 'a', [100], 1000);
  d = enqueue(d, 2, 'b', [100], 2000);
  d = upsert(d, start(get(d, 'a')!));
  d = upsert(d, beginFile(get(d, 'a')!, 1));
  const { downloads, resume: resumeHashes } = reconcileAfterRestart(d);
  assert.deepEqual(resumeHashes, ['a']);
  assert.equal(get(downloads, 'a')?.status, 'paused');
  assert.deepEqual(get(downloads, 'a')?.files.map((f) => f.status), ['pending']);
  assert.equal(get(downloads, 'b')?.status, 'queued'); // never started, stays queued
  assert.deepEqual(bookKey('AB'), 'ab');
});

// ---- Wi-Fi only ----

test('downloads: away from Wi-Fi only a book told to use mobile data goes on', () => {
  let d: Downloads = {};
  d = enqueue(d, 1, 'a', [100], 1000);
  d = enqueue(d, 2, 'b', [100], 2000);
  const away = { wifiOnly: true, wifi: false };
  assert.equal(nextQueued(d, away), undefined);
  assert.equal(nextQueued(d, { wifiOnly: true, wifi: true })?.hash, 'a');
  assert.equal(nextQueued(d, { wifiOnly: false, wifi: false })?.hash, 'a');
  assert.equal(nextQueued(d, { wifiOnly: true, wifi: null })?.hash, 'a'); // unknown never blocks
  d = upsert(d, { ...get(d, 'b')!, anyNetwork: true });
  assert.equal(nextQueued(d, away)?.hash, 'b');
});

test('downloads: losing Wi-Fi puts a book back in the queue, keeping what is done and counting no failure', () => {
  let b = createBook({ id: 1, hash: 'a', name: 'a', files: files(100, 200) }, 1000);
  b = beginFile(settleFile(start(b), 1, 100), 2);
  const held = hold(b);
  assert.equal(held.status, 'queued');
  assert.deepEqual(held.files.map((f) => [f.status, f.attempts]), [['done', 0], ['pending', 0]]);
  assert.equal(held.added, 1000); // its place in the queue
});

test('downloads: pausing takes back the leave to use mobile data', () => {
  const b = { ...start(createBook({ id: 1, hash: 'a', name: 'a', files: files(100) })), anyNetwork: true };
  assert.equal(mayDownload(b, { wifiOnly: true, wifi: false }), true);
  assert.equal(mayDownload(resume(pause(b)), { wifiOnly: true, wifi: false }), false);
});

test('takeIds: a book added to TorBox again gets its new number and keeps its files', () => {
  const book = createBook({ id: 7, hash: 'AB'.repeat(20), name: 'Dune', files: [{ id: 1, name: 'a.mp3', size: 10 }] });
  const all = upsert({}, book);
  assert.equal(takeIds(all, [{ id: 7, hash: 'ab'.repeat(20) }, { id: 9, hash: 'cd'.repeat(20) }, { id: 3 }]), all); // nothing changed
  const next = takeIds(all, [{ id: 8, hash: 'ab'.repeat(20) }]);
  assert.equal(get(next, book.hash)?.id, 8);
  assert.deepEqual(get(next, book.hash)?.files, book.files);
});

test('downloads: files still on the disk put a lost book back on the list', () => {
  const fresh = createBook({ id: 1, hash: 'a', name: 'A', files: files(100, 200) });
  assert.equal(adopt(fresh, { 1: 100, 2: 200 })?.status, 'complete');
  const part = adopt(fresh, { 1: 100, 2: 50 });
  assert.equal(part?.status, 'paused'); // nothing starts by itself
  assert.deepEqual(part?.files.map((f) => f.status), ['done', 'pending']);
  assert.equal(adopt(fresh, { 1: -1, 2: 50 }), null);
});

// ---- the shared folder ----

test('downloads: a folder name is readable and no other book has it', () => {
  const other = { ...createBook({ id: 1, hash: 'a', name: 'A', files: files(1) }), folder: 'frank herbert - dune' };
  assert.equal(sharedFolderName('Dune', 'Frank Herbert', {}, () => false), 'Frank Herbert - Dune');
  assert.equal(sharedFolderName('Dune', 'Frank Herbert', { a: other }, () => false), 'Frank Herbert - Dune (2)');
  assert.equal(sharedFolderName('Dune', undefined, {}, (n) => n === 'Dune'), 'Dune (2)');
  assert.equal(sharedFolderName('100% #1', undefined, {}, () => false), '100 1');
});

test('downloads: names in the shared folder hold no sign Android refuses in a file address', () => {
  const file = 'HP/Harry Potter and the Philosopher’s Stone [Opus 5.1ch Encode].opus';
  const one = (name: string) => sharedNames(createBook({ id: 1, hash: 'h', name: 'B', files: [{ id: 5, name, size: 1 }] }))[5];
  assert.equal(one(file), 'Harry Potter and the Philosopher’s Stone (Opus 5.1ch Encode).opus');
  assert.equal(sharedFolderName('Dune [Unabridged]', '{Frank} Herbert', {}, () => false), '(Frank) Herbert - Dune (Unabridged)');
  // One that failed on such a name before gets a good one; what is there already keeps its own.
  const failed = placeFile(createBook({ id: 1, hash: 'h', name: 'B', files: [{ id: 5, name: file, size: 1 }] }), 5, 'Stone [Opus].opus');
  assert.equal(sharedNames(failed)[5], 'Harry Potter and the Philosopher’s Stone (Opus 5.1ch Encode).opus');
  assert.equal(sharedNames({ ...failed, files: failed.files.map((f) => ({ ...f, status: 'done' as const })) })[5], 'Stone [Opus].opus');
  assert.equal(keptFolder({ ...failed, folder: 'Dune [1]' }), undefined);
  assert.equal(keptFolder({ ...failed, folder: 'Dune (1)' }), 'Dune (1)');
  for (let c = 32; c < 127; c++) {
    const sign = String.fromCharCode(c);
    for (const name of [one(`a${sign}b.mp3`), sharedFolderName(`a${sign}b`, undefined, {}, () => false)]) {
      assert.match(name, /^[A-Za-z0-9 _\-!.~'()*,;:$&+=@]+$/, `the sign ${sign}`);
    }
  }
});

test('downloads: files on two discs with one name stay in order', () => {
  const b = createBook({ id: 1, hash: 'h', name: 'B', files: [{ id: 5, name: 'B/CD1/01.mp3', size: 1 }, { id: 9, name: 'B/CD2/01.mp3', size: 1 }] });
  assert.deepEqual(sharedNames(b), { 5: '01 - 01.mp3', 9: '02 - 01.mp3' });
  assert.deepEqual(sharedNames(placeFile(b, 9, 'old name.mp3')), { 5: '01 - 01.mp3', 9: 'old name.mp3' });
});

test('downloads: only finished files still in the app’s own storage are moved, smallest first', () => {
  let b = createBook({ id: 1, hash: 'h', name: 'B', files: files(300, 100, 200, 50) });
  for (const [id, size] of [[1, 300], [2, 100], [3, 200]]) b = settleFile(b, id, size);
  b = placeFile(b, 3, '3.mp3');
  assert.deepEqual(filesToMove({ h: b }), [{ hash: 'h', id: 2, size: 100 }, { hash: 'h', id: 1, size: 300 }]);
  assert.equal(verifyFiles(b, { 1: 300, 2: 100, 3: 200 }).files[2].saved, '3.mp3'); // a check of the disk keeps the place
});

// ---- kept bytes and resume points ----

test('downloads: kept bytes go on at the smaller of kept and what is on disk', () => {
  const f = { id: 1, name: '1.mp3', size: 1000, status: 'downloading' as const, received: 0, attempts: 0, kept: 400 };
  assert.equal(resumeAt(f, 700), 400);
  assert.equal(resumeAt(f, 250), 250);
  assert.equal(resumeAt(f, null), 0); // nothing on disk
  assert.equal(resumeAt(f, 0), 0);
  assert.equal(resumeAt({ ...f, kept: 1200 }, 2000), 0); // kept larger than the file
  assert.equal(resumeAt({ ...f, kept: undefined }, 500), 0);
});

test('downloads: keepBytes leaves a finished file alone', () => {
  const b = settleFile(createBook({ id: 1, hash: 'h', name: 'B', files: files(100) }), 1, 100);
  const kept = keepBytes(b, 1, 50);
  assert.equal(kept.files[0].status, 'done');
  assert.equal(kept.files[0].kept, undefined);
  assert.equal(kept.files[0].received, 100);
});

test('downloads: pause, hold, resume and restart keep kept bytes and show them as received', () => {
  const partial = () => {
    let b = start(createBook({ id: 1, hash: 'h', name: 'B', files: files(100, 100) }));
    b = beginFile(b, 1);
    return keepBytes(b, 1, 40);
  };
  const check = (b: DownloadBook) => {
    assert.equal(b.files[0].kept, 40);
    assert.equal(b.files[0].received, 40);
  };
  check(pause(partial()));
  check(hold(partial()));
  check(resume(partial()));
  const { downloads } = reconcileAfterRestart({ h: partial() });
  check(get(downloads, 'h')!);
});

test('downloads: remainingBytes subtracts kept bytes', () => {
  let b = createBook({ id: 1, hash: 'h', name: 'B', files: files(100, 200, 300) });
  b = keepBytes(b, 1, 40);
  b = keepBytes(b, 2, 200);
  assert.equal(remainingBytes(b), 60 + 0 + 300);
  b = settleFile(b, 3, 300);
  assert.equal(remainingBytes(b), 60);
  const over = keepBytes(createBook({ id: 2, hash: 'o', name: 'O', files: files(100) }), 1, 150);
  assert.equal(remainingBytes(over), 0);
});

test('downloads: a finished file, a size mismatch and markForRedownload drop kept bytes', () => {
  let b = start(createBook({ id: 1, hash: 'h', name: 'B', files: files(100) }));
  b = beginFile(b, 1);
  b = keepBytes(b, 1, 40);
  const done = settleFile(b, 1, 100);
  assert.equal(done.files[0].status, 'done');
  assert.equal(done.files[0].kept, undefined);
  assert.equal(done.files[0].received, 100);
  const bad = settleFile(b, 1, 50);
  assert.equal(bad.files[0].status, 'pending');
  assert.equal(bad.files[0].kept, undefined);
  const redo = markForRedownload(b, 1);
  assert.equal(redo.files[0].status, 'pending');
  assert.equal(redo.files[0].kept, undefined);
  assert.equal(redo.files[0].received, 0);
});

// ---- retry counts ----

test('downloads: an attempt that gained ground starts the failure count over', () => {
  let b = start(createBook({ id: 1, hash: 'h', name: 'B', files: files(1000) }));
  b = beginFile(b, 1);
  for (let i = 0; i < MAX_FILE_ATTEMPTS + 3; i++) {
    b = failFile(b, 1, 'flaky', undefined, GAIN_BYTES);
    assert.equal(b.status, 'downloading');
    assert.equal(b.files[0].attempts, 1);
  }
  // Just under GAIN_BYTES is no progress, so it still fails after MAX_FILE_ATTEMPTS in all.
  b = failFile(b, 1, 'tiny', undefined, GAIN_BYTES - 1);
  assert.equal(b.files[0].attempts, 2);
  b = failFile(b, 1, 'tiny', undefined, GAIN_BYTES - 1);
  assert.equal(b.status, 'failed');
  assert.equal(b.files[0].attempts, MAX_FILE_ATTEMPTS);

  let c = start(createBook({ id: 2, hash: 'z', name: 'Z', files: files(1000) }));
  c = beginFile(c, 1);
  for (let i = 1; i < MAX_FILE_ATTEMPTS; i++) {
    c = failFile(c, 1, 'boom');
    assert.equal(c.status, 'downloading');
  }
  c = failFile(c, 1, 'boom');
  assert.equal(c.status, 'failed');
  assert.equal(c.files[0].attempts, MAX_FILE_ATTEMPTS);
});

// ---- waiting and what Android should do ----

test('downloads: hold keeps anyNetwork, pause drops it', () => {
  const b = { ...start(createBook({ id: 1, hash: 'a', name: 'a', files: files(100) })), anyNetwork: true };
  const held = hold(b);
  assert.equal(held.status, 'queued');
  assert.equal(held.anyNetwork, true);
  const paused = pause(b);
  assert.equal(paused.status, 'paused');
  assert.equal(paused.anyNetwork, undefined);
  assert.equal(hold({ ...b, anyNetwork: undefined }).anyNetwork, undefined);
});

test('downloads: waitsFor says why a queued book is waiting', () => {
  const q = createBook({ id: 1, hash: 'a', name: 'a', files: files(100) });
  const wifiOnly = { wifiOnly: true, wifi: false, online: true };
  assert.equal(waitsFor(q, wifiOnly), 'wifi');
  assert.equal(waitsFor({ ...q, anyNetwork: true }, wifiOnly), null);
  assert.equal(waitsFor(q, { wifiOnly: true, wifi: false, online: false }), 'wifi'); // Wi-Fi comes first
  assert.equal(waitsFor(q, { wifiOnly: true, wifi: true, online: false }), 'connection');
  assert.equal(waitsFor(q, { wifiOnly: false, wifi: false, online: false }), 'connection');
  assert.equal(waitsFor({ ...q, anyNetwork: true }, { wifiOnly: false, wifi: false, online: false }), 'connection');
  assert.equal(waitsFor(q, { wifiOnly: true, wifi: true, online: true }), null);
  assert.equal(waitsFor(q, { wifiOnly: true, wifi: false, online: null }), 'wifi');
  assert.equal(waitsFor(q, { wifiOnly: true, wifi: true, online: null }), null); // unknown online is not offline
  assert.equal(waitsFor(q, { wifiOnly: true, wifi: null, online: null }), null);
  for (const status of ['downloading', 'paused', 'failed', 'complete'] as const) {
    assert.equal(waitsFor({ ...q, status }, { wifiOnly: true, wifi: false, online: false }), null, status);
  }
  assert.equal(waitsFor(undefined, wifiOnly), null);
});

test('downloads: wanted says run, wait or none, and whether any network will do', () => {
  const q = createBook({ id: 1, hash: 'a', name: 'a', files: files(100) });
  const mobile = { ...q, anyNetwork: true };
  assert.deepEqual(wanted({}, { wifiOnly: true, wifi: false, online: true }), { need: 'none', any: false });
  assert.deepEqual(wanted({}, { wifiOnly: false, wifi: false, online: true }), { need: 'none', any: false });
  assert.deepEqual(wanted({ a: q }, { wifiOnly: true, wifi: false, online: true }), { need: 'wait', any: false });
  assert.deepEqual(wanted({ a: q }, { wifiOnly: true, wifi: true, online: true }), { need: 'run', any: false });
  assert.deepEqual(wanted({ a: mobile }, { wifiOnly: true, wifi: false, online: true }), { need: 'run', any: true });
  assert.deepEqual(wanted({ a: q }, { wifiOnly: false, wifi: false, online: true }), { need: 'run', any: true });
  // Offline stops even a book that may use mobile data.
  assert.equal(wanted({ a: mobile }, { wifiOnly: false, wifi: false, online: false }).need, 'wait');
  assert.equal(wanted({ a: q }, { wifiOnly: false, wifi: false, online: false }).need, 'wait');
  // Unknown online holds nothing back.
  assert.equal(wanted({ a: q }, { wifiOnly: false, wifi: null, online: null }).need, 'run');
  assert.equal(wanted({ a: q }, { wifiOnly: true, wifi: null, online: null }).need, 'run');
  // A book already downloading asks to keep going.
  assert.equal(wanted({ a: { ...q, status: 'downloading' } }, { wifiOnly: false, wifi: null, online: null }).need, 'run');
});

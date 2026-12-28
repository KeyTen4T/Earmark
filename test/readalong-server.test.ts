import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  chooseBuildPath, normalizeServerUrl, insecureServerUrl, sameServer, serverEndpoint, errorForStatus, networkErrorMessage,
  validateJob, validateJobSummary, isJobStatus, jobRunning, getJobPartial, createPickup, dropPickup, ServerError,
  type ServerJob,
} from '../src/readalong/server';
import {
  addPending, buildingNow, clearPending, pendingFor, pendingOutcome, partialShouldFetch, type PendingJobs,
} from '../src/readalong/pending';
import type { ReadalongRecord } from '../src/readalong/anchors';
import { buildProgress, progressPercent, serverState } from '../src/readalong/build-progress';

// --------------------------------------------------------------------------------------
// URL joining
// --------------------------------------------------------------------------------------

test('normalizeServerUrl adds the /readalong prefix and drops trailing slashes', () => {
  assert.equal(normalizeServerUrl('https://h/readalong'), 'https://h/readalong');
  assert.equal(normalizeServerUrl('https://h/readalong/'), 'https://h/readalong');
  assert.equal(normalizeServerUrl('https://h/readalong//'), 'https://h/readalong');
  assert.equal(normalizeServerUrl('https://h'), 'https://h/readalong');
  assert.equal(normalizeServerUrl('https://h/'), 'https://h/readalong');
  assert.equal(normalizeServerUrl('  https://h:8443/readalong  '), 'https://h:8443/readalong');
  assert.equal(normalizeServerUrl(''), '');
});

test('serverEndpoint joins the normalised URL and a path with or without a slash', () => {
  assert.equal(serverEndpoint('https://h/readalong/', '/v1/jobs'), 'https://h/readalong/v1/jobs');
  assert.equal(serverEndpoint('https://h', 'v1/jobs'), 'https://h/readalong/v1/jobs');
  assert.equal(serverEndpoint('https://h/readalong', '/v1/health'), 'https://h/readalong/v1/health');
});

// --------------------------------------------------------------------------------------
// Error mapping
// --------------------------------------------------------------------------------------

test('errorForStatus maps each status to a readable message', () => {
  assert.match(errorForStatus(400), /rejected the request/);
  assert.match(errorForStatus(400, 'paragraphsSha1 does not match'), /paragraphsSha1 does not match/);
  assert.match(errorForStatus(401), /rejected the token/);
  assert.match(errorForStatus(404), /no job for that book/);
  assert.match(errorForStatus(413), /too large/);
  assert.match(errorForStatus(429), /busy/);
  assert.match(errorForStatus(500), /HTTP 500/);
});

test('networkErrorMessage names the server and never leaks a bare exception', () => {
  assert.match(networkErrorMessage(), /Could not reach the read-along server/);
  assert.match(networkErrorMessage(new Error('fetch failed')), /fetch failed/);
});

// --------------------------------------------------------------------------------------
// Response validation
// --------------------------------------------------------------------------------------

const record: ReadalongRecord = {
  epub: { hash: 'a'.repeat(40), fileId: 3, title: 'Dune', paragraphs: 4, paragraphsSha1: 'z' },
  files: [{ id: 7, duration: 10, anchors: [[0, 0, 0]] }],
  created: 1000,
};

test('validateJobSummary accepts a queue response and rejects malformed ones', () => {
  assert.deepEqual(validateJobSummary({ id: 'abc', status: 'queued', position: 2 }),
    { id: 'abc', status: 'queued', position: 2 });
  assert.throws(() => validateJobSummary({ status: 'queued' }), ServerError);
  assert.throws(() => validateJobSummary({ id: 'abc', status: 'nonsense' }), /unknown job status/);
  assert.throws(() => validateJobSummary(null), /unexpected response/);
});

test('a finished record is checked down to its anchors, and keeps what a valid one has', () => {
  const done = (r: unknown) => validateJob({ id: 'abc', status: 'done', record: r }).record;
  const full = { ...record, timing: 2, files: [{ ...record.files[0], covered: [[0, 5]] }] };
  assert.deepEqual(done(record), record);
  assert.deepEqual(done(full), full);
  const file = record.files[0];
  for (const broken of [
    { ...record, epub: { ...record.epub, fileId: 'x' } }, { ...record, files: [null] }, { ...record, files: [{ ...file, anchors: [[0, 0]] }] },
    { ...record, files: [{ ...file, anchors: [['0', 0, 0]] }] }, { ...record, files: [{ ...file, covered: [[1]] }] }, { ...record, created: undefined },
  ]) assert.throws(() => done(broken), /malformed record/);
});

test('validateJob normalises a job and rejects a malformed one', () => {
  const job = validateJob({ id: 'abc', status: 'building', done: 3, total: 10, matched: 2, error: null, record });
  assert.equal(job.status, 'building');
  assert.equal(job.done, 3);
  assert.equal(job.total, 10);
  assert.equal(job.record, null, 'a running job never exposes the record');
  assert.equal(job.error, null);

  // A done job must carry a usable record.
  assert.throws(() => validateJob({ id: 'abc', status: 'done' }), /malformed record/);
  assert.throws(() => validateJob({ id: 'abc', status: 'done', record: { epub: {} } }), /malformed record/);

  const done = validateJob({ id: 'abc', status: 'done', matched: 8, total: 10, record });
  assert.equal(done.record?.epub.title, 'Dune');
  assert.equal(done.matched, 8);

  // Missing/unknown status is rejected.
  assert.throws(() => validateJob({ id: 'abc' }), /unknown job status/);
  assert.throws(() => validateJob('not a job'), /unexpected response/);
});

test('validateJob reads partialDone and defaults it to 0 for an old server', () => {
  const withPartial = validateJob({ id: 'abc', status: 'building', partialDone: 42, record });
  assert.equal(withPartial.partialDone, 42);
  // Old servers send no partialDone; the client treats that as 0 (nothing new to fetch).
  const old = validateJob({ id: 'abc', status: 'building', record });
  assert.equal(old.partialDone, 0);
  assert.equal(old.sendsPartials, false);
  assert.equal(validateJob({ id: 'abc', status: 'queued', partialDone: 0 }).sendsPartials, true);
  assert.equal(validateJob({ id: 'abc', status: 'building', partialDone: 'x', record }).partialDone, 0);
});

test('getJobPartial returns the record, or null on a 404', async () => {
  const cfg = { url: 'https://h/readalong', token: 'tok' };
  const partial: ReadalongRecord = { ...record, partial: true };
  const ok = (async () => ({ ok: true, status: 200, json: async () => partial } as any)) as unknown as typeof fetch;
  assert.deepEqual(await getJobPartial('job-1', { config: cfg, fetchImpl: ok }), partial);

  const missing = (async () => ({ ok: false, status: 404, json: async () => ({ error: 'not found' }) } as any)) as unknown as typeof fetch;
  assert.equal(await getJobPartial('job-1', { config: cfg, fetchImpl: missing }), null);

  // A malformed (non-record) body is also null, not a thrown error.
  const junk = (async () => ({ ok: true, status: 200, json: async () => ({ nope: 1 }) } as any)) as unknown as typeof fetch;
  assert.equal(await getJobPartial('job-1', { config: cfg, fetchImpl: junk }), null);
});

test('job status helpers agree on which states are running', () => {
  assert.ok(isJobStatus('downloading'));
  assert.ok(!isJobStatus('finished'));
  for (const s of ['queued', 'running', 'downloading', 'building'] as const) assert.ok(jobRunning(s), s);
  for (const s of ['done', 'failed', 'cancelled'] as const) assert.ok(!jobRunning(s), s);
});

// --------------------------------------------------------------------------------------
// Pending-job store logic
// --------------------------------------------------------------------------------------

const runningJob: ServerJob = {
  id: 'j1', status: 'building', position: 1, done: 1, total: 10, matched: 0,
  bytes: 0, bytesTotal: 0, error: null, record: null, partialDone: 0, createdAt: 1, updatedAt: 2,
};

test('pending store adds, finds and clears per book', () => {
  let all: PendingJobs = {};
  all = addPending(all, 'ABC123', 'job-1', 111);
  assert.deepEqual(pendingFor(all, 'abc123'), { jobId: 'job-1', submittedAt: 111 });
  assert.deepEqual(pendingFor(all, 'ABC123'), { jobId: 'job-1', submittedAt: 111 });
  assert.equal(pendingFor(all, 'other'), null);

  all = addPending(all, 'other', 'job-2', 222);
  assert.equal(Object.keys(all).length, 2);

  const cleared = clearPending(all, 'ABC123');
  assert.equal(pendingFor(cleared, 'abc123'), null);
  assert.deepEqual(pendingFor(cleared, 'other'), { jobId: 'job-2', submittedAt: 222 });
  assert.equal(clearPending(cleared, 'missing'), cleared, 'clearing an absent entry is a no-op');
});

test('pendingOutcome hands a done job its record to save', () => {
  const done: ServerJob = { ...runningJob, status: 'done', record };
  assert.deepEqual(pendingOutcome(done), { kind: 'done', record });

  assert.deepEqual(pendingOutcome(runningJob), { kind: 'pending', status: 'building' });
  assert.deepEqual(pendingOutcome({ ...runningJob, status: 'failed', error: 'boom' }),
    { kind: 'failed', message: 'boom' });
  assert.deepEqual(pendingOutcome({ ...runningJob, status: 'cancelled' }), { kind: 'cancelled' });
});

test('partialShouldFetch fetches only when a running job advanced past the stored partial', () => {
  const building = (partialDone: number): ServerJob => ({ ...runningJob, status: 'building', partialDone });
  // More chunks done than we have -> fetch.
  assert.equal(partialShouldFetch(building(10), 0), true);
  assert.equal(partialShouldFetch(building(10), 9), true);
  // No advance (or a regress) -> skip.
  assert.equal(partialShouldFetch(building(10), 10), false);
  assert.equal(partialShouldFetch(building(10), 11), false);
  // A finished job is never polled for a partial.
  assert.equal(partialShouldFetch({ ...building(10), status: 'done' }, 0), false);
  assert.equal(partialShouldFetch({ ...building(10), status: 'failed' }, 0), false);
});

test('pending store flows a job from submitted to saved record then cleared', () => {
  // Submit: remember it.
  let all: PendingJobs = addPending({}, 'book', 'job-9', 1);
  const entry = pendingFor(all, 'book')!;
  assert.equal(entry.jobId, 'job-9');

  // Poll: still running, keep it.
  assert.equal(pendingOutcome({ ...runningJob, id: entry.jobId }).kind, 'pending');
  assert.equal(pendingFor(all, 'book')!.jobId, 'job-9');

  // Finish: the record is handed to saveReadalong, and the entry is cleared.
  const outcome = pendingOutcome({ ...runningJob, id: entry.jobId, status: 'done', record });
  assert.equal(outcome.kind, 'done');
  const saved = outcome.kind === 'done' ? outcome.record : null;
  assert.equal(saved?.epub.title, 'Dune');
  all = clearPending(all, 'book');
  assert.equal(pendingFor(all, 'book'), null);
});

// --------------------------------------------------------------------------------------
// Build path choice
// --------------------------------------------------------------------------------------

test('chooseBuildPath prefers local, then a server, then nothing', () => {
  assert.equal(chooseBuildPath(true, true), 'local');
  assert.equal(chooseBuildPath(true, false), 'local');
  assert.equal(chooseBuildPath(false, true), 'server');
  assert.equal(chooseBuildPath(false, false), 'none');
});

test('the reader shows how far a running build is, and nothing once it ends', () => {
  const at = (over: object) => buildProgress(serverState(validateJob({ id: 'a', status: 'building', ...over })));
  assert.deepEqual(at({ done: 30, total: 120 }), { label: 'Building the read-along', value: 0.25 });
  assert.equal(at({ done: 0, total: 0 })?.value, null); // nothing to measure yet
  assert.equal(at({ done: 9, total: 8 })?.value, 1);
  assert.equal(at({ status: 'downloading', bytes: 5, bytesTotal: 10 })?.value, 0.5);
  assert.deepEqual(at({ status: 'queued', position: 3 }), { label: 'Queued on the server (position 3)…', value: null });
  const waiting = validateJob({ id: 'a', status: 'queued', position: 2 });
  assert.equal(buildProgress(serverState(waiting, 'Dune'))?.label, 'Queued on the server (position 2). Now building “Dune”.');
  for (const status of ['failed', 'cancelled']) assert.equal(at({ status }), null);
  assert.equal(at({ status: 'done', record }), null);
});

test('the build percentage rounds down, so 100% means finished', () => {
  assert.equal(progressPercent(0.999), '99%');
  assert.equal(progressPercent(0.29), '29%');
  assert.equal(progressPercent(1), '100%');
});

test('insecureServerUrl allows https and plain http only at home', () => {
  for (const ok of ['https://h.example/readalong', 'http://localhost:8080', 'http://127.0.0.1:8080', 'http://192.168.1.20/readalong',
    'http://10.0.2.2:8789', 'http://172.20.0.5', 'http://nas.local', 'http://[::1]:8080', 'http://u:p@192.168.0.9', ''])
    assert.equal(insecureServerUrl(ok), null, ok);
  for (const bad of ['http://h.example/readalong', 'HTTP://h.example', 'http://172.32.0.1', 'http://8.8.8.8', 'http://192.168.1.2.evil.test',
    'http://localhost.evil.test', 'http://10.0.0.1@evil.test'])
    assert.ok(insecureServerUrl(bad), bad);
});

test('insecureServerUrl reads the address as a browser does, so no trick passes for a home address', () => {
  for (const u of ['http://evil.example\\@192.168.1.2/', 'http:/evil.example', 'http:evil.example', 'http:\\\\evil.example', 'http://localhost@evil.example/', 'http://a@localhost@evil.example/']) {
    assert.ok(insecureServerUrl(u), u);
  }
  for (const u of ['http://192.168.1.2:8080/readalong', 'http://me@nas.local', 'http://[::1]:80/', 'https://books.example']) assert.equal(insecureServerUrl(u), null, u);
});

test('insecureServerUrl refuses IPv4 parts with leading zeros and keeps normal private addresses', () => {
  for (const u of ['http://010.0.0.1', 'http://10.0.0.01', 'http://192.168.01.0', 'http://172.010.0.1', 'http://127.00.0.1']) {
    assert.ok(insecureServerUrl(u), u);
  }
  for (const u of ['http://10.0.0.1', 'http://192.168.1.0']) assert.equal(insecureServerUrl(u), null, u);
});

test('clearPending leaves another job of the same book alone when told which one ended', () => {
  const all = addPending({}, 'AA', 'new', 1);
  assert.equal(clearPending(all, 'aa', 'old'), all);
  assert.deepEqual(clearPending(all, 'aa', 'new'), {});
});

test('a token goes only to the server it was entered for', () => {
  const home = 'https://books.example.org/readalong';
  for (const same of ['https://books.example.org', 'HTTPS://Books.Example.org:443/other', ' https://books.example.org/readalong/ ']) assert.ok(sameServer(home, same), same);
  for (const other of ['', 'https://evil.example', 'http://books.example.org', 'https://books.example.org:8443', 'https://books.example.org@evil.example/',
    'https://evil.example\\@books.example.org', 'https://books.example.org.evil.example']) assert.ok(!sameServer(home, other), other);
  assert.ok(!sameServer('', '')); // no address yet: nothing to match
});

test('a waiting book finds the one being built among those this device sent', async () => {
  let all = addPending({}, 'WAIT', 'w', 30, 'Waiting');
  all = addPending(all, 'late', 'l', 40, 'Later');
  all = addPending(all, 'done', 'd', 10, 'Done');
  all = addPending(all, 'BUSY', 'b', 20, 'Dune');
  assert.equal(all.busy.title, 'Dune');
  const asked: string[] = [];
  const status: Record<string, any> = { d: 'done', b: 'building', l: 'queued', w: 'queued' };
  const ask = async (id: string) => { asked.push(id); return status[id]; };
  assert.equal(await buildingNow(all, 'w', ask), 'busy');
  assert.deepEqual(asked, ['d', 'b']); // oldest first, never itself, and no further than needed
  // One sent by another device, or a server out of reach: nothing to name.
  status.b = null;
  assert.equal(await buildingNow(all, 'w', ask), null);
  for (const s of ['running', 'downloading']) { status.b = s; assert.equal(await buildingNow(all, 'w', ask), 'busy'); }
});

// --------------------------------------------------------------------------------------
// An EPUB held for an e-reader
// --------------------------------------------------------------------------------------

const epubFile = { hash: 'b'.repeat(40), fileId: 3 };
const answering = (status: number, body: unknown, seen: { url: string; init?: RequestInit }[] = []) =>
  async (url: string, init?: RequestInit) => { seen.push({ url, init }); return new Response(JSON.stringify(body), { status }); };

test('createPickup asks for one file and gives its address and code', async () => {
  const seen: { url: string; init?: RequestInit }[] = [], id = 'c'.repeat(32);
  const config = { url: 'https://h', token: 'tok' };
  const p = await createPickup(epubFile, { config, fetchImpl: answering(200, { id, code: 'c0de', size: 9, expires: 5 }, seen) });
  assert.deepEqual(p, { id, code: 'c0de', size: 9, expires: 5, url: `https://h/readalong/v1/pickups/${id}` });
  assert.deepEqual(JSON.parse(String(seen[0].init?.body)), epubFile);
  await dropPickup(p, answering(200, {}, seen));
  assert.equal(seen[1].url, p.url);
  assert.equal((seen[1].init?.headers as Record<string, string>).Authorization, 'Bearer c0de');
});

test('createPickup says what is wrong, and never uses plain http', async () => {
  const config = { url: 'https://h', token: 'tok' };
  await assert.rejects(createPickup(epubFile, { config, fetchImpl: answering(404, { error: 'not found' }) }), /Update your read-along server/);
  await assert.rejects(createPickup(epubFile, { config, fetchImpl: answering(409, { error: 'That file isn’t an EPUB.' }) }), /isn’t an EPUB/);
  await assert.rejects(createPickup(epubFile, { config, fetchImpl: answering(200, { id: '../x', code: 'c', size: 1, expires: 1 }) }), /unexpected/);
  await assert.rejects(createPickup(epubFile, { config: { url: 'http://192.168.1.2', token: 'tok' }, fetchImpl: async () => { throw new Error('asked'); } }), /https/);
});

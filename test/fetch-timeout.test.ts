import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fetchWithTimeout, TimeoutError } from '../src/fetch-timeout';

const ok = { ok: true, status: 200 } as any;

const resolves = (ms: number, body: any = ok) => (async (_url: string, _init?: RequestInit) => {
  await new Promise((r) => setTimeout(r, ms));
  return {
    ok: true, status: 200,
    json: async () => body,
    text: async () => JSON.stringify(body),
    arrayBuffer: async () => new ArrayBuffer(0),
  };
}) as unknown as typeof fetch;

// Headers resolve, but every body read hangs forever (and ignores the abort signal).
const headersOnly = (ms = 0) => (async (_url: string, _init?: RequestInit) => {
  await new Promise((r) => setTimeout(r, ms));
  const never = () => new Promise<any>(() => {});
  return { ok: true, status: 200, json: never, text: never, arrayBuffer: never };
}) as unknown as typeof fetch;

const bodyLater = (ms: number, body: any) => (async (_url: string, _init?: RequestInit) => ({
  ok: true, status: 200,
  json: async () => { await new Promise((r) => setTimeout(r, ms)); return body; },
  text: async () => { await new Promise((r) => setTimeout(r, ms)); return typeof body === 'string' ? body : JSON.stringify(body); },
  arrayBuffer: async () => { await new Promise((r) => setTimeout(r, ms)); return new ArrayBuffer(body); },
})) as unknown as typeof fetch;

// A fetch that hangs until its signal aborts, rejecting the way fetch does.
const hangsUntilAborted = ((_url: string, init?: RequestInit) => new Promise<any>((_resolve, reject) => {
  const signal = init?.signal;
  const abort = () => { const e = new Error('Aborted'); e.name = 'AbortError'; reject(e); };
  if (signal?.aborted) abort();
  else signal?.addEventListener('abort', abort);
})) as unknown as typeof fetch;

test('fetchWithTimeout: resolves when the request is in time', async () => {
  const res = await fetchWithTimeout('https://x', {}, 100, resolves(5));
  assert.equal(res.ok, true);
  await res.json();
});

test('fetchWithTimeout: throws a distinguishable TimeoutError on timeout', async () => {
  await assert.rejects(
    fetchWithTimeout('https://x', {}, 10, hangsUntilAborted),
    (e: any) => e instanceof TimeoutError && e.name === 'TimeoutError',
  );
});

test('fetchWithTimeout: a caller abort is not reported as a timeout', async () => {
  const ctl = new AbortController();
  const p = fetchWithTimeout('https://x', { signal: ctl.signal }, 10_000, hangsUntilAborted);
  ctl.abort();
  await assert.rejects(p, (e: any) => e.name === 'AbortError' && !(e instanceof TimeoutError));
});

test('fetchWithTimeout: a body read that hangs throws TimeoutError after the limit', async () => {
  for (const method of ['json', 'text', 'arrayBuffer'] as const) {
    const res = await fetchWithTimeout('https://x', {}, 15, headersOnly());
    await assert.rejects(
      (res[method]() as Promise<unknown>),
      (e: any) => e instanceof TimeoutError && e.name === 'TimeoutError',
      `${method}() should time out`,
    );
  }
});

test('fetchWithTimeout: a body that arrives in time works', async () => {
  const res = await fetchWithTimeout('https://x', {}, 100, bodyLater(5, { hello: 'world' }));
  assert.deepEqual(await res.json(), { hello: 'world' });

  const textRes = await fetchWithTimeout('https://x', {}, 100, bodyLater(5, 'hello'));
  assert.equal(await textRes.text(), 'hello');

  const bytesRes = await fetchWithTimeout('https://x', {}, 100, bodyLater(5, 16));
  assert.equal((await bytesRes.arrayBuffer()).byteLength, 16);
});

test('fetchWithTimeout: a caller abort during the body read is an abort, not a timeout', async () => {
  const ctl = new AbortController();
  const res = await fetchWithTimeout('https://x', { signal: ctl.signal }, 100, headersOnly());
  const body = res.json();
  await new Promise((r) => setTimeout(r, 5));
  ctl.abort();
  await assert.rejects(body, (e: any) => e.name === 'AbortError' && !(e instanceof TimeoutError));
});

test('fetchWithTimeout: clears its timer when the body settles', async () => {
  const real = globalThis.clearTimeout;
  let cleared = 0;
  (globalThis as any).clearTimeout = (...args: any[]) => { cleared++; return (real as any)(...args); };
  try {
    const res = await fetchWithTimeout('https://x', {}, 1000, resolves(0));
    await res.json();
    assert.ok(cleared >= 1, 'the timeout timer was cleared');
  } finally {
    globalThis.clearTimeout = real;
  }
});

test('fetchWithTimeout: clears its timer when the body times out', async () => {
  const real = globalThis.clearTimeout;
  let cleared = 0;
  (globalThis as any).clearTimeout = (...args: any[]) => { cleared++; return (real as any)(...args); };
  try {
    const res = await fetchWithTimeout('https://x', {}, 15, headersOnly());
    await assert.rejects(res.json(), (e: any) => e instanceof TimeoutError);
    assert.ok(cleared >= 1, 'the timeout timer was cleared');
  } finally {
    globalThis.clearTimeout = real;
  }
});

test('fetchWithTimeout: an unread body clears its timer at the deadline with no unhandled rejection', async () => {
  const real = globalThis.clearTimeout;
  let cleared = 0;
  let unhandled = 0;
  const onUnhandled = () => { unhandled++; };
  (globalThis as any).clearTimeout = (...args: any[]) => { cleared++; return (real as any)(...args); };
  process.on('unhandledRejection', onUnhandled);
  try {
    await fetchWithTimeout('https://x', {}, 15, resolves(0));
    await new Promise((r) => setTimeout(r, 40));
    assert.ok(cleared >= 1, 'the timer cleared itself at the deadline');
    assert.equal(unhandled, 0, 'no unhandled rejection');
  } finally {
    process.off('unhandledRejection', onUnhandled);
    globalThis.clearTimeout = real;
  }
});

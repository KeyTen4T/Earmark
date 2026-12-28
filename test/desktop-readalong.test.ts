import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createRequire } from 'node:module';

const { runJob, cleanAll, fetchEpub } = createRequire(import.meta.url)('../desktop/readalong.js');

test('closing the desktop app during a build ends the tool and leaves no key or audio behind', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'earmark-'));
  try {
    const workDir = path.join(root, 'book');
    const tool = path.join(root, 'tool');
    fs.writeFileSync(tool, '#!/bin/sh\nexec sleep 30\n', { mode: 0o755 });
    const job = runJob({ python: tool, script: 'x', workDir, torboxKey: 'made-up', hash: 'a'.repeat(40), fileIds: [1], paragraphs: [] });
    const ended = assert.rejects(job.promise, /cancelled/);
    fs.mkdirSync(path.join(workDir, 'audio'));
    assert.ok(fs.existsSync(path.join(workDir, 'config.json')));
    job.stopNow();
    assert.deepEqual(fs.readdirSync(workDir), ['paragraphs.json']);
    await ended; // the tool really stopped
    // What a crash left is removed at the next start, and the text kept.
    fs.writeFileSync(path.join(workDir, 'config.json'), '{}');
    fs.writeFileSync(path.join(workDir, 'book.epub'), 'x');
    fs.writeFileSync(path.join(workDir, 'book.epub.1.part'), 'x');
    cleanAll(root);
    assert.deepEqual(fs.readdirSync(workDir).sort(), ['book.epub', 'paragraphs.json']);
    cleanAll(path.join(root, 'missing'));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('a cancelled or superseded EPUB download never takes the place of the saved one', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'earmark-'));
  const waiting: (() => void)[] = [];
  const server = http.createServer((req, res) => {
    if (req.url === '/slow') { res.write('old '); waiting.push(() => res.end('book')); } else res.end('new book');
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const at = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const dest = path.join(root, 'book.epub');
  const asked = async (n: number) => { while (waiting.length < n) await new Promise((r) => setTimeout(r, 5)); };
  try {
    const slow = fetchEpub(`${at}/slow`, dest);
    await asked(1);
    await fetchEpub(`${at}/quick`, dest);
    waiting[0]();
    assert.equal(Buffer.from(await slow).toString(), 'old book'); // whoever asked still gets it
    assert.equal(fs.readFileSync(dest, 'utf8'), 'new book');

    const stop = new AbortController();
    const cancelled = assert.rejects(fetchEpub(`${at}/slow`, dest, stop.signal));
    await asked(2);
    stop.abort();
    await cancelled;
    assert.equal(fs.readFileSync(dest, 'utf8'), 'new book');
    assert.deepEqual(fs.readdirSync(root), ['book.epub']);
  } finally { server.closeAllConnections(); server.close(); fs.rmSync(root, { recursive: true, force: true }); }
});

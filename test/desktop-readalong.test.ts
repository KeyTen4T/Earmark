import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const { runJob, cleanAll } = createRequire(import.meta.url)('../desktop/readalong.js');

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
    cleanAll(root);
    assert.deepEqual(fs.readdirSync(workDir).sort(), ['book.epub', 'paragraphs.json']);
    cleanAll(path.join(root, 'missing'));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

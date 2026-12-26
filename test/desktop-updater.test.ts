import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { createUpdater, installKind, installProblem, isNewer, pickAsset } = createRequire(import.meta.url)('../desktop/updater.js');

const body = Buffer.from('a new Earmark, pretend');
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const asset = (name: string, over = {}) => ({ name, size: body.length, digest: `sha256:${sha(body)}`, browser_download_url: `https://github.com/KeyTen4T/Earmark/releases/download/v2.0.0/${name}`, ...over });
const release = (over = {}, a = {}) => ({ tag_name: 'v2.0.0', draft: false, prerelease: false, assets: [asset('Earmark-2.0.0.AppImage', a), asset('earmark-desktop_2.0.0_amd64.deb', a)], ...over });

function setup(kind: string, opts: { rel?: any; file?: Buffer; run?: any; hang?: boolean } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'earmark-up-'));
  const appImage = path.join(root, 'My Earmark.AppImage');
  fs.writeFileSync(appImage, 'old');
  const states: any[] = [], runs: any[] = [];
  const u = createUpdater({
    kind, version: '1.0.0', dir: path.join(root, 'updates'), appImage,
    fetch: async (url: string, init: any) => {
      if (url.includes('api.github.com')) return new Response(JSON.stringify(opts.rel ?? release()));
      if (!opts.hang) return new Response(opts.file ?? body);
      return new Response(new ReadableStream({ start(c) { c.enqueue(new Uint8Array(3)); init.signal.addEventListener('abort', () => c.error(init.signal.reason)); } }));
    },
    run: async (cmd: string, args: string[]) => { runs.push([cmd, args, fs.readFileSync(args[args.length - 1])]); return opts.run ?? { code: 0, stderr: '' }; },
    onState: (s: any) => states.push(s),
  });
  return { u, states, runs, root, appImage, last: () => states[states.length - 1], done: () => fs.rmSync(root, { recursive: true }) };
}

test('desktop updater: only an installed copy that can be replaced updates itself', () => {
  const yes = { packaged: true, execPath: '/opt/Earmark/earmark-desktop', appImage: undefined, exists: () => true, writable: () => true };
  assert.equal(installKind(yes), 'deb');
  assert.equal(installKind({ ...yes, packaged: false }), null);
  assert.equal(installKind({ ...yes, execPath: '/home/me/linux-unpacked/earmark-desktop' }), null);
  assert.equal(installKind({ ...yes, exists: () => false }), null);
  assert.equal(installKind({ ...yes, execPath: '/tmp/.mount_x/earmark-desktop', appImage: '/home/me/E.AppImage' }), 'appimage');
  assert.equal(installKind({ ...yes, appImage: '/usr/E.AppImage', writable: () => false }), null);
});

test('desktop updater: the file must be newer, ours, and have a checksum', () => {
  assert.ok(isNewer('1.3.10', '1.3.9') && !isNewer('1.3.9', '1.3.9') && !isNewer('1.2.99', '1.3.0') && !isNewer('junk', '1.0.0'));
  assert.equal(pickAsset(release(), 'deb', '1.0.0', 'x64').name, 'earmark-desktop_2.0.0_amd64.deb');
  assert.throws(() => pickAsset(release(), 'deb', '1.0.0', 'arm64'), /no file/, 'a phone never gets the computer’s package');
  assert.throws(() => pickAsset(release(), 'deb', '2.0.0'), /already the latest/);
  assert.throws(() => pickAsset(release({ prerelease: true }), 'deb', '1.0.0'), /not a usable/);
  assert.throws(() => pickAsset(release({ assets: [] }), 'deb', '1.0.0'), /no file/);
  assert.throws(() => pickAsset(release({}, { digest: null }), 'deb', '1.0.0'), /no checksum/);
  assert.throws(() => pickAsset(release({}, { browser_download_url: 'https://evil.test/x' }), 'deb', '1.0.0'), /no file/);
});

test('desktop updater: an AppImage is replaced and stays runnable', async () => {
  const s = setup('appimage');
  await s.u.start();
  assert.deepEqual(s.last(), { phase: 'ready', version: '2.0.0' });
  assert.deepEqual(fs.readFileSync(s.appImage), body);
  assert.ok(fs.statSync(s.appImage).mode & 0o100);
  assert.deepEqual(fs.readdirSync(s.root), ['My Earmark.AppImage']); // nothing left behind
  s.done();
});

test('desktop updater: a .deb goes to apt through the password prompt', async () => {
  const s = setup('deb');
  await s.u.start();
  assert.equal(s.runs.length, 1);
  const [cmd, args, file] = s.runs[0];
  assert.equal(cmd, '/usr/bin/pkexec');
  assert.deepEqual(args.slice(0, 3), ['/usr/bin/apt-get', 'install', '-y']);
  assert.deepEqual(file, body);
  assert.deepEqual(s.states.map((x) => x.phase).filter((p, i, a) => p !== a[i - 1]), ['downloading', 'verifying', 'installing', 'ready']);
  await s.u.start(); // already in: nothing more to do
  assert.equal(s.runs.length, 1);
  s.done();
  const no = setup('deb', { run: { code: 126, stderr: '' } });
  await no.u.start();
  assert.match(no.last().message, /password box was closed/);
  no.done();
  assert.match(installProblem(100, 'x\nE: Unmet dependencies.\n'), /Unmet dependencies/);
});

test('desktop updater: a file that does not match is never installed', async () => {
  const same = Buffer.from(body); same[0] ^= 1;
  for (const file of [same, body.subarray(1), Buffer.concat([body, body])]) {
    const s = setup('deb', { file });
    await s.u.start();
    assert.equal(s.last().phase, 'failed');
    assert.match(s.last().message, /Nothing was installed/);
    assert.equal(s.runs.length, 0);
    s.done();
  }
});

test('desktop updater: cancelling a download returns to idle and allows another try', async () => {
  const s = setup('appimage', { hang: true });
  const p = s.u.start();
  await new Promise((r) => setTimeout(r, 30));
  s.u.cancel();
  await p;
  assert.deepEqual(s.last(), { phase: 'idle' });
  assert.equal(fs.readFileSync(s.appImage, 'utf8'), 'old');
  s.done();
});

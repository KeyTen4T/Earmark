// Updates the desktop app in place. Everything is decided here, in the main process: the page can only
// say "start", "cancel" and "restart", never what to download. The file comes from Earmark's own GitHub
// release and is installed only when it matches the checksum GitHub lists for it.
//   .deb      installed with apt through pkexec, so the system asks for the password
//   AppImage  replaced on disk
// Deliberately free of electron imports; main.js passes in what it needs (test/desktop-updater.test.ts).
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const API = 'https://api.github.com/repos/KeyTen4T/Earmark/releases/latest';
const DOWNLOADS = 'https://github.com/KeyTen4T/Earmark/releases/download/';
const PKEXEC = '/usr/bin/pkexec';
const APT = '/usr/bin/apt-get';
const STALL_MS = 60_000;

/** How this copy can update itself, or null when it cannot (run from source, unpacked, read-only). */
function installKind({ packaged, execPath, appImage, exists, writable }) {
  if (!packaged) return null;
  if (appImage) return writable(appImage) && writable(path.dirname(appImage)) ? 'appimage' : null;
  return execPath.startsWith('/opt/Earmark/') && exists(PKEXEC) && exists(APT) ? 'deb' : null;
}

const parts = (v) => { const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(v ?? '').trim()); return m && m.slice(1).map(Number); };
function isNewer(a, b) {
  const x = parts(a), y = parts(b);
  if (!x || !y) return false;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}

/** The file to install from a GitHub release. Throws with a message for the user. */
function pickAsset(release, kind, current, arch = process.arch) {
  if (!release || release.draft || release.prerelease || !parts(release.tag_name)) throw new Error('The latest GitHub release is not a usable version.');
  const version = parts(release.tag_name).join('.');
  if (!isNewer(version, current)) throw new Error(`Earmark ${current} is already the latest version.`);
  const name = kind === 'deb' ? `earmark-desktop_${version}_${arch === 'arm64' ? 'arm64' : 'amd64'}.deb` : `Earmark-${version}${arch === 'arm64' ? '-arm64' : ''}.AppImage`;
  const a = (Array.isArray(release.assets) ? release.assets : []).find((x) => x?.name === name);
  if (!a || typeof a.browser_download_url !== 'string' || !a.browser_download_url.startsWith(DOWNLOADS)) throw new Error(`Release ${version} has no file for this computer.`);
  const sha = /^sha256:([0-9a-f]{64})$/.exec(a.digest ?? '');
  if (!sha || !(a.size > 0)) throw new Error('GitHub lists no checksum for this update, so it can’t be checked.');
  return { version, name, url: a.browser_download_url, size: a.size, sha256: sha[1] };
}

/** What pkexec's exit code means; null when the package went in. */
function installProblem(code, stderr) {
  if (code === 0) return null;
  if (code === 126) return 'The update was not installed: the password box was closed.';
  if (code === 127) return 'The update was not installed: this computer didn’t allow it, or can’t show its password box.';
  const line = String(stderr ?? '').split('\n').filter((l) => l.startsWith('E: ')).pop();
  return `The update was not installed. ${line ? line.slice(3) : 'The package installer reported a problem.'}`;
}

/**
 * `run(cmd, args)` resolves with { code, stderr }. `dir` is a private folder this owns and empties.
 */
function createUpdater({ kind, version, dir, appImage, fetch, run, onState }) {
  let state = { phase: 'idle' };
  let abort = null;
  const emit = (s) => { state = s; onState(s); };
  const clear = () => fs.rmSync(dir, { recursive: true, force: true });

  async function download(asset, file, ctl) {
    let stall;
    const alive = () => { clearTimeout(stall); stall = setTimeout(() => ctl.abort(new Error('The update download stopped. Check your connection and try again.')), STALL_MS); };
    const hash = crypto.createHash('sha256');
    const out = fs.openSync(file, 'wx', 0o600);
    let received = 0, told = 0;
    try {
      alive();
      const res = await fetch(asset.url, { signal: ctl.signal });
      if (!res.ok || !res.body) throw new Error(`GitHub returned ${res.status} for the update.`);
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        ctl.signal.throwIfAborted();
        if (done) break;
        alive();
        received += value.length;
        if (received > asset.size) throw new Error('The update file is larger than GitHub lists. Nothing was installed.');
        hash.update(value);
        fs.writeSync(out, value);
        if (received - told > asset.size / 200) { told = received; emit({ phase: 'downloading', received, total: asset.size }); }
      }
    } finally {
      clearTimeout(stall);
      fs.closeSync(out);
    }
    emit({ phase: 'verifying' });
    if (received !== asset.size || hash.digest('hex') !== asset.sha256) throw new Error('The update file doesn’t match its checksum. Nothing was installed.');
  }

  async function install(asset, file) {
    if (kind === 'appimage') {
      const next = `${appImage}.new`;
      try {
        fs.copyFileSync(file, next);
        fs.chmodSync(next, 0o755);
        fs.renameSync(next, appImage); // in one step: the old copy stays whole if anything fails before it
      } finally { fs.rmSync(next, { force: true }); }
      return;
    }
    const { code, stderr } = await run(PKEXEC, [APT, 'install', '-y', '-o', 'DPkg::Lock::Timeout=60', file]);
    const problem = installProblem(code, stderr);
    if (problem) throw new Error(problem);
  }

  return {
    state: () => state,
    clear,
    async start() {
      if (!kind || abort || state.phase === 'installing' || state.phase === 'ready') return;
      const ctl = abort = new AbortController();
      try {
        emit({ phase: 'downloading', received: 0, total: 0 });
        const res = await fetch(API, { headers: { Accept: 'application/vnd.github+json' }, signal: AbortSignal.any([ctl.signal, AbortSignal.timeout(15_000)]) })
          .catch(() => { ctl.signal.throwIfAborted(); throw new Error('Couldn’t reach GitHub for the update.'); });
        if (!res.ok) throw new Error(`GitHub returned ${res.status} for the update.`);
        const asset = pickAsset(await res.json(), kind, version);
        clear();
        fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
        const file = path.join(dir, asset.name);
        await download(asset, file, ctl);
        ctl.signal.throwIfAborted();
        abort = null; // past this point it cannot be cancelled
        emit({ phase: 'installing' });
        await install(asset, file);
        emit({ phase: 'ready', version: asset.version });
      } catch (e) {
        if (ctl.signal.aborted && ctl.signal.reason === CANCELLED) emit({ phase: 'idle' });
        else emit({ phase: 'failed', message: (ctl.signal.aborted && ctl.signal.reason?.message) || e?.message || 'The update failed.' });
      } finally {
        abort = null;
        try { clear(); } catch { /* emptied again at the next start */ }
      }
    },
    cancel() { abort?.abort(CANCELLED); },
  };
}
const CANCELLED = new Error('cancelled');

module.exports = { createUpdater, installKind, installProblem, isNewer, pickAsset };

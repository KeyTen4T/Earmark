// Desktop shell for Earmark: shows the app's web build. Wide windows get the sidebar layout,
// narrow ones the phone layout.
// The web build is copied into ./web by `npm run desktop:build` in the project root.
const { app, BrowserWindow, screen, protocol, net, shell, ipcMain, safeStorage, session, dialog } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const { spawn } = require('node:child_process');
const readalong = require('./readalong');
const { redirectGuard } = require('./home-network');
const { createUpdater, installKind } = require('./updater');
const { createSecrets } = require('./secrets');
const { createLocalFiles } = require('./local-files');

// In a Flatpak the launcher has another name, and the window needs it to get its icon.
if (process.env.FLATPAK_ID) app.setDesktopName?.(`${process.env.FLATPAK_ID}.desktop`);

const WEB_ROOT = path.join(__dirname, 'web');
const ORIGIN = 'app://earmark';

// A fixed origin (rather than a local port that changes) so saved progress and settings persist.
protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

// ---- API keys: encrypted with the system keyring where there is one ----
const secrets = createSecrets({ file: () => path.join(app.getPath('userData'), 'secrets.json'), safeStorage });
ipcMain.handle('secret:get', (_e, key) => secrets.get(key));
ipcMain.handle('secret:set', (_e, key, value) => secrets.set(key, value));
ipcMain.handle('secret:delete', (_e, key) => secrets.delete(key));

// ---- Read-along: drive tools/readalong/readalong.py to build time -> paragraph anchors ----
// The renderer never sees the TorBox key: the runner gets it from the secrets store above.
const READALONG_PYTHON = () =>
  path.join(app.getPath('home'), '.local', 'share', 'earmark-readalong', 'venv', 'bin', 'python');
const READALONG_SCRIPT = () => (app.isPackaged
  ? path.join(process.resourcesPath, 'readalong', 'readalong.py')
  : path.join(__dirname, '..', 'tools', 'readalong', 'readalong.py'));
const HASH_RE = /^[0-9a-f]{40}$/i;
const readalongWorkDir = (hash) => path.join(app.getPath('userData'), 'readalong', hash);

function assertHash(hash) {
  if (typeof hash !== 'string' || !HASH_RE.test(hash.trim())) throw new Error('readalong: invalid audio hash');
  return hash.trim().toLowerCase();
}
function assertFileIds(fileIds) {
  if (!Array.isArray(fileIds)) throw new Error('readalong: fileIds must be an array');
  return fileIds.map((id) => {
    if (!Number.isInteger(id)) throw new Error('readalong: fileIds must be integers');
    return id;
  });
}
function assertStart(start) {
  if (start == null) return undefined;
  if (typeof start !== 'object'
      || !Number.isInteger(start.fileId)
      || typeof start.seconds !== 'number'
      || !Number.isFinite(start.seconds)
      || start.seconds < 0) {
    throw new Error('readalong: invalid start');
  }
  return { fileId: start.fileId, seconds: start.seconds };
}

let activeRun = null;
const epubFetches = new Set(); // a build starts with its EPUB, so cancelling has to stop that too

const createBackups = require('./backups');
const backups = createBackups(() => path.join(createBackups.documentsFolder({
  documents: app.getPath('documents'), home: app.getPath('home'), flatpak: !!process.env.FLATPAK_ID, exists: fs.existsSync,
}), 'Earmark backups'));
ipcMain.handle('backup:save', (_e, day, text) => backups.save(day, text));
ipcMain.handle('backup:remove', (_e, day) => backups.remove(day));
// ---- Audiobooks on this computer: see local-files.js ----
const localFiles = createLocalFiles({
  origin: ORIGIN,
  store: () => path.join(app.getPath('userData'), 'local-books.json'),
  choose: async (kind) => (await dialog.showOpenDialog(BrowserWindow.getAllWindows()[0], kind === 'files'
    ? { title: 'Add audiobooks', properties: ['openFile', 'multiSelections'], filters: [{ name: 'Audio', extensions: ['mp3', 'm4a', 'm4b', 'aac', 'ogg', 'oga', 'opus', 'flac', 'wav', 'wma'] }] }
    : { title: 'Add a folder of audiobooks', properties: ['openDirectory'] })).filePaths,
});
ipcMain.handle('local:pick', (_e, kind) => localFiles.pick(kind));
ipcMain.handle('local:scan', (_e, root) => localFiles.scan(root));
ipcMain.handle('window:capture', async (event, rect) => (await event.sender.capturePage(rect)).toPNG());
ipcMain.handle('readalong:status', () =>
  readalong.status({ python: READALONG_PYTHON(), script: READALONG_SCRIPT() }));

ipcMain.handle('readalong:fetchEpub', async (_e, url, audioHash) => {
  const hash = assertHash(audioHash);
  if (typeof url !== 'string' || !/^https?:\/\//i.test(url.trim())) throw new Error('readalong: invalid EPUB url');
  const stop = new AbortController();
  epubFetches.add(stop);
  try { return await readalong.fetchEpub(url.trim(), path.join(readalongWorkDir(hash), 'book.epub'), stop.signal); }
  finally { epubFetches.delete(stop); }
});

// The bytes of the EPUB saved for this hash, or null when it was never downloaded (or has gone).
ipcMain.handle('readalong:readEpub', async (_e, audioHash) => {
  const hash = assertHash(audioHash);
  return readalong.readEpub(path.join(readalongWorkDir(hash), 'book.epub'));
});

ipcMain.handle('readalong:run', async (event, opts = {}) => {
  const hash = assertHash(opts.hash);
  const fileIds = assertFileIds(opts.fileIds);
  const torboxKey = secrets.get('torbox_api_key');
  if (!torboxKey) throw new Error('readalong: TorBox API key is not set');
  // Another service's key is stored with its name in front (src/debrid/service.ts); it must not be sent to TorBox.
  if (torboxKey.includes(':')) throw new Error('readalong: building read-alongs works with TorBox only');
  const sender = event.sender;
  const job = readalong.runJob({
    python: READALONG_PYTHON(),
    script: READALONG_SCRIPT(),
    workDir: readalongWorkDir(hash),
    torboxKey,
    hash,
    fileIds,
    title: typeof opts.title === 'string' ? opts.title : '',
    paragraphs: Array.isArray(opts.paragraphs) ? opts.paragraphs.map(String) : [],
    start: assertStart(opts.start),
    onEvent: (ev) => { if (!sender.isDestroyed()) sender.send('readalong:event', ev); },
  });
  activeRun = job;
  try {
    return await job.promise;
  } finally {
    if (activeRun === job) activeRun = null;
  }
});

ipcMain.handle('readalong:cancel', () => {
  if (activeRun) activeRun.cancel();
  for (const stop of epubFetches) stop.abort();
  return true;
});

// ---- Updates: see updater.js ----
// Taken now, because once the package is replaced Linux reports the running file as deleted.
const RUNNING = process.env.APPIMAGE || process.execPath;
const can = (file, mode) => { try { fs.accessSync(file, mode); return true; } catch { return false; } };
const updateKind = installKind({
  packaged: app.isPackaged, execPath: process.execPath, appImage: process.env.APPIMAGE,
  exists: (f) => can(f, fs.constants.X_OK), writable: (f) => can(f, fs.constants.W_OK),
});
const updater = createUpdater({
  kind: updateKind,
  version: app.getVersion(),
  dir: path.join(app.getPath('userData'), 'updates'),
  appImage: process.env.APPIMAGE,
  fetch: (url, init) => net.fetch(url, init),
  run: (cmd, args) => new Promise((done) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (d) => { stderr = (stderr + d).slice(-4000); });
    child.on('error', () => done({ code: 127, stderr }));
    child.on('close', (code) => done({ code: code ?? 1, stderr }));
  }),
  onState: (s) => { for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send('update:state', s); },
});
ipcMain.handle('update:kind', () => updateKind);
ipcMain.handle('update:start', () => { void updater.start(); });
ipcMain.handle('update:cancel', () => updater.cancel());
ipcMain.handle('update:restart', () => {
  if (updater.state().phase !== 'ready') return;
  // Not app.relaunch: its helper lives inside the AppImage, which is unmounted as this process ends.
  // The new copy waits for this one to be gone, so the two never have the saved data open together.
  app.once('quit', () => {
    const { APPIMAGE, APPDIR, ARGV0, OWD, ...env } = process.env;
    spawn('/bin/sh', ['-c', 'pid=$1; shift; i=0; while kill -0 "$pid" 2>/dev/null && [ $i -lt 100 ]; do sleep 0.1; i=$((i+1)); done; exec "$@"',
      'earmark-restart', String(process.pid), RUNNING, ...process.argv.slice(1)], { detached: true, stdio: 'ignore', cwd: app.getPath('home'), env }).unref();
  });
  app.quit();
});

function createWindow() {
  // No bigger than the screen, and able to get as narrow as one: Linux phones run this too.
  const room = screen.getPrimaryDisplay().workAreaSize;
  const win = new BrowserWindow({
    width: Math.min(1280, room.width), height: Math.min(860, room.height), minWidth: 320, minHeight: 320,
    backgroundColor: '#12100D', title: 'Earmark', autoHideMenuBar: true,
    icon: path.join(__dirname, 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      // The app talks to TorBox, the book catalogue and the user's scraper sources directly, as it
      // does on the phone. A browser would block those cross-site requests; this window only ever
      // loads the bundled app, so the block is lifted here.
      webSecurity: false,
    },
  });
  // Links (Apple Books, key pages…) open in the real browser, not in another app window.
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/i.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith(ORIGIN)) { e.preventDefault(); if (/^https?:/i.test(url)) shell.openExternal(url); } });
  win.loadURL(`${ORIGIN}/index.html`);

  // For checking a build from the command line: EARMARK_SHOT=/path/to.png saves a picture of the
  // window a few seconds after it loads, prints what the app logged, and quits.
  if (process.env.EARMARK_SHOT) {
    win.webContents.on('console-message', (_e, level, message) => console.log(`[app:${level}] ${message}`));
    win.webContents.on('did-fail-load', (_e, code, desc, url) => console.log(`[load failed] ${code} ${desc} ${url}`));
    win.webContents.once('did-finish-load', () => setTimeout(async () => {
      // EARMARK_CLICKS="x,y;x,y" clicks those points first, a couple of seconds apart.
      for (const [x, y] of (process.env.EARMARK_CLICKS ?? '').split(';').filter(Boolean).map((p) => p.split(',').map(Number))) {
        win.webContents.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
        win.webContents.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });
        await new Promise((r) => setTimeout(r, 2500));
      }
      if (process.env.EARMARK_TYPE) { // types into whatever the clicks focused, presses Enter, and waits for results
        await win.webContents.insertText(process.env.EARMARK_TYPE);
        win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' });
        win.webContents.sendInputEvent({ type: 'char', keyCode: 'Enter' });
        win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' });
        await new Promise((r) => setTimeout(r, 12000));
      }
      if (process.env.EARMARK_EVAL) console.log('[eval]', await win.webContents.executeJavaScript(process.env.EARMARK_EVAL).catch((e) => `threw ${e}`));
      fs.writeFileSync(process.env.EARMARK_SHOT, (await win.webContents.capturePage()).toPNG());
      app.quit();
    }, Number(process.env.EARMARK_SHOT_DELAY ?? 7000)));
  }
}

// One copy at a time: a second could not open the saved data, and would look like a new installation.
if (!app.requestSingleInstanceLock()) app.exit(0);
app.on('second-instance', () => {
  const [win] = BrowserWindow.getAllWindows();
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.focus();
});

app.whenReady().then(() => {
  readalong.cleanAll(path.join(app.getPath('userData'), 'readalong'));
  try { updater.clear(); } catch { /* a leftover download is only wasted space */ }
  // Some sources turn away anything that doesn't look like an ordinary browser.
  session.defaultSession.setUserAgent(session.defaultSession.getUserAgent().replace(/\s(Electron|Earmark|earmark-desktop)\/\S+/gi, ''));

  protocol.handle('app', (request) => {
    const local = localFiles.serve(request);
    if (local) return local;
    const { pathname } = new URL(request.url);
    const wanted = path.normalize(path.join(WEB_ROOT, decodeURIComponent(pathname)));
    // Stay inside the bundle, and fall back to the app page for anything that isn't a file.
    const inside = wanted.startsWith(WEB_ROOT + path.sep) && fs.existsSync(wanted) && fs.statSync(wanted).isFile();
    return net.fetch(pathToFileURL(inside ? wanted : path.join(WEB_ROOT, 'index.html')).toString());
  });

  // `webSecurity: false` also lets the page read any file on this computer. The app never needs that (its own files
  // come through app://, above), and what an imported source asks for must not get that far.
  // Nor may a site a source asks send the app on to the home network.
  const guard = redirectGuard();
  const { webRequest } = session.defaultSession;
  const web = { urls: ['http://*/*', 'https://*/*'] };
  webRequest.onBeforeRequest({ urls: ['file://*/*', ...web.urls] }, (d, done) =>
    done({ cancel: d.url.startsWith('file:') ? d.webContentsId !== undefined : guard.before(d) }));
  webRequest.onCompleted(web, guard.after);
  webRequest.onErrorOccurred(web, guard.after);

  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on('window-all-closed', () => app.quit());
app.on('will-quit', () => { if (activeRun) activeRun.stopNow(); });

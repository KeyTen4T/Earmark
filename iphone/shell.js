// What a browser on an iPhone needs around the app's web build. It is to Safari what desktop/preload.js and main.js are
// to Electron: it offers the same `earmarkDesktop.local` bridge, and leaves the app itself as it is. Loaded before the
// app's own script, which it starts once the stored audio files are known.
(() => {
  'use strict';
  const APP = document.currentScript.dataset.app;
  const now = () => Date.now();
  const isIPhone = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const installed = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;

  // ---- The launch page (build.mjs), long enough to be read, and until the app is there behind it. A tap is enough too. ----
  const launch = document.getElementById('launch');
  let seen = () => {}; // something else than the app is there to be seen
  if (launch) {
    // The app matches it until another theme is chosen.
    try { if (localStorage.getItem('theme') === null) localStorage.setItem('theme', '"paper"'); } catch { /* the app has its own then */ }
    const root = document.getElementById('root');
    const drawn = new Promise((ok) => {
      seen = ok;
      if (root.childElementCount) return ok();
      new MutationObserver((_m, o) => { if (root.childElementCount) { o.disconnect(); ok(); } }).observe(root, { childList: true });
      setTimeout(ok, 15_000); // whatever went wrong must be seen
    });
    const read = new Promise((ok) => { setTimeout(ok, 2400); launch.addEventListener('click', ok, { once: true }); });
    Promise.all([read, drawn]).then(() => { launch.classList.add('gone'); setTimeout(() => launch.remove(), 400); });
  }

  // ---- Requests. Services that turn browsers away go through this site's own server (server.mjs). ----
  const RELAYED = { 'https://api.torbox.app/': '/relay/torbox/', 'https://api.audible.com/': '/relay/audible/' };
  const realFetch = window.fetch.bind(window);
  window.fetch = async (input, init = {}) => {
    let url = String(input?.url ?? input);
    const local = localFile(url);
    if (local) return answerLocal(local, new Headers(init.headers).get('range'));
    const headers = new Headers(init.headers ?? input?.headers);
    // Naming the app makes a browser ask permission first, which most catalogues refuse.
    headers.delete('user-agent');
    for (const [far, near] of Object.entries(RELAYED)) {
      if (!url.startsWith(far)) continue;
      const u = new URL(near + url.slice(far.length), location.origin);
      // A key in an address ends up in server logs, so it travels as a header instead.
      const token = u.searchParams.get('token');
      if (token) { u.searchParams.delete('token'); headers.set('x-relay-token', token); }
      url = u.href;
    }
    // The sites of the sources that came with the code: asked by the server, which knows the code.
    const far = /^https?:/i.test(url) && new URL(url);
    if (far && far.origin !== location.origin && sourceHosts.has(far.host) && codeHere()) {
      headers.set('x-relay-token', codeHere());
      headers.set('x-far-address', far.href);
      const res = await realFetch('/relay/source', { method: init.method, body: init.body, signal: init.signal, headers });
      // The app looks at where an answer came from.
      Object.defineProperty(res, 'url', { value: res.headers.get('x-far-address') ?? far.href });
      return res;
    }
    return realFetch(typeof input === 'object' && input?.url && url === input.url ? input : url, { ...init, headers });
  };

  // ---- The code. Entered once, it connects TorBox and brings what the owner set up (setup.mjs). Asked for before the app
  // starts, and only by a server that has one. ----
  const CODE = 'secret:torbox_api_key'; // where the app keeps it (src/secure.ts)
  const kept = (key, none) => { try { return JSON.parse(localStorage.getItem(key)) ?? none; } catch { return none; } };
  const keep = (key, value) => localStorage.setItem(key, JSON.stringify(value));
  const codeHere = () => localStorage.getItem(CODE);
  const sourceHosts = new Set(kept('shell_hosts', []));
  /** The setup, or why there is none: 'wrong' code, 'none' here, or 'away'. */
  async function askSetup(code, ms) {
    try {
      const res = await realFetch('/relay/setup', { headers: code ? { 'x-relay-token': code } : {}, signal: AbortSignal.timeout(ms) });
      return res.ok ? await res.json() : res.status === 401 ? 'wrong' : res.status === 404 ? 'none' : 'away';
    } catch { return 'away'; }
  }
  /** Each source is handed over once: what is switched off or removed here later stays so. */
  function take(setup) {
    const given = kept('shell_given', []), fresh = setup.sources.filter((s) => !given.includes(s.id));
    if (fresh.length) keep('scrapers', [...kept('scrapers', []).filter((s) => !fresh.some((f) => f.id === s.id)), ...fresh]);
    const servers = [...(setup.ebookSearchUrl ? [{ url: setup.ebookSearchUrl, name: '' }] : []), ...setup.ebookServers];
    const all = kept('ebook_servers', {}), added = servers.filter((s) => !given.includes(s.url));
    for (const s of added) if (!all[s.url] || s.name) all[s.url] = { value: { name: s.name ?? '', ...(s.source ? { source: s.source } : {}) }, updated: now() };
    if (added.length) keep('ebook_servers', all);
    if (setup.ebookSearchUrl && added.some((s) => s.url === setup.ebookSearchUrl) && !kept('ebook_search_url', '')) keep('ebook_search_url', setup.ebookSearchUrl);
    const off = setup.disabled.filter((id) => !given.includes(id) && !given.includes(`off:${id}`));
    if (off.length) keep('scrapers_disabled', [...new Set([...kept('scrapers_disabled', []), ...off])]);
    keep('shell_given', [...new Set([...given, ...setup.sources.map((s) => s.id), ...servers.map((s) => s.url), ...setup.disabled.map((id) => `off:${id}`)])]);
    // Only for asking: the server has its own list, and that one decides.
    const hosts = new Set();
    for (const text of [...setup.sources, ...setup.ebookServers].flatMap((s) => [s.url, s.baseUrl, s.search?.url, s.detail?.url, s.source?.baseUrl, s.source?.search?.url, s.source?.detail?.url]).concat(setup.ebookSearchUrl)) {
      const m = /^https?:\/\/([a-z0-9.-]+(?::\d+)?)(?=[/?#]|$)/i.exec(text ?? '');
      if (m) { const h = new URL(`http://${m[1]}`).host.replace(/^www\./, ''); hosts.add(h).add(`www.${h}`); }
    }
    keep('shell_hosts', [...hosts]);
    sourceHosts.clear();
    hosts.forEach((h) => sourceHosts.add(h));
  }
  function enterCode() {
    return new Promise((ok) => {
      const form = document.createElement('form');
      form.id = 'enter';
      const add = (tag, props) => { const el = Object.assign(document.createElement(tag), props); form.append(el); return el; };
      add('h1', { textContent: 'Enter your code' });
      const inSafari = isIPhone && !installed;
      add('p', { textContent: inSafari ? 'First tap Share, then “Add to Home Screen”. Open Earmark from there and enter your code in it, not here.' : 'It sets everything up. You only do this once.' });
      const input = add('input', { type: 'text', autocomplete: 'off', autocapitalize: 'none', spellcheck: false, placeholder: 'earmark-…' });
      input.setAttribute('autocorrect', 'off');
      input.setAttribute('aria-label', 'Your code');
      const button = add('button', { type: 'submit', textContent: 'Open my library' });
      const says = add('p', { className: 'enter-says' });
      says.setAttribute('role', 'status');
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const code = input.value.replace(/\s+/g, '');
        if (!code || button.disabled) return;
        button.disabled = true;
        says.textContent = 'One moment…';
        const setup = await askSetup(code, 20_000);
        button.disabled = false;
        if (typeof setup !== 'object') { says.textContent = setup === 'wrong' ? 'That is not the right code. Copy the whole code and paste it here.' : 'Couldn’t check the code. Look at your connection and try again.'; return; }
        try { localStorage.setItem(CODE, code); take(setup); } catch { says.textContent = 'This browser would not keep the code. That is not possible in a private tab.'; return; }
        input.blur();
        form.remove();
        ok();
      });
      document.body.append(form);
      seen();
    });
  }
  async function getReady() {
    const code = codeHere();
    const setup = await askSetup(code, code ? 5000 : 15_000);
    // With a code here already, a server that can't be reached must not keep anyone from the books on the phone.
    if (typeof setup === 'object') take(setup);
    else if (setup === 'wrong' || (setup === 'away' && !code)) await enterCode();
  }

  // ---- Audio files kept on this phone. Safari can't reopen a file the user picked, so each is copied in. ----
  const PREFIX = `${location.origin}/local-file/`;
  const AUDIO = /\.(mp3|m4a|m4b|aac|ogg|oga|opus|flac|wav)$/i;
  const files = new Map(); // address -> { blob, url }
  function localFile(url) { return url.startsWith(PREFIX) ? files.get(url) ?? { blob: null } : null; }
  function answerLocal({ blob }, range) {
    if (!blob) return new Response('Not found', { status: 404 });
    const m = /^bytes=(\d*)-(\d*)$/.exec(range ?? '');
    if (!m || !(m[1] || m[2])) return new Response(blob, { status: 200 });
    const from = m[1] ? +m[1] : Math.max(0, blob.size - +m[2]);
    const to = m[1] && m[2] ? Math.min(blob.size - 1, +m[2]) : blob.size - 1;
    if (from > to) return new Response(null, { status: 416 });
    return new Response(blob.slice(from, to + 1), { status: 206, headers: { 'content-range': `bytes ${from}-${to}/${blob.size}` } });
  }
  const done = (req) => new Promise((ok, no) => { req.onsuccess = () => ok(req.result); req.onerror = () => no(req.error); });
  let opened = null;
  const db = () => (opened ??= new Promise((ok, no) => {
    const req = indexedDB.open('earmark-files', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('files');
    req.onsuccess = () => ok(req.result);
    req.onerror = () => no(req.error);
  }).catch((e) => { opened = null; throw e; }));
  const table = async (mode) => (await db()).transaction('files', mode).objectStore('files');
  /** Resolves only once it is really written: a full phone fails the transaction, not the request. */
  const write = async (change) => {
    const store = await table('readwrite');
    await new Promise((ok, no) => {
      store.transaction.oncomplete = ok;
      store.transaction.onabort = store.transaction.onerror = () => no(store.transaction.error ?? new Error('Safari would not keep the files. That is not possible in a private tab.'));
      change(store);
    });
  };
  const remember = (uri, blob) => { if (!files.has(uri)) files.set(uri, { blob, url: URL.createObjectURL(blob) }); };
  async function loadFiles() {
    const store = await table('readonly');
    const [keys, records] = await Promise.all([done(store.getAllKeys()), done(store.getAll())]);
    keys.forEach((k, i) => remember(k, records[i].blob));
  }

  const choose = (folder) => new Promise((ok) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    if (folder && 'webkitdirectory' in input) input.webkitdirectory = true;
    else input.accept = 'audio/*,.mp3,.m4a,.m4b,.aac,.ogg,.oga,.opus,.flac,.wav';
    input.style.display = 'none';
    input.onchange = () => { ok([...input.files]); input.remove(); };
    input.oncancel = () => { ok([]); input.remove(); };
    document.body.append(input);
    input.click();
  });

  async function pick(kind) {
    const picked = await choose(kind === 'folder');
    if (!picked.length) return null;
    const audio = picked.filter((f) => AUDIO.test(f.name));
    navigator.storage?.persist?.().catch(() => {});
    const note = notice('');
    let root = '';
    const out = [];
    try {
      for (const [i, f] of audio.entries()) {
        note.say(`Copying ${i + 1} of ${audio.length} into Earmark…`);
        const rel = f.webkitRelativePath || f.name;
        const cut = f.webkitRelativePath ? rel.indexOf('/') + 1 : 0;
        if (cut) root = rel.slice(0, cut - 1);
        const path = rel.slice(cut);
        const uri = PREFIX + encodeURIComponent(`${rel}|${f.size}`);
        if (!files.has(uri)) {
          try { await write((s) => s.put({ blob: f, added: now(), hash: '' }, uri)); }
          catch (e) { throw e?.name === 'QuotaExceededError' ? new Error('There is not enough free space on this phone for these files.') : e; }
          // Read back, so what plays is the stored copy and not the file as it was picked.
          remember(uri, (await done((await table('readonly')).get(uri))).blob);
        }
        out.push({ path, size: f.size, uri });
      }
    } finally { note.close(); }
    // No `root`: Safari gives no lasting access to a folder, so there is nothing to look through again later.
    return { root: '', name: root, files: out };
  }

  /**
   * Removes the copies of books that were removed from the library. Only a file once seen in a book, whose book is on the
   * app's own list of removed ones and which no other book uses: anything that can't be read leaves everything in place.
   */
  async function tidy() {
    const owner = new Map();
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key.startsWith('local_book:')) continue;
      const book = JSON.parse(localStorage.getItem(key)); // unreadable: throws, and nothing is removed
      for (const f of book.files) owner.set(f.uri, book.hash);
    }
    const removed = new Set(JSON.parse(localStorage.getItem('local_removed') ?? '[]'));
    const store = await table('readonly');
    const [keys, records] = await Promise.all([done(store.getAllKeys()), done(store.getAll())]);
    for (const [i, key] of keys.entries()) {
      const rec = records[i], hash = owner.get(key);
      if (hash && rec.hash !== hash) await write((s) => s.put({ ...rec, hash }, key));
      else if (!hash && rec.hash && removed.has(rec.hash)) {
        await write((s) => s.delete(key));
        files.delete(key); // its object URL stays: the book may still be playing
      }
    }
  }
  const tidyUp = () => void tidy().catch((e) => console.warn('Could not tidy up:', e));
  document.addEventListener('visibilitychange', () => { if (document.hidden) tidyUp(); });

  window.earmarkDesktop = { ...window.earmarkDesktop, local: { pick, scan: async () => { throw new Error('A folder can’t be looked through again here'); } } };

  // ---- Playing. iOS only lets an element play that was started by a tap, and ends the app's sound when one reaches its
  // end with the phone locked. expo-audio makes a new element for every file, so here the same one is handed out again. ----
  const RealAudio = window.Audio;
  const SILENCE = (() => {
    const n = 800, b = new Uint8Array(44 + n).fill(128), v = new DataView(b.buffer);
    [[0, 'RIFF'], [8, 'WAVEfmt '], [36, 'data']].forEach(([at, s]) => [...s].forEach((c, i) => { b[at + i] = c.charCodeAt(0); }));
    v.setUint32(4, 36 + n, true); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, 8000, true); v.setUint32(28, 8000, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true); v.setUint32(40, n, true);
    return URL.createObjectURL(new Blob([b], { type: 'audio/wav' }));
  })();
  const media = HTMLMediaElement.prototype;
  const prop = (name) => Object.getOwnPropertyDescriptor(media, name);
  const time = prop('currentTime'), paused = prop('paused'), length = prop('duration'), src = prop('src');
  const LISTENED = ['play', 'pause', 'timeupdate', 'seeked', 'ended', 'loadeddata', 'error'];
  const pool = [];

  function make() {
    const el = new RealAudio();
    const s = { el, free: true, unlocked: false, stale: false, finished: false, last: 0, chosen: false };
    // First in line: what is still reported about the file before must not reach the player as news about this one.
    for (const type of LISTENED) el.addEventListener(type, (e) => { if (s.stale || s.finished || s.free) e.stopImmediatePropagation(); });
    el.addEventListener('loadstart', () => { s.stale = false; });
    el.addEventListener('playing', () => { if (!s.free) media_.renew(); });
    el.addEventListener('timeupdate', () => { if (!s.finished) s.last = time.get.call(el); });
    // It loops, so it never "ends". Back at the start without anyone having asked: that was the end.
    el.addEventListener('seeking', () => {
      if (s.free || s.stale || s.finished) return;
      if (s.chosen) { s.chosen = false; s.last = time.get.call(el); return; }
      const at = time.get.call(el), total = length.get.call(el);
      if (!(at < 1.5 && s.last - at > 2 && s.last > total - 30)) return;
      s.finished = true;
      media.pause.call(el);
      el.onpause?.(new Event('pause')); // at once: the next file has to start before iOS puts the app to sleep
    });
    const over = (fn) => { if (s.finished) { s.finished = false; s.last = 0; } return fn; };
    Object.defineProperties(el, {
      ended: { get: () => s.finished, configurable: true },
      paused: { get: () => s.finished || paused.get.call(el), configurable: true },
      currentTime: {
        get: () => (s.finished ? length.get.call(el) : time.get.call(el)),
        set: (t) => { over(); if (el.readyState > 0) s.chosen = true; s.last = t; time.set.call(el, t); },
        configurable: true,
      },
      src: { get: () => src.get.call(el), set: (v) => { s.stale = true; over(); s.chosen = false; s.last = 0; src.set.call(el, localFile(v)?.url ?? v); }, configurable: true },
    });
    el.play = () => { over(); return media.play.call(el); };
    el.removeAttribute = (name) => {
      if (name === 'src') { s.stale = true; over(); s.free = true; }
      Element.prototype.removeAttribute.call(el, name);
    };
    pool.push(s);
    return s;
  }
  window.Audio = function Audio(address) {
    // One a tap has already started comes first.
    const s = pool.find((x) => x.free && x.unlocked) ?? pool.find((x) => x.free) ?? make();
    s.free = false;
    s.el.loop = true;
    s.el.preload = 'auto';
    if (address) s.el.src = address;
    return s.el;
  };
  window.Audio.prototype = RealAudio.prototype;

  const unlock = () => {
    if (pool.some((s) => !s.free && !paused.get.call(s.el))) return; // it would stop the book
    for (const s of pool) {
      if (s.unlocked || src.get.call(s.el)) continue;
      const waiting = !s.free;
      s.stale = true; // nobody hears about this one
      src.set.call(s.el, SILENCE);
      s.el.loop = false;
      const still = () => src.get.call(s.el) === SILENCE;
      const clear = () => { if (!still()) return; s.stale = true; Element.prototype.removeAttribute.call(s.el, 'src'); s.el.loop = waiting; };
      media.play.call(s.el).then(() => { s.unlocked = true; if (still()) media.pause.call(s.el); clear(); }, clear);
    }
  };
  for (const type of ['touchend', 'click']) document.addEventListener(type, unlock, { capture: true, passive: true });
  make();

  // ---- The lock screen. iOS forgets buttons that were set before the sound started, so they are set again each time. ----
  const media_ = (() => {
    const session = navigator.mediaSession;
    if (!session) return { renew() {} };
    const set = session.setActionHandler.bind(session);
    const wanted = new Map();
    const skip = (dir) => (d) => {
      const s = pool.find((x) => !x.free && x.el.src);
      if (s) s.el.currentTime = Math.max(0, Math.min(s.el.duration || 0, s.el.currentTime + dir * (d?.seekOffset ?? 10)));
    };
    const own = { seekbackward: skip(-1), seekforward: skip(1) };
    const apply = (action) => { try { set(action, wanted.get(action) ?? (wanted.get('play') ? own[action] : null) ?? null); } catch { /* not known here */ } };
    session.setActionHandler = (action, fn) => { wanted.set(action, fn); apply(action); };
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch { /* older iOS */ }
    return { renew: () => ['play', 'pause', 'seekto', 'seekbackward', 'seekforward'].forEach(apply) };
  })();

  // ---- Holding a book opens its menu. The app listens for a right click, which an iPhone never sends. ----
  if (isIPhone) {
    let hold = 0, from = null, held = false;
    const stop = () => { clearTimeout(hold); hold = 0; };
    document.addEventListener('touchstart', (e) => {
      stop(); held = false;
      if (e.touches.length !== 1) return;
      const t = e.touches[0];
      from = { x: t.clientX, y: t.clientY };
      hold = setTimeout(() => {
        const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: from.x, clientY: from.y });
        held = !t.target.dispatchEvent(ev); // only where the app has a menu
      }, 500);
    }, { capture: true, passive: true });
    document.addEventListener('touchmove', (e) => { const t = e.touches[0]; if (from && Math.hypot(t.clientX - from.x, t.clientY - from.y) > 10) stop(); }, { capture: true, passive: true });
    document.addEventListener('touchcancel', stop, { capture: true, passive: true });
    document.addEventListener('touchend', stop, { capture: true, passive: true });
    // The finger coming up must not also open the book.
    document.addEventListener('click', (e) => { if (held) { held = false; e.preventDefault(); e.stopImmediatePropagation(); } }, { capture: true });
  }

  // ---- Small messages of the shell's own ----
  function notice(text, onClose) {
    const box = document.createElement('div');
    box.setAttribute('role', 'status');
    box.className = 'shell-notice';
    const label = document.createElement('span');
    box.append(label);
    const close = () => box.remove();
    if (onClose) {
      const b = document.createElement('button');
      b.textContent = 'Not now';
      b.onclick = () => { close(); onClose(); };
      box.append(b);
    }
    const say = (t) => { label.textContent = t; if (t && !box.isConnected) document.body.append(box); };
    say(text);
    return { say, close };
  }
  // Safari and the installed app don't share what they store, so it is worth saying before any book is added.
  const hint = () => {
    if (!isIPhone || installed || localStorage.getItem('shell_hint')) return;
    notice('To use Earmark like an app, tap Share, then “Add to Home Screen”, and open it from there. Do this before adding books: they are kept separately.',
      () => localStorage.setItem('shell_hint', '1'));
  };

  navigator.serviceWorker?.register('/sw.js').catch((e) => console.warn('No offline copy:', e));
  Promise.all([
    getReady().catch((e) => console.warn('Could not take over the setup:', e)),
    loadFiles().catch((e) => console.warn('Could not read the stored audio files:', e)),
  ]).then(() => {
    const start = document.createElement('script');
    start.src = APP;
    document.body.append(start);
    hint();
    tidyUp();
  });
})();

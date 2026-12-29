// Serves the iPhone site (build.mjs), and answers what its app asks TorBox (shared-account.mjs) and Audible, as those turn
// a browser's own requests away. So do the sources the owner hands on (setup.mjs). It logs no requests. Meant to sit behind a proxy that adds https.
//   node iphone/server.mjs [site] [port] [address to listen on] [folder with torbox-key]
// Without the last one there is no TorBox, only the site, for anyone. With it nothing is shown without the private link, whose
// secret is in the folder's `link` (made at the first start).
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { NOTHING, askSource, readSetup } from './setup.mjs';
import { sharedAccount } from './shared-account.mjs';

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.png': 'image/png', '.ico': 'image/x-icon', '.svg': 'image/svg+xml', '.ttf': 'font/ttf', '.woff2': 'font/woff2',
};
/** What is passed on as it is, and only below these paths. */
export const RELAYS = { audible: { to: 'https://api.audible.com', paths: /^\/1\.0\/catalog\// } };
const MAX_BODY = 1024 * 1024, MAX_AT_ONCE = 40, MAX_STREAMS = 20, TIMEOUT_MS = 60_000;
const SAFE = {
  // Here and not only in the proxy: Nginx Proxy Manager's own include drops what the site's block adds.
  'strict-transport-security': 'max-age=31536000',
  'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY',
  // Keys are kept in the browser, so no script but the app's own may ever run on this page.
  'content-security-policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src * data: blob:; media-src * data: blob:; font-src 'self' data:; connect-src *; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};

// ---- The private link: /in/<secret>. It shows the app and leaves a cookie; without either there is nothing here to see. The
// Home Screen icon opens the link itself, as an iPhone gives the app on it none of Safari's cookies. ----
const COOKIE = '__Host-earmark', YEAR = 31_536_000;
const digest = (x) => crypto.createHash('sha256').update(String(x)).digest();
const same = (a, b) => crypto.timingSafeEqual(digest(a), digest(b));
/** The cookie holds a digest, so it is no copy of the link. */
const passOf = (secret) => crypto.createHmac('sha256', secret).update('cookie').digest('base64url');
export function linkSecret(dir) {
  const file = path.join(dir, 'link');
  if (!fs.existsSync(file)) fs.writeFileSync(file, `${crypto.randomBytes(24).toString('base64url')}\n`, { mode: 0o600 });
  const secret = fs.readFileSync(file, 'utf8').trim();
  if (secret.length < 20) throw new Error(`${file} is too short to be a secret`);
  return secret;
}

/** Where a request may be passed on to, or null. */
export function relayTarget(method, rawUrl) {
  const m = /^\/relay\/([a-z]+)(\/[^?#]*)(\?[^#]*)?$/.exec(rawUrl);
  const relay = m && Object.hasOwn(RELAYS, m[1]) ? RELAYS[m[1]] : null;
  if (!relay || method !== 'GET') return null;
  const url = new URL(relay.to + m[2] + (m[3] ?? '')); // sorts out any "..", also an encoded one
  return url.origin === relay.to && relay.paths.test(url.pathname) && !/%2f|%5c|%2e/i.test(url.pathname) ? url : null;
}

async function bodyOf(req) {
  const parts = [];
  let size = 0;
  for await (const p of req) { if ((size += p.length) > MAX_BODY) return null; parts.push(p); }
  return Buffer.concat(parts);
}

export function createServer(root, { fetchImpl = fetch, account = null, secret = '', setup = () => NOTHING } = {}) {
  root = path.resolve(root);
  let busy = 0, playing = 0;
  const plain = (res, status, text) => { res.writeHead(status, { ...SAFE, 'content-type': 'text/plain' }); res.end(text); };
  // Never as a page of this site: an answer is data, whatever it calls itself.
  const data = (res, status, type = 'application/json') => res.writeHead(status, { ...SAFE, 'content-type': type, 'cache-control': 'no-store' });

  async function torbox(req, res) {
    const { pathname, searchParams } = new URL(req.url, 'http://x');
    const body = await bodyOf(req);
    if (body === null) return plain(res, 413, 'Too big');
    const given = req.headers['x-relay-token'] ?? /^Bearer (.+)$/i.exec(req.headers.authorization ?? '')?.[1];
    const a = await account.handle({ method: req.method, route: pathname.replace(/^\/relay\/torbox\/v1\/api/, ''), query: searchParams, given, type: req.headers['content-type'], body,
      origin: `${req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http'}://${req.headers.host}` });
    data(res, a.status);
    res.end(JSON.stringify(a.body));
  }

  /** For someone with the code: what the owner set up, and the answers of the sources in it. */
  async function forThem(req, res) {
    const known = account.knows(req.headers['x-relay-token']);
    if (known === null) return plain(res, 404, 'Not found'); // there is no code yet
    if (!known) return plain(res, 401, 'This code is not known here');
    if (req.url === '/relay/setup' && req.method === 'GET') { data(res, 200); return res.end(JSON.stringify(setup())); }
    if (req.url !== '/relay/source' || !['GET', 'POST'].includes(req.method)) return plain(res, 404, 'Not found');
    const body = await bodyOf(req);
    if (body === null) return plain(res, 413, 'Too big');
    const far = await askSource(setup(), { address: req.headers['x-far-address'], method: req.method, type: req.headers['content-type'], accept: req.headers.accept, body }, { fetchImpl, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!far) return plain(res, 403, 'Not one of the sources');
    res.writeHead(far.status, { ...SAFE, 'content-type': 'application/octet-stream', 'cache-control': 'no-store', 'content-length': far.body.length, 'x-far-address': far.address });
    res.end(far.body);
  }

  async function passOn(req, res) {
    const url = relayTarget(req.method, req.url);
    if (!url) return plain(res, 404, 'Not found');
    const gone = new AbortController();
    res.on('close', () => gone.abort());
    const far = await fetchImpl(url.href, { redirect: 'manual', signal: AbortSignal.any([gone.signal, AbortSignal.timeout(TIMEOUT_MS)]) });
    if (far.status >= 300 && far.status < 400) return plain(res, 502, 'Sent elsewhere');
    data(res, far.status, /json/.test(far.headers.get('content-type') ?? '') ? 'application/json' : 'application/octet-stream');
    if (far.body) await pipeline(Readable.fromWeb(far.body), res); else res.end();
  }

  /** The sound of a book, passed on from TorBox so that its link, which holds the owner's key, stays here. Never cached or logged. */
  async function stream(req, res) {
    const text = req.url.slice('/stream/'.length);
    if (req.method !== 'GET' && req.method !== 'HEAD') return plain(res, 405, 'No');
    if (playing >= MAX_STREAMS) return plain(res, 503, 'Busy');
    playing++;
    const gone = new AbortController();
    res.on('close', () => gone.abort());
    /** From `at` on, or what the player asked for. A link that no longer works is made again once. */
    const open = async (range) => {
      for (const fresh of [false, true]) {
        const link = await account.stream(text, fresh);
        if (!link) return null;
        const slow = new AbortController(), timer = setTimeout(() => slow.abort(), TIMEOUT_MS); // only until it answers
        try {
          const far = await fetchImpl(link.url, { headers: range ? { range } : {}, signal: AbortSignal.any([gone.signal, slow.signal]) });
          if ([200, 206, 416].includes(far.status)) return { far, type: link.type };
          await far.body?.cancel();
        } finally { clearTimeout(timer); }
      }
      throw new Error('refused');
    };
    try {
      const asked = /^bytes=(?:\d+-\d*|-\d+)$/.exec(req.headers.range ?? '')?.[0];
      const got = await open(asked);
      if (!got) return plain(res, 404, 'Not found');
      let { far } = got;
      const head = { ...SAFE, 'content-type': got.type, 'cache-control': 'no-store', 'accept-ranges': 'bytes', 'x-accel-buffering': 'no' };
      for (const h of ['content-length', 'content-range']) if (far.headers.get(h)) head[h] = far.headers.get(h);
      res.writeHead(far.status, head);
      if (req.method === 'HEAD' || far.status === 416 || !far.body) { await far.body?.cancel(); return res.end(); }
      // Paused for long, TorBox may hang up: it is asked for the rest, and the player notices nothing.
      const range = /^bytes (\d+)-(\d+)\//.exec(head['content-range'] ?? ''), size = Number(head['content-length']);
      const from = range ? Number(range[1]) : 0, end = range ? Number(range[2]) + 1 : size;
      for (let at = from, failed = 0; ;) {
        try {
          for await (const part of far.body) {
            at += part.length; failed = 0;
            if (!res.write(part)) await new Promise((ok) => { const go = () => { res.off('drain', go); res.off('close', go); ok(); }; res.on('drain', go); res.on('close', go); });
            if (res.destroyed) return;
          }
          if (!(at < end)) return res.end();
        } catch { /* asked for again below */ }
        for (;;) {
          if (res.destroyed || !(at < end) || ++failed > 3) return res.destroy();
          try {
            const more = await open(`bytes=${at}-${end - 1}`);
            if (more?.far.status === 206 && more.far.headers.get('content-range')?.startsWith(`bytes ${at}-`)) { far = more.far; break; }
            await more?.far.body?.cancel();
          } catch { /* once more */ }
        }
      }
    } catch { if (!res.headersSent) plain(res, 502, 'Could not reach it'); else res.destroy(); }
    finally { playing--; }
  }

  async function relay(req, res) {
    // Only this site's own page: another site must not be able to use it from a visitor's browser.
    if (req.headers['sec-fetch-site'] !== 'same-origin') return plain(res, 403, 'Not from here');
    if (busy >= MAX_AT_ONCE) return plain(res, 503, 'Busy');
    busy++;
    try {
      if (account && req.url.startsWith('/relay/torbox/v1/api/')) await torbox(req, res);
      else if (account && /^\/relay\/(?:setup|source)$/.test(req.url)) await forThem(req, res);
      else await passOn(req, res);
    }
    catch { if (!res.headersSent) plain(res, 502, 'Could not reach it'); else res.destroy(); }
    finally { busy--; }
  }

  return http.createServer((req, res) => {
    // Before the private link: a player may ask without the cookie. What it asks for can't be guessed (shared-account.mjs).
    if (account && req.url.startsWith('/stream/')) return void stream(req, res);
    let link = '';
    if (secret) {
      const m = /^\/in\/([\w-]+)(\/manifest\.webmanifest)?\/?(?:\?.*)?$/.exec(req.url);
      const cookie = new RegExp(`(?:^|;\\s*)${COOKIE}=([\\w-]+)`).exec(req.headers.cookie ?? '')?.[1];
      if (m && same(m[1], secret)) { link = `/in/${secret}`; req.url = m[2] ?? '/'; }
      // The icon is fetched by the phone itself, without the cookie. It says nothing.
      else if (!(cookie && same(cookie, passOf(secret))) && req.url !== '/app-icon.png') return plain(res, 404, 'Not found');
    }
    if (req.url.startsWith('/relay/')) return void relay(req, res);
    if (req.method !== 'GET' && req.method !== 'HEAD') return plain(res, 405, 'No');
    let name;
    try { name = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { return plain(res, 400, 'No'); }
    if (name.includes('\0')) return plain(res, 400, 'No');
    if (name === '/') name = '/index.html';
    const file = path.join(root, name);
    let stat = null;
    try { stat = file.startsWith(root + path.sep) ? fs.statSync(file) : null; } catch { /* not there */ }
    if (!stat?.isFile()) return plain(res, 404, 'Not found');
    if (secret && (name === '/index.html' || name === '/manifest.webmanifest')) {
      // Both name the way in, which only whoever came by the link is told.
      let text;
      try { text = fs.readFileSync(file, 'utf8'); } catch { return plain(res, 404, 'Not found'); } // being replaced right now
      if (link && name === '/index.html') text = text.replace('href="/manifest.webmanifest"', `href="${link}/manifest.webmanifest"`);
      if (link && name === '/manifest.webmanifest') text = text.replace('"start_url":"/"', `"start_url":"${link}"`);
      res.writeHead(200, { ...SAFE, 'content-type': TYPES[path.extname(file)], 'cache-control': 'no-store', 'x-robots-tag': 'noindex',
        ...(link ? { 'set-cookie': `${COOKIE}=${passOf(secret)}; Path=/; Max-Age=${YEAR}; Secure; HttpOnly; SameSite=Lax` } : {}) });
      return res.end(req.method === 'HEAD' ? undefined : text);
    }
    res.writeHead(200, {
      ...SAFE, 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'content-length': stat.size,
      'cache-control': name.startsWith('/_expo/') || name.startsWith('/assets/') ? `${secret ? 'private' : 'public'}, max-age=31536000, immutable` : 'no-cache',
    });
    if (req.method === 'HEAD') return res.end();
    // Closes the file too when the phone goes away halfway.
    pipeline(fs.createReadStream(file), res).catch(() => res.destroy());
  });
}

/** Without a key yet the site already works, for audio files, and says what is missing where TorBox is asked for. It looks again each time. */
export function accountOf(dir) {
  let account = null;
  const ready = () => !!account || fs.existsSync(path.join(dir, 'torbox-key'));
  return { stream: async (text, fresh) => (ready() ? (account ??= sharedAccount({ dir })).stream(text, fresh) : null), knows: (given) => (ready() ? (account ??= sharedAccount({ dir })).knows(given) : null), handle: async (r) => {
    if (!ready()) return { status: 503, body: { success: false, error: 'NO_KEY', detail: 'TorBox is not set up on the server yet.', data: null } };
    return (account ??= sharedAccount({ dir })).handle(r);
  } };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [root = 'dist-iphone', port = '8793', host = '127.0.0.1', dir] = process.argv.slice(2);
  createServer(root, dir ? { account: accountOf(dir), secret: linkSecret(dir), setup: () => readSetup(dir) } : {}).listen(Number(port), host, () => console.log(`http://${host}:${port}/${dir ? ', with TorBox' : ''}`));
  if (dir && fs.existsSync(path.join(dir, 'torbox-key'))) sharedAccount({ dir }); // a damaged list must show at the start
}

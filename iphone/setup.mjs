// What the owner hands to the other person along with the code: `setup.json` in the data folder, the file Earmark saves under
// Settings, Backup, "Share my setup" (sources and EPUB servers, never a key). Their sites turn a web page's own requests
// away too, so this side asks them: only the sites in that file, and only for someone with the code.
import fs from 'node:fs';
import path from 'node:path';

export const NOTHING = { sources: [], disabled: [], ebookSearchUrl: '', ebookServers: [] };
/** As the app introduces itself to a source (src/scrapers/engine.ts). */
const UA = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Mobile Safari/537.36';
const MAX_ANSWER = 8 * 1024 * 1024, MAX_HOPS = 4;
/** A busy site often answers the same question a moment later. */
const AGAIN_MS = [500, 1500, 3000];

/** Looked at each time, so a new file counts at once. One that can't be read says so in the log and gives nothing. */
export function readSetup(dir) {
  let text;
  try { text = fs.readFileSync(path.join(dir, 'setup.json'), 'utf8'); } catch (e) { if (e.code !== 'ENOENT') console.error('setup.json:', e.code); return NOTHING; }
  try {
    const { app, kind, data } = JSON.parse(text);
    if (app !== 'earmark' || kind !== 'setup') throw new Error('no setup file');
    const list = (x) => (Array.isArray(x) ? x : []);
    return {
      sources: list(data.sources).filter((s) => s?.id && s.search?.url && s.results), disabled: list(data.disabled).filter((d) => typeof d === 'string'),
      ebookSearchUrl: typeof data.ebookSearchUrl === 'string' ? data.ebookSearchUrl : '', ebookServers: list(data.ebookServers).filter((s) => typeof s?.url === 'string'),
    };
  } catch { console.error('setup.json is not a file from "Share my setup"'); return NOTHING; }
}

/** A plain public name. This server must not be made to ask itself or its neighbours, also not by a source at someone's home. */
const publicHost = (name) => /^(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]+$/.test(name) && !/\.(?:localhost|local|localdomain|lan|home|internal|intranet|private|corp|arpa|test)$/.test(name);
export function hostsOf(setup) {
  const hosts = new Set();
  const add = (address) => {
    const m = /^https?:\/\/([a-z0-9.-]+(?::\d+)?)(?=[/?#]|$)/i.exec(address ?? ''); // a template like {detailUrl} names none
    if (!m || !publicHost(m[1].toLowerCase().replace(/:\d+$/, ''))) return;
    const host = new URL(`http://${m[1]}`).host.replace(/^www\./, '');
    hosts.add(host).add(`www.${host}`);
  };
  for (const s of [...setup.sources, ...setup.ebookServers.map((e) => e.source).filter(Boolean)]) [s.baseUrl, s.search?.url, s.detail?.url].forEach(add);
  [setup.ebookSearchUrl, ...setup.ebookServers.map((e) => e.url)].forEach(add);
  return hosts;
}

/** Asks one of those sites, again if it stumbles over a question that changes nothing. */
export async function askSource(setup, request, { again = AGAIN_MS, ...how }) {
  for (let i = 0; ; i++) {
    const res = await askOnce(setup, request, how).catch((e) => { if (request.method !== 'GET' || i >= again.length || how.signal?.aborted || e.message === 'too big') throw e; });
    if (res === null || (res && (res.status < 500 || request.method !== 'GET' || i >= again.length))) return res;
    await new Promise((ok) => setTimeout(ok, again[i]));
  }
}

/** Null when the address, or one it sends on to, is none of theirs. */
async function askOnce(setup, { address, method, type, accept, body }, { fetchImpl, signal }) {
  const hosts = hostsOf(setup);
  let init = { method, ...(method === 'POST' ? { body } : {}) };
  for (let hop = 0; hop < MAX_HOPS; hop++) {
    let url;
    try { url = new URL(address); } catch { return null; }
    if (!/^https?:$/.test(url.protocol) || url.username || url.password || !hosts.has(url.host)) return null;
    const own = [...setup.sources, ...setup.ebookServers.map((e) => e.source).filter(Boolean)].find((s) => hostsOf({ ...NOTHING, sources: [s] }).has(url.host));
    const res = await fetchImpl(url.href, { ...init, redirect: 'manual', signal,
      headers: { 'user-agent': UA, ...(accept ? { accept } : {}), ...(type && init.body ? { 'content-type': type } : {}), ...own?.search?.headers } });
    const next = res.status >= 300 && res.status < 400 && res.headers.get('location');
    if (!next) {
      const parts = [];
      let size = 0;
      for await (const p of res.body ?? []) { if ((size += p.length) > MAX_ANSWER) throw new Error('too big'); parts.push(p); }
      return { status: res.status, address: url.href, body: Buffer.concat(parts) };
    }
    await res.body?.cancel();
    address = new URL(next, url).href;
    if (res.status !== 307 && res.status !== 308) init = { method: 'GET' };
  }
  return null;
}

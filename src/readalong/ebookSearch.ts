// EPUB search for the read-along builder. A port of `cmd_ebook_search` from
// tools/readalong/readalong.py: it POSTs a title/author to the EPUB search endpoint the user set in
// Settings and normalises the rows we can actually hand to TorBox: a magnet, an info-hash, or a plain link to the
// file (`direct`), which the app always names as a direct download.
//
// Pure: no react-native, expo or node APIs, so it runs under the Node test runner, Hermes and the
// web. `fetch` is the only side effect and it can be injected for tests.

import { formatBytes } from '../scrapers/template';
import { hashFromMagnet } from '../scrapers/bencode';
import { runSearch, validateScraper, type ScraperDef } from '../scrapers/engine';
import { isProvider } from '../scrapers/provider';
import { isHttpUrl, siteOf, type EbookServer } from './ebook-servers';
import { fileAddress } from '../scrapers/remote-file';
import { publicAddress } from '../scrapers/home-network';
import { fetchWithTimeout } from '../fetch-timeout';

/** readalong.py's `--limit` default. */
export const EBOOK_SEARCH_LIMIT = 25;

export { isHttpUrl, siteOf };

/** A search hit, flattened to the fields the app uses. `format` is the raw provider label. */
export type EbookResult = {
  title: string;
  format: string;
  sizeBytes: number;
  sizeLabel: string;
  source: string;
  seeders: number | null;
  infoHash?: string;
  magnet?: string;
  url?: string;
  /** Set when this is no torrent: the address the file itself is downloaded from. */
  direct?: string;
};

/**
 * A search hit with the TorBox cache flag the sheet renders as a badge. `inAccount` is set when the
 * torrent is already in the user's TorBox, so confirming adds nothing.
 */
export type EbookCandidate = EbookResult & { cached: boolean; inAccount?: boolean };

function str(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (value == null) return '';
  return String(value).trim();
}

function int(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const text = str(value);
  if (!text) return null;
  const n = Number(text);
  return Number.isFinite(n) ? n : null;
}

/**
 * Normalises one raw provider row. Mirrors the fallback chain in `cmd_ebook_search`:
 * title `cleanTitle | originalTitle | title`; format `format | fileFormat | extension | mediaKind`;
 * size `sizeLabel | sizeBytes | size`; source `sourceLabel | source | indexer`; seeders
 * `seeders | seedCount | seeds | seedersDisplay`. A format that only says "ebook" says nothing about the
 * file, so `fileType` or else the title has to. Rows with no torrent and no link to the file are dropped.
 */
export function normalizeEbookResult(raw: Record<string, unknown>): EbookResult | null {
  const title = str(raw.cleanTitle) || str(raw.originalTitle) || str(raw.title) || '(untitled)';
  const format = [raw.format, raw.fileFormat, raw.extension, raw.fileType, raw.mediaKind].map(str).find((f) => f && !/^e-?books?$/i.test(f)) ?? '';
  const sizeBytes = int(raw.sizeBytes) ?? int(raw.size) ?? 0;
  const sizeLabel = str(raw.sizeLabel) || (sizeBytes > 0 ? formatBytes(sizeBytes) : '');
  const source = str(raw.sourceLabel) || str(raw.source) || str(raw.indexer) || '';
  const seeders = int(raw.seeders) ?? int(raw.seedCount) ?? int(raw.seeds) ?? int(raw.seedersDisplay);
  const magnet = str(raw.magnetUrl) || undefined;
  const declared = str(raw.infoHash).toLowerCase();
  const infoHash = declared || (magnet ? hashFromMagnet(magnet) ?? undefined : undefined);
  const url = str(raw.url) || undefined;
  if (!magnet && !infoHash) {
    const direct = directLink(raw);
    // Nobody shares a file on a site, so a count of seeders would be made up.
    return direct ? { title, format, sizeBytes, sizeLabel, source, seeders: null, url, direct } : null;
  }
  return { title, format, sizeBytes, sizeLabel, source, seeders, infoHash, magnet, url };
}

/** The address of the file itself, when a row says it is a direct download anyone may fetch. */
function directLink(raw: Record<string, unknown>): string | undefined {
  if (raw.usenetOnly === true || raw.requiresAccount === true || raw.requiresExternalHost === true) return undefined;
  const link = str(raw.downloadUrl) || str(raw.ebookUrl) || str(raw.url);
  // A bare `url` may be a page about the book.
  const isFile = /^direct$/i.test(str(raw.accessType)) || /\.epub(?:[?#]|$)/i.test(link);
  return isFile && publicAddress(link) ? link : undefined;
}

/**
 * Where a link ends up. TorBox takes no link that redirects, and Project Gutenberg's all do. When that can't be told
 * the link stays as it is: TorBox may still manage it.
 */
export async function finalLink(link: string, fetchImpl: typeof fetch = fetch): Promise<string> {
  try {
    const res = await fetchWithTimeout(link, { method: 'HEAD' }, 15_000, fetchImpl);
    return res.ok && res.url && publicAddress(res.url) ? res.url : link;
  } catch { return link; }
}

/** Whether a normalised hit is an EPUB (format first, then a title or URL that says so). */
export function looksLikeEpub(candidate: EbookResult): boolean {
  if (/epub/i.test(candidate.format)) return true;
  const blob = `${candidate.title} ${candidate.url ?? ''} ${candidate.magnet ?? ''}`;
  return !candidate.format && /\bepub\b/i.test(blob);
}

/** Marks each hit as cached and orders it cached-first, then by seeders, then by size. */
export function rankCandidates(results: EbookResult[], cached: Set<string>): EbookCandidate[] {
  return results
    .map((r) => ({ ...r, cached: !!r.infoHash && cached.has(r.infoHash.toLowerCase()) }))
    .sort((a, b) =>
      Number(b.cached) - Number(a.cached) ||
      (b.seeders ?? -1) - (a.seeders ?? -1) ||
      b.sizeBytes - a.sizeBytes);
}

/**
 * POSTs `{title, author, limit, contentType:"ebook"}` to `url` and returns the normalised,
 * usable results. Rows with nothing to download are dropped; a source with no results yields `[]`.
 */
export async function searchEbooks(
  url: string,
  title: string,
  author: string,
  opts: { limit?: number; fetchImpl?: typeof fetch } = {},
): Promise<EbookResult[]> {
  const doFetch = opts.fetchImpl ?? fetch;
  const res = await fetchWithTimeout(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title, author, limit: opts.limit ?? EBOOK_SEARCH_LIMIT, contentType: 'ebook' }),
  }, 20_000, doFetch);
  if (!res.ok) throw new Error(`Ebook search failed (HTTP ${res.status}).`);
  let data: { results?: unknown } | null = null;
  try { data = (await res.json()) as { results?: unknown }; } catch { return []; }
  const rows = Array.isArray(data?.results) ? data!.results : [];
  const out: EbookResult[] = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const norm = normalizeEbookResult(row as Record<string, unknown>);
    if (norm) out.push(norm);
  }
  return out;
}

/**
 * What to ask a site that takes only one line of text, best first. Sites list a book under its short title as often as
 * the full one, and not always with its author.
 */
export function queriesFor(title: string, author: string): string[] {
  const plain = (s: string) => s.replace(/[:;,()[\]"“”]+/g, ' ').replace(/\s+/g, ' ').trim();
  const full = plain(title), short = plain(title.split(/[:;([]/)[0]), by = plain(author.split(/[,;&]| and /)[0]);
  return [...new Set([`${full} ${by}`, `${short || full} ${by}`, full].map((q) => q.trim()).filter(Boolean))];
}

/** Searches a site the way its source file says, with the next query only when one finds no EPUB. */
export async function searchSource(raw: ScraperDef, title: string, author: string, fetchImpl?: typeof fetch): Promise<EbookResult[]> {
  const def = validateScraper(raw);
  for (const query of queriesFor(title, author)) {
    const found = (await runSearch(def, query, fetchImpl)).map((r): EbookResult => {
      const torrent = r.magnet || r.infoHash;
      return {
        title: r.author ? `${r.title} — ${r.author}` : r.title,
        format: r.format ?? '',
        sizeBytes: 0,
        sizeLabel: r.size ?? '',
        source: def.name,
        seeders: torrent ? int(r.seeders) : null,
        infoHash: r.infoHash,
        magnet: r.magnet ?? (r.infoHash ? `magnet:?xt=urn:btih:${r.infoHash}&dn=${encodeURIComponent(r.title)}` : undefined),
        direct: torrent ? undefined : r.fileUrl,
      };
    }).filter(looksLikeEpub);
    if (found.length) return found;
  }
  return [];
}

/** Asks one server, whichever kind it is. */
export const askServer = (s: EbookServer, title: string, author: string, opts: { limit?: number; fetchImpl?: typeof fetch } = {}): Promise<EbookResult[]> =>
  s.source ? searchSource(s.source, title, author, opts.fetchImpl) : searchEbooks(s.url, title, author, opts);

/**
 * Asks every server at once and keeps the EPUBs, each only once. A server that fails is named in `failed` and does not
 * hold back what the others found; only when none answered does it throw.
 */
export async function searchServers(
  servers: EbookServer[],
  title: string,
  author: string,
  opts: { limit?: number; fetchImpl?: typeof fetch } = {},
): Promise<{ results: EbookResult[]; failed: string[] }> {
  const failed: string[] = [];
  let why = '';
  const answers = await Promise.all(servers.map((s) => askServer(s, title, author, opts).catch((e: any) => {
    failed.push(s.name);
    why ||= e?.message ?? 'Could not search for an EPUB.';
    return [];
  })));
  if (servers.length && failed.length === servers.length) {
    throw new Error(servers.length === 1 ? why : `None of your ${servers.length} EPUB servers answered. ${why}`);
  }
  const seen = new Map<string, EbookResult>();
  for (const r of answers.flat().filter(looksLikeEpub)) {
    const key = r.infoHash ?? r.direct ?? r.magnet!;
    const had = seen.get(key);
    // Only a magnet can be added, and not every server sends one.
    if (!had || (!had.magnet && r.magnet)) seen.set(key, r);
  }
  return { results: [...seen.values()], failed };
}

/** The address a preset file is read from, or null when this is no link to one. */
export function presetLink(raw: string): string | null {
  const url = fileAddress(raw);
  return isHttpUrl(url) && /\.json(?:[?#]|$)/i.test(url) ? url : null;
}

/** The EPUB server in a file: a source file of kind "ebook" (SCRAPERS.md), or a preset. Throws what is wrong with it. */
export function serverFromFile(text: string): EbookServer {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { throw new Error('That file isn’t valid JSON.'); }
  const def = raw as ScraperDef | null;
  if (isProvider(raw) || !def?.search) return serverFromPreset(raw);
  if (def.kind !== 'ebook') throw new Error('That file isn’t for ebooks. Audiobook files go under Sources.');
  validateScraper(def);
  if (!isHttpUrl(def.search.url) || !publicAddress(def.search.url)) throw new Error('That file’s search address isn’t one on the public internet.');
  return { url: def.search.url, name: def.name.trim(), source: def };
}

/** The EPUB server a preset file (provider.json, see scrapers/provider.ts) describes. Throws what is wrong with it. */
export function serverFromPreset(raw: unknown): EbookServer {
  const p = raw as { name?: unknown; contentType?: unknown; contentTypes?: unknown; adapters?: any } | null;
  const req = p?.adapters?.search?.request;
  if (typeof req?.url !== 'string') throw new Error('That file doesn’t describe a search server.');
  const kinds = [p!.contentType, ...(Array.isArray(p!.contentTypes) ? p!.contentTypes : [])];
  if (!kinds.includes('ebook')) throw new Error('That file isn’t for ebooks. Audiobook files go under Sources.');
  if (String(req.method ?? 'GET').toUpperCase() !== 'POST' || /[{}]/.test(req.url)) throw new Error('That server is asked in a way Earmark doesn’t know.');
  // The file is a stranger's: only the user can name a server at home, by typing its address.
  if (!publicAddress(req.url)) throw new Error('That file points at an address on a home network.');
  return { url: req.url.trim(), name: typeof p!.name === 'string' ? p!.name.trim() : '' };
}

// The servers Earmark searches for a book's EPUB. Pure (no react-native/expo imports, and nothing that imports sync).
//
// Versions up to 1.3.54 knew one address, kept and synced as a single text. It is still there: it is the first server
// of the list, whichever that is, so an older version on another device goes on searching with it. All servers, with
// their names, are in a map by address that syncs entry by entry. Whether one is switched on is each device's own
// choice, in the same list as the audiobook sources, under `serverId`.
//
// A server either answers in the one format Earmark asks for, or comes with a source file (`source`) that says how a
// site is asked and read, like the audiobook sources; its address is then the file's search address. An older version
// would send its own kind of question there, so one with a source is never the first.

import type { Stamped } from '../sync/merge';
import type { ScraperDef } from '../scrapers/engine';

export type EbookServer = { url: string; name: string; source?: ScraperDef };
type Saved = { name: string; source?: ScraperDef };
/** By address; `value: null` is the tombstone of a removed one. */
export type EbookServerMap = Record<string, Stamped<Saved>>;
export type EbookServerState = { first: string; saved: EbookServerMap };

/** True for a usable http(s) address (the only kind an EPUB server may have). Pure. */
export const isHttpUrl = (raw: string): boolean => /^https?:\/\/\S+$/i.test((raw ?? '').trim());

/** The site an address is on, as people know it: "gutenberg.org". */
export function siteOf(link: string): string {
  return /^https?:\/\/(?:[^/?#]*@)?(?:www\.)?([^/?#:]+)/i.exec(link)?.[1].toLowerCase() ?? 'another site';
}

/** A server's id in the list of switched-off sources. No source file can have it: theirs are not addresses. */
export const serverId = (url: string): string => `epub:${url}`;

/** A stored source, if it is one for this address. Only its outline is checked: the search validates it before use. */
function sourceFor(url: string, raw: any): ScraperDef | undefined {
  return raw && typeof raw === 'object' && raw.kind === 'ebook' && typeof raw.id === 'string' && raw.search?.url === url ? raw : undefined;
}
const entry = (name: string, source?: ScraperDef): Saved => (source ? { name, source } : { name });

export function parseEbookServers(raw: unknown): EbookServerMap {
  const out: EbookServerMap = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [url, e] of Object.entries(raw as Record<string, any>)) {
    if (!isHttpUrl(url) || !e || typeof e !== 'object') continue;
    const updated = typeof e.updated === 'number' && Number.isFinite(e.updated) ? e.updated : 0;
    if (e.value === null) out[url] = { value: null, updated };
    else if (e.value && typeof e.value === 'object') {
      const source = sourceFor(url, e.value.source);
      // Asked as if it were a plain server, a site with a broken source would only ever fail.
      if (e.value.source && !source) continue;
      out[url] = { value: entry(typeof e.value.name === 'string' ? e.value.name : '', source), updated };
    }
  }
  return out;
}

/** Every server, by name. One without a name goes by its site. */
export function listServers({ first, saved }: EbookServerState): EbookServer[] {
  const urls = new Set(Object.keys(saved).filter((u) => saved[u].value));
  if (first) urls.add(first); // set by an older version, which knows of nothing else
  return [...urls].map((url) => {
    const v = saved[url]?.value;
    return { url, ...entry(v?.name || siteOf(url), v?.source) };
  })
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }) || (a.url < b.url ? -1 : 1));
}

const firstPlain = (saved: EbookServerMap): string => listServers({ first: '', saved }).find((s) => !s.source)?.url ?? '';

/** Adds a server, or changes the one at `was`. */
export function putServer(s: EbookServerState, server: EbookServer, was: string | null, now: number): EbookServerState {
  const saved = { ...s.saved };
  if (was && was !== server.url) saved[was] = { value: null, updated: now };
  saved[server.url] = { value: entry(server.name.trim(), server.source), updated: now };
  const vacant = !s.first || s.first === was || s.first === server.url;
  return { saved, first: !vacant ? s.first : server.source ? firstPlain(saved) : server.url };
}

export function dropServer(s: EbookServerState, url: string, now: number): EbookServerState {
  const saved: EbookServerMap = { ...s.saved, [url]: { value: null, updated: now } };
  return { saved, first: s.first === url ? firstPlain(saved) : s.first };
}

/** The server already in the list that adding this one replaces: the same address, or an earlier copy of its file. */
export const replacedBy = (servers: EbookServer[], next: EbookServer): EbookServer | undefined =>
  servers.find((s) => s.url === next.url) ?? servers.find((s) => !!next.source && s.source?.id === next.source.id);

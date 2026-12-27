// The servers Earmark searches for a book's EPUB. Pure (no react-native/expo imports, and nothing that imports sync).
//
// Versions up to 1.3.54 knew one address, kept and synced as a single text. It is still there: it is the first server
// of the list, whichever that is, so an older version on another device goes on searching with it. All servers, with
// their names, are in a map by address that syncs entry by entry. Whether one is switched on is each device's own
// choice, in the same list as the audiobook sources, under `serverId`.

import type { Stamped } from '../sync/merge';

export type EbookServer = { url: string; name: string };
/** By address; `value: null` is the tombstone of a removed one. */
export type EbookServerMap = Record<string, Stamped<{ name: string }>>;
export type EbookServerState = { first: string; saved: EbookServerMap };

/** True for a usable http(s) address (the only kind an EPUB server may have). Pure. */
export const isHttpUrl = (raw: string): boolean => /^https?:\/\/\S+$/i.test((raw ?? '').trim());

/** The site an address is on, as people know it: "gutenberg.org". */
export function siteOf(link: string): string {
  return /^https?:\/\/(?:[^/?#]*@)?(?:www\.)?([^/?#:]+)/i.exec(link)?.[1].toLowerCase() ?? 'another site';
}

/** A server's id in the list of switched-off sources. No source file can have it: theirs are not addresses. */
export const serverId = (url: string): string => `epub:${url}`;

export function parseEbookServers(raw: unknown): EbookServerMap {
  const out: EbookServerMap = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [url, e] of Object.entries(raw as Record<string, any>)) {
    if (!isHttpUrl(url) || !e || typeof e !== 'object') continue;
    const updated = typeof e.updated === 'number' && Number.isFinite(e.updated) ? e.updated : 0;
    if (e.value === null) out[url] = { value: null, updated };
    else if (e.value && typeof e.value === 'object') out[url] = { value: { name: typeof e.value.name === 'string' ? e.value.name : '' }, updated };
  }
  return out;
}

/** Every server, by name. One without a name goes by its site. */
export function listServers({ first, saved }: EbookServerState): EbookServer[] {
  const urls = new Set(Object.keys(saved).filter((u) => saved[u].value));
  if (first) urls.add(first); // set by an older version, which knows of nothing else
  return [...urls].map((url) => ({ url, name: saved[url]?.value?.name || siteOf(url) }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }) || (a.url < b.url ? -1 : 1));
}

/** Adds a server, or changes the one at `was`. */
export function putServer(s: EbookServerState, server: EbookServer, was: string | null, now: number): EbookServerState {
  const saved = { ...s.saved };
  if (was && was !== server.url) saved[was] = { value: null, updated: now };
  saved[server.url] = { value: { name: server.name.trim() }, updated: now };
  return { saved, first: !s.first || s.first === was ? server.url : s.first };
}

export function dropServer(s: EbookServerState, url: string, now: number): EbookServerState {
  const saved: EbookServerMap = { ...s.saved, [url]: { value: null, updated: now } };
  return { saved, first: s.first === url ? listServers({ first: '', saved })[0]?.url ?? '' : s.first };
}

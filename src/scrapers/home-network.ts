// Keeps an imported source away from this device and the network it is on. A source, and any site it asks, is a
// stranger: neither may make the app talk to a router, a NAS or another app. Pure (no react-native/expo imports).

import { stableStringify } from '../sync/merge';

/** Every IPv4 range that is not the public internet: first two numbers and prefix length. */
const NOT_PUBLIC: [number, number, number][] = [
  [0, 0, 8], [10, 0, 8], [100, 64, 10], [127, 0, 8], [169, 254, 16], [172, 16, 12], [192, 0, 24], [192, 168, 16], [198, 18, 15], [224, 0, 3],
];

function publicIpv4(host: string): boolean {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  // Other spellings (3232235777, 0xc0.168.257, 010.0.0.1) mean one address to a browser and another to Android.
  if (!m || m.slice(1).some((p) => Number(p) > 255 || (p.length > 1 && p[0] === '0'))) return false;
  const ip = m.slice(1).reduce((sum, p) => sum * 256 + Number(p), 0);
  return !NOT_PUBLIC.some(([a, b, bits]) => {
    const size = 2 ** (32 - bits);
    return Math.floor(ip / size) === Math.floor((a * 2 ** 24 + b * 2 ** 16) / size);
  });
}

const HOME_NAMES = /\.(?:localhost|local|localdomain|lan|home|internal|intranet|private|corp|arpa|test)$|(?:^|\.)fritz\.box$/;

/**
 * Whether a source may use this address: http(s) on the public internet. Anything whose host cannot be read with
 * certainty is refused. A public name that its owner points at a home address cannot be told from here.
 */
export function publicAddress(raw: string): boolean {
  // Browsers drop line breaks and tabs inside an address, and a backslash is a slash to them.
  const url = String(raw ?? '').trim().replace(/[\t\n\r]/g, '');
  const m = /^https?:[/\\]*([^/\\?#]+)/i.exec(url);
  if (!m) return false;
  const host = m[1].replace(/^.*@/, '').replace(/:\d*$/, '').normalize('NFKC').replace(/\u3002/g, '.').toLowerCase().replace(/\.$/, '');
  // IPv6: only the global range, less the parts of it that carry an IPv4 address inside (6to4, Teredo).
  if (host.startsWith('[')) return /^\[[23][0-9a-f]{3}:[0-9a-f:]+\]$/.test(host) && !/^\[(?:2002:|2001:(?:0*:|:))/.test(host);
  if (!/^[\p{L}\p{N}._-]+$/u.test(host)) return false; // %31 and invisible characters too: browsers turn those into others
  const labels = host.split('.');
  if (labels.some((l) => !l)) return false;
  if (/^(?:\d+|0x[0-9a-f]*)$/.test(labels[labels.length - 1])) return publicIpv4(host);
  return labels.length > 1 && !HOME_NAMES.test(host); // a name without a dot is a device at home
}

/**
 * The server an address names, as `http://192.168.1.5:9117`, or null unless it is written plainly: no user name, no
 * odd characters, nothing a search could fill in. Pure.
 */
export function serverOf(raw: string): string | null {
  const m = /^(https?):\/\/([a-z0-9.-]+|\[[0-9a-f:]+\])(?::(\d{1,5}))?(?=[/?#]|$)/i.exec(raw ?? '');
  if (!m) return null;
  const scheme = m[1].toLowerCase(), port = m[3] && Number(m[3]) !== (scheme === 'https' ? 443 : 80) ? `:${Number(m[3])}` : '';
  return `${scheme}://${m[2].toLowerCase()}${port}`;
}

/** The home server a source searches, when it is one at home: the only home address it can ever be allowed. */
export function homeServer(def: { search: { url: string } }): string | null {
  const server = serverOf(def.search.url);
  return server && !publicAddress(server) ? server : null;
}

// Sources the user let reach their own server at home: id -> the definition as it was then. Never part of the
// definition, which is someone else's file, and tied to its text: an import that changes a source ends its permission.
let allowed: Record<string, string> = {};
export const homePermit = (def: object): string => stableStringify(def);
export const setHomePermits = (permits: Record<string, string>) => { allowed = permits; };

/** The home server this source may use, or null. */
export const permittedHome = (def: { id: string; search: { url: string } }): string | null =>
  Object.hasOwn(allowed, def.id) && allowed[def.id] === homePermit(def) ? homeServer(def) : null;

/** A cover a source may show: one from the public internet, or a picture written into the result itself.
 * Also for a source allowed at home: covers are kept with the book and synced to devices that are elsewhere. */
export const publicCover = (url: string | undefined): string | undefined =>
  url && (publicAddress(url) || /^data:image\//i.test(url)) ? url : undefined;

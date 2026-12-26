// What the services other than TorBox share: the request helper, their error, ids made from hashes, and a small
// remembered store so file lists that take one request per torrent are only asked for once. Pure.
import { fetchWithTimeout } from '../fetch-timeout';
import { sha1Hex } from '../scrapers/sha1';
import type { TBFile, TBTorrent } from '../torbox';

const TIMEOUT_MS = 20_000;

export class DebridError extends Error {
  /** True when the service itself replied with this error, as opposed to not being reachable. */
  answered = false;
  status = 0;
  constructor(message: string, answered = false, status = 0) {
    super(message);
    this.answered = answered;
    this.status = status;
  }
}

/** Whether a failed link may only mean that what was remembered is old, so asking afresh could help. */
export const maybeStale = (e: unknown): boolean => e instanceof DebridError && !/rejected|Could not reach/.test(e.message);

/** One entry of an account as a service lists it: `native` is the service's own id, the app's numeric one is added later. */
export type Listed = { native: string; torrent: Omit<TBTorrent, 'id'> };
export type Added = { native?: string; hash: string; name?: string };

export interface DebridService {
  verify(key: string): Promise<void>;
  list(key: string): Promise<Listed[]>;
  add(key: string, magnet: string, name?: string): Promise<Added>;
  remove(key: string, native: string): Promise<void>;
  /** Tries a stuck torrent again. */
  retry(key: string, native: string): Promise<void>;
  /** Hashes that are instant to add; empty where the service no longer says. */
  cached(key: string, hashes: string[]): Promise<Set<string>>;
  url(key: string, native: string, fileId: number): Promise<string>;
}

/** 52 bits of a hash: a whole number JavaScript holds exactly, and the same on every device. */
export const idFromHash = (hex: string): number => parseInt(hex.slice(0, 13), 16);

export function shaText(text: string): string {
  const s = unescape(encodeURIComponent(text));
  const bytes = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
  return sha1Hex(bytes);
}
export const idFromText = (text: string): number => idFromHash(shaText(text));

export const baseName = (path: string): string => path.split('/').filter(Boolean).pop() ?? path;
export const isoFromUnix = (secs: unknown): string | undefined => {
  const n = Number(secs);
  return Number.isFinite(n) && n > 0 ? new Date(n * 1000).toISOString() : undefined;
};
export const secondsLeft = (size: number, progress: number, speed: number): number | undefined =>
  (speed > 0 && size > 0 && progress < 1 ? (size * (1 - progress)) / speed : undefined);

const encode = (v: [string, string][]) => v.map(([k, x]) => `${encodeURIComponent(k)}=${encodeURIComponent(x)}`).join('&');

/** One API call. `form` is sent as a form post; the reply's JSON comes back with its status (null for an empty one). */
export async function request(
  who: string, url: string, key: string,
  { form, query, method }: { form?: [string, string][]; query?: [string, string][]; method?: string } = {},
): Promise<{ status: number; json: any }> {
  let res: Response;
  let text: string;
  try {
    res = await fetchWithTimeout(query?.length ? `${url}?${encode(query)}` : url, {
      method: method ?? (form ? 'POST' : 'GET'),
      headers: { Authorization: `Bearer ${key}`, ...(form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) },
      ...(form ? { body: encode(form) } : {}),
    }, TIMEOUT_MS);
    text = await res.text();
  } catch {
    throw new DebridError(`Could not reach ${who}. Check your connection.`);
  }
  if (!text.trim()) {
    if (res.ok) return { status: res.status, json: null };
    throw new DebridError(`${who} returned HTTP ${res.status}`, false, res.status);
  }
  try { return { status: res.status, json: JSON.parse(text) }; } catch {
    throw new DebridError(`${who} returned HTTP ${res.status}`, false, res.status);
  }
}

/** Runs `job` over `items`, a few at a time. */
export async function eachLimit<T>(items: T[], limit: number, job: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) await job(items[next++]);
  }));
}

// ---- remembered between runs ----

export type FileEntry = { files: TBFile[]; links: string[] };
type Remembered = {
  files: Record<string, FileEntry>; // "service:native id" -> its files and the links they are fetched with
  mine: string[]; // hashes this app added, whose files it may still have to pick
  magnets: Record<string, string>; // made-up hash -> the magnet it was added with (Premiumize names no hash)
};
export type DebridStore = { load(): Promise<Partial<Remembered> | null>; save(v: Remembered): Promise<void> };

let store: DebridStore | null = null;
let loading: Promise<Remembered> | null = null;
let saving: ReturnType<typeof setTimeout> | null = null;
const empty = (): Remembered => ({ files: {}, mine: [], magnets: {} });

export function setDebridStore(s: DebridStore | null): void { store = s; loading = null; }

export function remembered(): Promise<Remembered> {
  loading ??= (store ? store.load().catch(() => null) : Promise.resolve(null)).then((v) => ({
    files: v?.files && typeof v.files === 'object' ? v.files : {},
    mine: Array.isArray(v?.mine) ? v.mine : [],
    magnets: v?.magnets && typeof v.magnets === 'object' ? v.magnets : {},
  }));
  return loading;
}

/** Saves what is remembered, a moment later so a whole listing is one write. */
export function rememberSoon(): void {
  if (saving || !store) return;
  saving = setTimeout(() => {
    saving = null;
    void remembered().then((v) => store?.save(v)).catch(() => {});
  }, 300);
  (saving as any)?.unref?.();
}

/** Signing out: nothing of the old account stays. */
export async function forgetDebrid(): Promise<void> {
  if (saving) { clearTimeout(saving); saving = null; }
  loading = Promise.resolve(empty());
  await store?.save(empty()).catch(() => {});
}

/** Drops the file lists of torrents that are no longer in the account. */
export async function keepOnly(service: string, natives: Set<string>): Promise<void> {
  const mem = await remembered();
  for (const k of Object.keys(mem.files)) {
    if (k.startsWith(`${service}:`) && !natives.has(k.slice(service.length + 1))) { delete mem.files[k]; rememberSoon(); }
  }
}

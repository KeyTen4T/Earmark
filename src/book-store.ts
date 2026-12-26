// One stored entry per book instead of one map of all of them. Android can't read an entry much over 2 MB, and the
// read-alongs of a dozen books in one map come to that: the map then read as empty, and the next save replaced it.
// Pure: the storage is passed in, so the Node tests can run it.
import { parseStored } from './json-store';

export type KeyValue = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
  getAllKeys(): Promise<readonly string[]>;
  multiGet(keys: string[]): Promise<readonly (readonly [string, string | null])[]>;
};

/** Android's error for an entry that will never be readable, however often it is asked for. */
const tooBig = (e: unknown) => /too big|CursorWindow/i.test(String((e as any)?.message ?? e));

/**
 * `name` is the key of the old map, which is taken apart on first use, and the start of the new keys.
 * `onCorrupt` keeps a copy of text that can't be parsed. Every function rejects when the storage can't be read:
 * "nothing there" and "couldn't look" are not the same.
 */
export function bookStore<T>(kv: KeyValue, name: string, onCorrupt: (key: string, raw: string) => Promise<void>) {
  const keyOf = (hash: string) => `${name}:${hash.toLowerCase()}`;
  let splitting: Promise<void> | null = null;

  async function takeApart() {
    let raw: string | null;
    try { raw = await kv.getItem(name); } catch (e) {
      if (tooBig(e)) return; // out of reach for good; a sync brings its records back
      throw e;
    }
    if (raw === null) return;
    const { value, corrupt } = parseStored<Record<string, T> | null>(raw, null);
    if (corrupt) await onCorrupt(name, raw);
    const left = { ...(value ?? {}) };
    const have = new Set(await kv.getAllKeys());
    // Book by book, so the storage never has to hold everything twice, and stopping halfway loses nothing.
    for (const hash of Object.keys(left)) {
      if (left[hash] && !have.has(keyOf(hash))) await kv.setItem(keyOf(hash), JSON.stringify(left[hash]));
      delete left[hash];
      if (Object.keys(left).length) await kv.setItem(name, JSON.stringify(left));
    }
    await kv.removeItem(name);
  }
  /** Everything waits for this, so a removed book can't come back out of the old map. A failure is tried again. */
  const ready = () => (splitting ??= takeApart().catch((e) => { splitting = null; throw e; }));

  async function parse(key: string, raw: string | null): Promise<T | null> {
    const { value, corrupt } = parseStored<T | null>(raw, null);
    if (corrupt && raw) await onCorrupt(key, raw).catch(() => {});
    return value;
  }

  return {
    async get(hash: string): Promise<T | null> {
      await ready();
      return parse(keyOf(hash), await kv.getItem(keyOf(hash)));
    },
    async all(): Promise<Record<string, T>> {
      await ready();
      const keys = (await kv.getAllKeys()).filter((k) => k.startsWith(`${name}:`));
      const out: Record<string, T> = {};
      for (const [key, raw] of keys.length ? await kv.multiGet(keys) : []) {
        const value = await parse(key, raw);
        if (value) out[key.slice(name.length + 1)] = value;
      }
      return out;
    },
    async set(hash: string, value: T): Promise<void> {
      await ready();
      await kv.setItem(keyOf(hash), JSON.stringify(value));
    },
    async remove(hash: string): Promise<void> {
      await ready();
      await kv.removeItem(keyOf(hash));
    },
  };
}

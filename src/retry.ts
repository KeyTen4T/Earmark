// Pure: no react-native or expo imports, so the Node test runner can exercise it.

/** Runs `fn`, and again after each delay while it fails. Rejects with the last failure. */
export async function withRetries<T>(fn: () => Promise<T>, delays: readonly number[] = [300, 1200]): Promise<T> {
  for (let i = 0; ; i++) {
    try { return await fn(); } catch (e) {
      if (i >= delays.length) throw e;
      await new Promise((done) => setTimeout(done, delays[i]));
    }
  }
}

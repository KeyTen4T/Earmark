// Says so when the place in a book can't be written (a full device, a broken store), without repeating itself on every
// save. Pure: no react-native or expo imports, so the Node test runner can exercise it.

/** How long after one warning the next may come, while saving keeps failing. */
export const WARN_AGAIN_MS = 5 * 60_000;

export type SaveWatch = {
  /** A save went through. */
  saved(): void;
  /** A save failed. `visible`: the app is on screen; if not, the warning waits until it is. */
  failed(visible: boolean): void;
  /** The app came back on screen. */
  shown(): void;
};

export function createSaveWatch(warn: () => void, now: () => number = Date.now): SaveWatch {
  let failing = false;
  let warnedAt = -Infinity;
  const tell = () => {
    if (!failing || now() - warnedAt < WARN_AGAIN_MS) return;
    warnedAt = now();
    warn();
  };
  return {
    saved() { failing = false; },
    failed(visible) { failing = true; if (visible) tell(); },
    shown: tell,
  };
}

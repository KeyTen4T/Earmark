// A tiny subscribe API so the player can pick up a fresh partial as a build writes one (the desktop
// tool's `partial` event, or the server poller), without reopening. Pure: no react-native/expo
// imports, so it runs under the Node test runner too.

import type { ReadalongRecord } from './anchors';

type Listener = (hash: string, record: ReadalongRecord) => void;
const listeners = new Set<Listener>();

/** Subscribe to new partial records; returns an unsubscribe function. */
export function onPartial(listener: Listener): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Tell subscribers a fresh partial arrived for a book. */
export function notifyPartial(hash: string, record: ReadalongRecord): void {
  for (const l of listeners) l(hash, record);
}

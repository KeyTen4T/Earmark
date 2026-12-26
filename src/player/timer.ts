// A timer that still fires while the phone is locked.
import { nativeWait } from '../surround';

/**
 * Runs `fn` once after `ms`; returns a cancel. React Native freezes `setTimeout` while the app is in the background on
 * Android, and a stream that failed sends no more reports to hang the work on, so a native wait runs beside it.
 */
export function startTimer(fn: () => void, ms: number): () => void {
  let over = false;
  const fire = () => { if (over) return; over = true; clearTimeout(timer); fn(); };
  const timer = setTimeout(fire, ms);
  nativeWait(ms)?.then(fire, () => {}); // without it the plain timer is all there is
  return () => { over = true; clearTimeout(timer); };
}

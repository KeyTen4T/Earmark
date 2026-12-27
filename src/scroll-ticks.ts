// When a shelf swiped sideways gives a tick: once for each cover that goes by under the finger, never in the glide after it lets go.
// Pure, so it can be tested; `src/components/ShelfScroll.tsx` feeds it.

/** At most one tick in this many milliseconds: a fast drag must not blur into a hum. */
export const TICK_GAP_MS = 60;
/** How far, in covers, past the last one felt before the next counts. Over a half, so a finger resting between two doesn't chatter. */
const PAST = 0.6;

export function scrollTicks() {
  let held = false;
  let at = 0;
  let last = -Infinity;
  return {
    /** The finger took hold with the shelf at `x`. */
    hold(x: number, step: number) { held = true; at = Math.round(x / step); },
    letGo() { held = false; },
    /** The shelf is at `x` now: true when this is worth a tick. */
    move(x: number, step: number, now: number): boolean {
      if (!held || !(step > 0) || Math.abs(x / step - at) < PAST) return false;
      at = Math.round(x / step);
      if (now - last < TICK_GAP_MS) return false;
      last = now;
      return true;
    },
  };
}

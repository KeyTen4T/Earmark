// When a shelf swiped sideways gives a tick: once for each cover that goes by under the finger, never in the glide after it lets go.
// A fast drag may blur into a slight hum: the user likes that, as each tick is so faint.
// Pure, so it can be tested; `src/components/ShelfScroll.tsx` feeds it.

/** How far, in covers, past the last one felt before the next counts. Over a half, so a finger resting between two doesn't chatter. */
const PAST = 0.6;

export function scrollTicks() {
  let held = false;
  let at = 0;
  return {
    /** The finger took hold with the shelf at `x`. */
    hold(x: number, step: number) { held = true; at = Math.round(x / step); },
    letGo() { held = false; },
    /** The shelf is at `x` now: true when this is worth a tick. */
    move(x: number, step: number): boolean {
      if (!held || !(step > 0) || Math.abs(x / step - at) < PAST) return false;
      at = Math.round(x / step);
      return true;
    },
  };
}

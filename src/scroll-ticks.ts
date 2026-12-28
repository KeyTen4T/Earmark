// When a shelf swiped sideways gives a tick: once for each cover that goes by, under the finger and in the glide after a flick.
// A fast drag may blur into a slight hum: the user likes that, as each tick is so faint.
// The seek bar's are here too. Pure, so it can be tested; `src/components/ShelfScroll.tsx` and `Scrubber.tsx` feed it.

/** How far, in covers, past the last one felt before the next counts. Over a half, so a finger resting between two doesn't chatter. */
const PAST = 0.6;

export function scrollTicks() {
  let touched = false;
  let at = 0;
  return {
    /** The finger took hold with the shelf at `x`. */
    hold(x: number, step: number) { touched = true; at = Math.round(x / step); },
    /** The shelf is at `x` now: true when this is worth a tick. */
    move(x: number, step: number): boolean {
      if (!touched || !(step > 0) || Math.abs(x / step - at) < PAST) return false;
      at = Math.round(x / step);
      return true;
    },
  };
}

/** Notches along the seek bar, felt very faintly while it is dragged. */
const NOTCHES = 20;

/**
 * What a drag along the seek bar feels like, in fractions of the bar: 'brush' for a notch going by, 'tick' for something
 * worth stopping at: either end, or `mark`, the spot a jump came from.
 */
export function scrubTicks() {
  const notches = scrollTicks();
  let last = 0;
  return {
    hold(f: number) { last = f; notches.hold(f, 1 / NOTCHES); },
    move(f: number, mark?: number | null): 'tick' | 'brush' | null {
      const from = last;
      last = f;
      const notch = notches.move(f, 1 / NOTCHES); // always asked, so it keeps up
      if (f === from) return null;
      const passed = mark != null && (from < mark ? f >= mark : from > mark && f <= mark);
      if (f <= 0 || f >= 1 || passed) return 'tick';
      return notch ? 'brush' : null;
    },
  };
}

// Pulling the player down to close it. Pure.

/** A finger's move that means "pull the page down": clearly downwards, not a wobbly tap or a sideways stroke. */
export const isPullDown = (dx: number, dy: number): boolean => dy > 8 && dy > Math.abs(dx) * 1.5;

/**
 * Whether letting go here closes the player: only once it is pulled down by this share of the screen, however fast the
 * finger was (a quick short flick closed it by accident), and not when thrown back up.
 */
export const PULL_SHARE = 1 / 3.5;
export const closesPlayer = (dy: number, vy: number, height: number): boolean => dy >= height * PULL_SHARE && vy > -0.5;

export type Spot = { x: number; y: number; size: number };

/** The centre of a square view laid out at `x`, `y`; null when it has no size. */
export const spotAt = (x: number, y: number, w: number): Spot | null => (w > 0 ? { x: x + w / 2, y: y + w / 2, size: w } : null);

/** How a square cover has to move (centre to centre) and shrink to land on another; null when either is unknown. */
export function flight(from: Spot | null, to: Spot | null): { x: number; y: number; scale: number } | null {
  if (!from || !to || !(from.size > 0) || !(to.size > 0)) return null;
  return { x: to.x - from.x, y: to.y - from.y, scale: to.size / from.size };
}

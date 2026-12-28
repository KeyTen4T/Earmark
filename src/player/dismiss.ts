// Pulling the player down to close it. Pure.

/** A finger's move that means "pull the page down": clearly downwards, not a wobbly tap or a sideways stroke. */
export const isPullDown = (dx: number, dy: number): boolean => dy > 8 && dy > Math.abs(dx) * 1.5;

/** Whether letting go here closes the player: pulled far enough, or flicked, and not on the way back up. */
export const closesPlayer = (dy: number, vy: number, height: number): boolean =>
  vy > -0.2 && (dy > Math.min(180, height * 0.22) || (vy > 0.7 && dy > 24));

export type Spot = { x: number; y: number; size: number };

/** How a square cover has to move (centre to centre) and shrink to land on another; null when either is unknown. */
export function flight(from: Spot | null, to: Spot | null): { x: number; y: number; scale: number } | null {
  if (!from || !to || !(from.size > 0) || !(to.size > 0)) return null;
  return { x: to.x - from.x, y: to.y - from.y, scale: to.size / from.size };
}

// Pure seek-step maths for the touch scrubber's accessibility actions. No React Native imports,
// so it runs under the plain Node test runner (test/scrub.test.ts).

/** Move a position inside a stretch by one step, kept within [0, duration]. */
export function scrubStep(position: number, duration: number, step: number, direction: 1 | -1): number {
  const dur = Number.isFinite(duration) && duration > 0 ? duration : 0;
  const pos = Number.isFinite(position) ? position : 0;
  const by = Number.isFinite(step) ? step : 15;
  return Math.max(0, Math.min(dur, pos + direction * by));
}

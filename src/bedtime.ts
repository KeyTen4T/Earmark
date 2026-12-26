// Bedtime mode: how the sleep timer fades out, and the spots it offers afterwards to someone who fell asleep
// listening. Pure, so the Node test runner covers it (test/bedtime.test.ts); the player keeps the state.

/** The fade before a timed stop. */
export const FADE_SECONDS = 30;
/** Shorter at the end of a chapter, whose last lines someone awake still wants to hear. */
export const CHAPTER_FADE_SECONDS = 10;
/** "15 more minutes". */
export const MORE_MINUTES = 15;

/** Spots closer together than this many seconds of listening are one spot. */
const SAME_SPOT = 60;
/** With less than this between the last touch and the stop, a spot halfway is no help. */
const HALFWAY_FROM = 4 * 60;
/** Spots start a little early, to pick up the thread. */
export const SPOT_LEAD = 5;
export const STOP_LEAD = 20;
/** Someone this far past the stop, or this long after choosing a spot, has found the thread. */
const PAST_STOP = 5 * 60;
const PICKED_MS = 10 * 60_000;
const SAMPLE_EVERY = 30;
const SAMPLES_MAX = 240;

export type Sleep = { kind: 'minutes'; endsAt: number } | { kind: 'chapter' } | null;

/** Real seconds until the sleep timer stops the book; null when there is none, or it is not known yet. */
export function sleepLeft(sleep: Sleep, now: number, chapter: { position: number; end: number; rate: number }): number | null {
  if (!sleep) return null;
  if (sleep.kind === 'minutes') return (sleep.endsAt - now) / 1000;
  if (!(chapter.end > 0)) return null;
  return Math.max(0, chapter.end - chapter.position) / (chapter.rate > 0 ? chapter.rate : 1);
}

const fadeLength = (sleep: Sleep) => (sleep?.kind === 'chapter' ? CHAPTER_FADE_SECONDS : FADE_SECONDS);

export const isFading = (sleep: Sleep, left: number | null, on: boolean): boolean =>
  !!sleep && on && left !== null && left <= fadeLength(sleep);

/** 0 to 1. Squared, because loudness is heard that way: a straight line seems to drop only at the very end. */
export function fadeVolume(sleep: Sleep, left: number | null, on: boolean): number {
  if (!isFading(sleep, left, on)) return 1;
  const f = Math.max(0, Math.min(1, left! / fadeLength(sleep)));
  return f * f;
}

/** A moment of listening. `heard` counts the seconds of book played so far, over any number of files. */
export type Moment = { bookId: number; index: number; position: number; seekBase: number | null; at: number; heard: number };

/** What is remembered while a sleep timer runs. */
export type Night = { set: Moment; touch: Moment; trail: Moment[] };

export const startNight = (m: Moment): Night => ({ set: m, touch: m, trail: [m] });
export const touchNight = (n: Night, m: Moment): Night => ({ ...n, touch: m });

/** Keeps a moment every half minute; a long night is thinned out rather than cut short. */
export function sampleNight(n: Night, m: Moment): Night {
  const last = n.trail[n.trail.length - 1];
  if (last && last.bookId === m.bookId && m.heard - last.heard < SAMPLE_EVERY) return n;
  const trail = n.trail.length >= SAMPLES_MAX ? n.trail.filter((_, i) => i % 2 === 0) : n.trail;
  return { ...n, trail: [...trail, m] };
}

export type SpotKind = 'set' | 'touch' | 'half' | 'stop';
export type Spot = { kind: SpotKind; index: number; position: number; seekBase: number | null; at: number; /** Seconds of book heard after it. */ back: number };
/**
 * `ended`: the book itself ran out before the timer did. `pickedAt`: when a spot was last chosen. `onward`: the timer
 * stopped at the end of a file, so the player waits at the start of the next one, past the stop.
 */
export type Bedtime = { bookId: number; stoppedAt: number; ended?: boolean; onward?: boolean; pickedAt?: number; spots: Spot[] };

/** The spots to offer, earliest first; null when there is nowhere to go back to. */
export function endNight(n: Night, stop: Moment, ended = false, onward = false): Bedtime | null {
  // A spot later in the book than the stop is one the listener has since gone back from.
  const before = (m: Moment) => m.bookId === stop.bookId && stop.heard - m.heard >= SAME_SPOT
    && (m.index < stop.index || (m.index === stop.index && m.position < stop.position));
  const spot = (kind: SpotKind, m: Moment): Spot =>
    ({ kind, index: m.index, position: m.position, seekBase: m.seekBase, at: m.at, back: Math.max(0, stop.heard - m.heard) });
  const spots: Spot[] = [];
  if (before(n.set)) spots.push(spot('set', n.set));
  if (before(n.touch) && (!spots.length || n.touch.heard - n.set.heard >= SAME_SPOT)) spots.push(spot('touch', n.touch));
  if (stop.heard - n.touch.heard >= HALFWAY_FROM) {
    const middle = (n.touch.heard + stop.heard) / 2;
    const near = n.trail.filter((m) => before(m) && m.heard > n.touch.heard)
      .reduce<Moment | null>((a, m) => (!a || Math.abs(m.heard - middle) < Math.abs(a.heard - middle) ? m : a), null);
    if (near) spots.push(spot('half', near));
  }
  if (!spots.length) return null;
  return { bookId: stop.bookId, stoppedAt: stop.at, ...(ended ? { ended } : {}), ...(onward ? { onward } : {}), spots: [...spots, spot('stop', stop)] };
}

/** Whether the player should still offer the spots. */
export function offerBedtime(b: Bedtime | null, now: { bookId?: number; index: number; position: number; at: number }): boolean {
  if (!b || now.bookId !== b.bookId) return false;
  if (b.pickedAt !== undefined && now.at - b.pickedAt > PICKED_MS) return false;
  const stop = b.spots[b.spots.length - 1];
  if (b.onward && now.index === stop.index + 1) return now.position <= PAST_STOP;
  return now.index < stop.index || (now.index === stop.index && now.position <= stop.position + PAST_STOP);
}

export const spotStart = (s: Pick<Spot, 'kind'>, position: number) => Math.max(0, position - (s.kind === 'stop' ? STOP_LEAD : SPOT_LEAD));

export function spotLabel(kind: SpotKind, ended = false): string {
  if (kind === 'set') return 'You set the timer';
  if (kind === 'touch') return 'You last touched the app';
  if (kind === 'half') return 'Halfway from there';
  return ended ? 'The end of the book' : 'Where it stopped';
}

const KINDS: readonly unknown[] = ['set', 'touch', 'half', 'stop'];
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** A stored record, or null when any of it is not what it should be. */
export function parseBedtime(raw: unknown): Bedtime | null {
  const r = raw as Bedtime | null;
  if (!r || typeof r !== 'object' || !num(r.bookId) || !num(r.stoppedAt) || !Array.isArray(r.spots) || r.spots.length < 2) return null;
  const good = r.spots.every((s) => s && KINDS.includes(s.kind) && num(s.index) && num(s.position) && num(s.at) && num(s.back)
    && (s.seekBase === null || num(s.seekBase)));
  if (!good || r.spots[r.spots.length - 1].kind !== 'stop') return null;
  return { bookId: r.bookId, stoppedAt: r.stoppedAt, spots: r.spots, ...(r.ended ? { ended: true } : {}), ...(r.onward ? { onward: true } : {}), ...(num(r.pickedAt) ? { pickedAt: r.pickedAt } : {}) };
}

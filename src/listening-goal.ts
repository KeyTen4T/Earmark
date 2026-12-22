// One weekly listening goal: whole hours of real listening, Monday to Sunday, added up over every
// device. Free of react-native/expo imports, so the Node test runner covers it.
//
// It counts wall-clock time, not book time, so a faster playback speed does not fill it sooner, and
// the estimate of listening from before tracking (book time only) never counts towards it.

import { formatListening, scanWeek, type ListeningLog } from './listening-log';

/** Hours a week, stamped for last-write-wins. 0 is "no goal": with a stamp, a goal that was removed. */
export type ListeningGoal = { value: number; updated: number };

export const NO_GOAL: ListeningGoal = { value: 0, updated: 0 };
/** What "Set a weekly goal" starts from. */
export const DEFAULT_GOAL_HOURS = 3;
export const MAX_GOAL_HOURS = 60;

/** A goal as whole hours from 1 to the maximum, or 0 for none. */
export function goalHours(x: unknown): number {
  if (typeof x !== 'number' || !Number.isFinite(x) || x <= 0) return 0;
  return Math.min(MAX_GOAL_HOURS, Math.max(1, Math.round(x)));
}

/** Reads the synced document or a stored value; anything malformed is "never set". */
export function parseGoal(raw: unknown): ListeningGoal {
  const r = raw as Partial<ListeningGoal> | null | undefined;
  if (!r || typeof r !== 'object' || typeof r.value !== 'number' || !Number.isFinite(r.value)) return { ...NO_GOAL };
  const updated = typeof r.updated === 'number' && Number.isFinite(r.updated) && r.updated > 0 ? r.updated : 0;
  return { value: goalHours(r.value), updated };
}

/** The later change wins; at the same moment, the higher goal, so both devices pick the same one. */
export function newerGoal(a: ListeningGoal, b: ListeningGoal): ListeningGoal {
  if (a.updated !== b.updated) return a.updated > b.updated ? a : b;
  return a.value >= b.value ? a : b;
}

export type GoalProgress = {
  hours: number;
  /** Seconds listened this week. */
  done: number;
  /** 0 to 1. */
  fraction: number;
  met: boolean;
  /** "1 h 20 min of 3 h". */
  text: string;
  /** What is left, or that it is done. */
  detail: string;
};

/** This week's progress, or null when there is no goal. */
export function goalProgress(log: ListeningLog, hours: number, now: number): GoalProgress | null {
  const goal = goalHours(hours);
  if (!goal) return null;
  const target = goal * 3600;
  const done = scanWeek(log, now);
  const met = done >= target;
  // Whole minutes rounded down, so it never reads as reached a moment before it is.
  const shown = formatListening(Math.floor(done / 60) * 60);
  // Today counts as a day that is left: Monday has 7, Sunday 1.
  const daysLeft = 7 - ((new Date(now).getDay() + 6) % 7);
  const leftMin = Math.ceil((target - done) / 60);
  const left = formatListening(leftMin * 60);
  const detail = met
    ? 'Goal reached. Anything more this week is a bonus.'
    : daysLeft === 1
      ? `${left} to go, and today is the last day`
      : `${left} to go, about ${formatListening(Math.ceil(leftMin / daysLeft) * 60)} a day until Sunday`;
  return { hours: goal, done, fraction: Math.min(1, done / target), met, text: `${shown} of ${goal} h`, detail };
}

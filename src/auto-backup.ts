// When an automatic backup is due and which old ones are kept. Pure: src/auto-backup-io.ts does the saving.

export type AutoBackup = {
  on: boolean;
  /** When it was turned on, ms. */
  since: number;
  /** Android: the folder that was picked. The desktop app has a fixed one. */
  folder?: string;
  /** What this device saved and still keeps. Nothing else in the folder is ever touched. */
  files: { day: string; uri: string }[];
  /** The last good one, ms. */
  at?: number;
  error?: string;
};

export const OFF: AutoBackup = { on: false, since: 0, files: [] };
export const DAILY = 7, MONTHLY = 3;
const QUIET_MS = 3 * 86_400_000;

export const dayOf = (ms: number): string => {
  const d = new Date(ms), p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

/** Stored text can be anything; a broken record is as good as none, except that it must not claim to be on. */
export function parseAutoBackup(v: any): AutoBackup {
  if (!v || typeof v !== 'object' || v.on !== true) return OFF;
  const files = (Array.isArray(v.files) ? v.files : []).filter((f: any) => /^\d{4}-\d\d-\d\d$/.test(f?.day) && typeof f.uri === 'string');
  return {
    on: true, since: Number(v.since) || 0, files,
    ...(typeof v.folder === 'string' ? { folder: v.folder } : {}), ...(Number(v.at) > 0 ? { at: Number(v.at) } : {}), ...(typeof v.error === 'string' ? { error: v.error } : {}),
  };
}

export const backupDue = (s: AutoBackup, now: number): boolean => s.on && !s.files.some((f) => f.day === dayOf(now));

/** The days to keep: the newest week of backups, and the newest of each of the three months before those. */
export function keptDays(days: string[]): Set<string> {
  const newest = [...new Set(days)].sort().reverse();
  const kept = new Set(newest.slice(0, DAILY));
  const months = new Set<string>();
  for (const day of newest.slice(DAILY)) {
    const month = day.slice(0, 7);
    if (months.has(month) || months.size >= MONTHLY) continue;
    months.add(month);
    kept.add(day);
  }
  return kept;
}

/** True once backups have failed for days on end: one bad evening offline is nothing to interrupt anyone for. */
export const backupsStopped = (s: AutoBackup, now: number): boolean => s.on && !!s.error && now - (s.at ?? s.since) > QUIET_MS;

// A backup file a day, in a folder outside the app, so that it outlives the app and its data. The desktop app writes to
// Documents/Earmark backups (desktop/backups.js), Android to a folder the user picks once.
import * as LegacyFS from 'expo-file-system/legacy';
import { Platform } from 'react-native';
import { backupDue, dayOf, keptDays, OFF, type AutoBackup } from './auto-backup';
import { makeBackupFile } from './backup-io';
import { isTV } from './layout';
import { loadAutoBackup, saveAutoBackup } from './storage';
import { isLibraryKnown } from './sync';

type Bridge = { save(day: string, text: string): Promise<string>; remove(day: string): Promise<void> };
const desktop = (): Bridge | null => (globalThis as any).earmarkDesktop?.backup ?? null;
const SAF = LegacyFS.StorageAccessFramework;

/** A TV has no folder picker, and a plain browser no folder. */
export const canAutoBackup = (): boolean => (Platform.OS === 'web' ? !!desktop() : !isTV);

let state: AutoBackup = OFF;
const watchers = new Set<(s: AutoBackup) => void>();
export const getAutoBackup = (): AutoBackup => state;
export const onAutoBackup = (f: (s: AutoBackup) => void) => { watchers.add(f); return () => { watchers.delete(f); }; };
async function store(next: AutoBackup) {
  state = next;
  watchers.forEach((f) => f(next));
  await saveAutoBackup(next);
}

// One thing at a time: turning it off must not be undone by a backup that was being written.
let last: Promise<unknown> = Promise.resolve();
const inTurn = <T,>(work: () => Promise<T>): Promise<T> => {
  const mine = last.then(work, work);
  last = mine.catch(() => {});
  return mine;
};
const loaded = loadAutoBackup().then((s) => { state = s; watchers.forEach((f) => f(s)); });

async function write(folder: string | undefined, day: string, text: string): Promise<string> {
  const bridge = desktop();
  if (bridge) return bridge.save(day, text);
  if (!folder) throw new Error('No folder is picked');
  const uri = await SAF.createFileAsync(folder, `earmark-auto-${day}`, 'application/json');
  try {
    await SAF.writeAsStringAsync(uri, text);
    if ((await SAF.readAsStringAsync(uri)) !== text) throw new Error('The backup file came out incomplete');
  } catch (e) {
    await SAF.deleteAsync(uri).catch(() => {}); // half a file is no backup
    throw e;
  }
  return uri;
}
const erase = (f: { day: string; uri: string }) => (desktop() ? desktop()!.remove(f.day) : SAF.deleteAsync(f.uri));

async function backUp(from: AutoBackup): Promise<AutoBackup> {
  const day = dayOf(Date.now());
  const uri = await write(from.folder, day, JSON.stringify(await makeBackupFile()));
  const files = [...from.files.filter((f) => f.day !== day), { day, uri }];
  const kept = keptDays(files.map((f) => f.day));
  const { error: _, ...rest } = from;
  // The new one counts before an old one goes.
  await store({ ...rest, at: Date.now(), files: files.filter((f) => kept.has(f.day)) });
  for (const f of files) if (!kept.has(f.day)) await erase(f).catch(() => {}); // at worst one file too many stays
  return state;
}

/** Makes today's backup if there is none yet. Never throws: what went wrong is kept in the state, for Settings. */
export async function runAutoBackup(): Promise<AutoBackup> {
  await loaded.catch(() => {});
  return inTurn(async () => {
    if (!backupDue(state, Date.now())) return state;
    if (!isLibraryKnown()) {
      // Usually only offline for now. Said all the same: days of it is a backup that has stopped.
      const error = 'Your library couldn’t be loaded, so no backup was made';
      if (state.error !== error) await store({ ...state, error }).catch(() => {});
      return state;
    }
    try { return await backUp(state); } catch (e: any) {
      await store({ ...state, error: e?.message ?? 'The backup could not be saved' }).catch(() => {});
      return state;
    }
  });
}

/** Turns it on and makes the first backup at once, so a folder that doesn't work is found out here. False: no folder was picked. */
export async function startAutoBackup(): Promise<boolean> {
  let folder: string | undefined;
  if (Platform.OS !== 'web') {
    const picked = await SAF.requestDirectoryPermissionsAsync();
    if (!picked.granted) return false;
    folder = picked.directoryUri;
  }
  await inTurn(() => backUp({ on: true, since: Date.now(), files: [], ...(folder ? { folder } : {}) }));
  return true;
}

/** Stops making them. The files that are there stay. */
export const stopAutoBackup = () => inTurn(() => store(OFF));

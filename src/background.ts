// What the app asks of Android for work that goes on without it being open: keeping downloads alive with a notification,
// checking on books being prepared, and the notifications that something is ready. All of it is in the app's own module
// (EarmarkJob.kt); web, desktop and a build without the module do nothing here.
import { requireOptionalNativeModule } from 'expo';
import { AppState, PermissionsAndroid, Platform } from 'react-native';
import { isTV } from './layout';
import { loadAskedToNotify, saveAskedToNotify } from './storage';

/** The names Android starts the app's JavaScript by, registered in index.js. */
export const DOWNLOADS_TASK = 'EarmarkDownloads';
export const READY_TASK = 'EarmarkReady';

type BackgroundModule = {
  downloadsKeep?(any: boolean, active: boolean): void;
  downloadsNote?(title: string, text: string, percent: number): void;
  downloadsDone?(): void;
  readyCheckIn?(ms: number): void;
  notify?(key: string, title: string, text: string): void;
  canNotify?(): boolean;
  syncFile?(uri: string): Promise<number>;
};

let native: BackgroundModule | null = null;
try { native = requireOptionalNativeModule<BackgroundModule>('EarmarkSurround'); } catch { native = null; }

const attempt = (fn: () => void) => { try { fn(); } catch (e) { console.warn('Background work:', e); } };

/** Keeps the app running while something downloads (`active`), or has it started again once there is a network for it. */
export const downloadsKeep = (any: boolean, active: boolean) => attempt(() => native?.downloadsKeep?.(any, active));
export const downloadsNote = (title: string, text: string, percent: number) => attempt(() => native?.downloadsNote?.(title, text, percent));
export const downloadsDone = () => attempt(() => native?.downloadsDone?.());

/** Asks to be started in about this long to look at the books being prepared; null stops asking. Android may be late. */
export const readyCheckIn = (ms: number | null) => attempt(() => native?.readyCheckIn?.(ms ?? 0));

/** A notification of its own. Another with the same key replaces it. */
export const notify = (key: string, title: string, text: string) => attempt(() => native?.notify?.(key, title, text));

/** False when the listener has turned the app's notifications off, or was never asked. */
export function canNotify(): boolean {
  try { return native?.canNotify?.() ?? true; } catch { return true; }
}

/** Whether the listener is looking at the app, so a message inside it is enough. */
export const appOpen = (): boolean => AppState.currentState === 'active';

/** Makes sure everything written to a file is on the disk, not only on its way, and answers how much that is. */
export async function syncFile(uri: string): Promise<number> {
  return (await native?.syncFile?.(uri)) ?? 0;
}

/** Asks once whether notifications may be shown, when there is first something to notify about. Android 13 and later. */
export async function askToNotify(): Promise<void> {
  if (Platform.OS !== 'android' || Number(Platform.Version) < 33 || isTV || canNotify()) return;
  if (await loadAskedToNotify()) return;
  await saveAskedToNotify();
  await PermissionsAndroid.request('android.permission.POST_NOTIFICATIONS').catch(() => {});
}

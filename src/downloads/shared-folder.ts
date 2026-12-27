// The folder downloads live in on Android: Android/media/<app>, which a file manager, a computer over USB and other
// players can open too, so a book need not be kept twice. The app has plain files there without any permission, but
// expo-file-system only creates files inside the app's own storage, so creating, renaming and copying are done by the
// app's own module; reading, writing and deleting what exists works as anywhere. Null where there is no such folder
// (web, desktop, a build without the module): downloads then stay in the app's own storage.
import { requireOptionalNativeModule } from 'expo';
import { File } from 'expo-file-system';

type SharedModule = {
  sharedFolder?(): string | null;
  sharedBegin?(uri: string): boolean;
  sharedMove?(from: string, to: string): boolean;
  sharedCopy?(from: string, to: string): Promise<number>;
};

let native: SharedModule | null = null;
try { native = requireOptionalNativeModule<SharedModule>('EarmarkSurround'); } catch { native = null; }

let root: string | null = null;

/** The folder's address, or null when there is none now. Asked again until there is one: it can be late after a start. */
export function sharedRoot(): string | null {
  try { root ??= native?.sharedFolder?.() ?? null; } catch { /* asked again next time */ }
  return root;
}

/** Makes an empty file, and the folders above it, for something else to write into. */
export function beginShared(file: File): void {
  if (!native?.sharedBegin?.(file.uri)) throw new Error('Couldn’t write to Earmark’s folder');
}

/** Renames within the folder, replacing what was there. */
export function moveShared(from: File, to: File): void {
  if (!native?.sharedMove?.(from.uri, to.uri)) throw new Error('Couldn’t write to Earmark’s folder');
}

/** Copies a file in and answers its size once everything is on the disk. */
export async function copyToShared(from: File, to: File): Promise<number> {
  if (!native?.sharedCopy) throw new Error('Couldn’t write to Earmark’s folder');
  return native.sharedCopy(from.uri, to.uri);
}

const NOTE = `These are the audiobooks downloaded in Earmark.

You can play or copy them with any app or computer.

- Uninstalling Earmark deletes this folder and every book in it. To keep a book, copy it somewhere else first.
- Earmark plays these very files. Moving, renaming, changing or deleting one breaks that book in Earmark until it is
  downloaded again.
- To remove a book, use "Remove download" in Earmark.
`;

let noted = false;
/** The warning, where someone about to move files sees it, and the mark that keeps books out of music apps. */
export function noteShared(): void {
  const at = sharedRoot();
  if (!at || noted) return;
  noted = true;
  for (const [name, text] of [['READ ME.txt', NOTE], ['.nomedia', '']]) {
    try {
      const file = new File(at, name);
      if (file.exists) continue;
      beginShared(file);
      if (text) file.write(text);
    } catch { /* only a note */ }
  }
}

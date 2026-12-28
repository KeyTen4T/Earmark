// Platform glue for backups and setup files: read the device into a file, save one, and apply one
// back. The shapes and all the merge/replace logic live in ./backup (pure). Nothing here touches
// secure storage: no key, token or secret is read or written.
import * as DocumentPicker from 'expo-document-picker';
import * as FS from 'expo-file-system';
import * as LegacyFS from 'expo-file-system/legacy';
import { Platform } from 'react-native';
import app from '../app.json';
import {
  buildBackup, buildSetup, mergeBackupData, mergeSetupData, parseImportFileText,
  type BackupData, type BackupFile, type ImportFile, type SetupData, type SetupFile,
} from './backup';
import { applyBackupSync, buildLocalDoc, isLibraryKnown } from './sync';
import {
  loadUserScrapers, saveUserScrapers, loadDisabled, saveDisabled,
  loadEbookSearchUrl, saveEbookSearchUrl, loadEbookServers, putEbookServer, loadReadalongServerUrl, saveReadalongServerUrl,
  loadFavNarrators, saveFavNarrators,
  loadReadElsewhere, saveReadElsewhere,
} from './storage';
import { loadHcLinks, saveHcLinks, type HcLink } from './hardcover';

export async function readText(uri: string): Promise<string> {
  const fs: any = FS;
  try {
    if (typeof fs.File === 'function') {
      const f = new fs.File(uri);
      const t = f.text();
      return typeof t === 'string' ? t : await t;
    }
  } catch { /* fall through */ }
  try {
    if (typeof fs.readAsStringAsync === 'function') return await fs.readAsStringAsync(uri);
  } catch { /* fall through */ }
  const res = await fetch(uri);
  return res.text();
}

/** Everything on this device that a backup covers. */
async function deviceData(): Promise<BackupData> {
  const [sync, sources, disabled, ebookSearchUrl, readalongServerUrl, hardcoverLinks, narrators, readElsewhere] = await Promise.all([
    buildLocalDoc(), loadUserScrapers(), loadDisabled(), loadEbookSearchUrl(), loadReadalongServerUrl(), loadHcLinks(), loadFavNarrators(), loadReadElsewhere(),
  ]);
  return { sync, sources, disabled, ebookSearchUrl, readalongServerUrl, hardcoverLinks, narrators, readElsewhere };
}

/** Throws, with a message to show, while a backup could not carry the listening progress. */
export function requireLibrary(): void {
  if (!isLibraryKnown()) throw new Error('Your library hasn’t loaded yet, so listening progress would be left out. Go online, refresh the Library and try again.');
}

export async function makeBackupFile(): Promise<BackupFile> {
  requireLibrary();
  return buildBackup(await deviceData(), app.expo.version);
}

async function setupData(): Promise<SetupData> {
  const [sources, disabled, ebookSearchUrl, ebookServers] = await Promise.all([
    loadUserScrapers(), loadDisabled(), loadEbookSearchUrl(), loadEbookServers(),
  ]);
  return { sources, disabled, ebookSearchUrl, ebookServers };
}

/** The small file Share my setup saves: the user's sources, the disabled ids and the EPUB servers. */
export async function makeSetupFile(): Promise<SetupFile> {
  return buildSetup(await setupData(), app.expo.version);
}

/** Opens the document picker and parses the chosen backup or setup file; null if the user cancelled. */
export async function pickImportFile(): Promise<ImportFile | null> {
  const res = await DocumentPicker.getDocumentAsync({ type: ['application/json', 'text/plain', '*/*'], multiple: false, copyToCacheDirectory: true });
  if (res.canceled || !res.assets?.length) return null;
  return parseImportFileText(await readText(res.assets[0].uri));
}

/**
 * Applies a backup to this device. Merge combines with what is here; Replace makes the file's data
 * the device's data, removing (tombstoning) anything the file did not carry. Returned so the caller
 * can refresh in-memory state.
 */
export async function applyBackupFile(file: BackupFile, mode: 'merge' | 'replace'): Promise<BackupData> {
  requireLibrary();
  const next = mode === 'replace'
    ? file.data
    : mergeBackupData(await deviceData(), file.data);
  await applyBackupSync(next.sync, mode);
  await saveUserScrapers(next.sources);
  await saveDisabled(next.disabled);
  await saveEbookSearchUrl(next.ebookSearchUrl);
  await saveReadalongServerUrl(next.readalongServerUrl);
  await saveHcLinks(next.hardcoverLinks as Record<string, HcLink>);
  await saveFavNarrators(next.narrators);
  await saveReadElsewhere(next.readElsewhere);
  return next;
}

/**
 * Applies a setup file: adds sources that are not already here, leaves existing sources and the
 * disabled list alone, and adds the EPUB servers that are not here. Returned so the caller can refresh in-memory state.
 */
export async function applySetupFile(file: SetupFile): Promise<SetupData> {
  const device = await setupData();
  const next = mergeSetupData(device, file.data);
  await saveUserScrapers(next.sources);
  await saveDisabled(next.disabled);
  for (const s of next.ebookServers.slice(device.ebookServers.length)) await putEbookServer(s);
  return next;
}

function stampNow(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/**
 * Saves a backup or a setup file. Web/desktop downloads a Blob through a temporary link (Electron's
 * setWindowOpenHandler only sees window.open, and will-navigate only fires for top-level
 * navigations, so neither swallows an <a download> click). Android uses the Storage Access
 * Framework directory picker and creates the file in the chosen folder.
 */
export async function exportBackupFile(file: ImportFile): Promise<'saved' | 'canceled'> {
  const json = JSON.stringify(file, null, 2);
  const name = `earmark-${file.kind === 'setup' ? 'setup' : 'backup'}-${stampNow()}`;
  if (Platform.OS === 'web') {
    const doc = (globalThis as any).document;
    const blob = new (globalThis as any).Blob([json], { type: 'application/json' });
    const url = (globalThis as any).URL.createObjectURL(blob);
    const a = doc.createElement('a');
    a.href = url;
    a.download = `${name}.json`;
    doc.body.appendChild(a);
    a.click();
    a.remove();
    (globalThis as any).setTimeout(() => (globalThis as any).URL.revokeObjectURL(url), 1000);
    return 'saved';
  }
  const dir = await LegacyFS.StorageAccessFramework.requestDirectoryPermissionsAsync();
  if (!dir.granted) return 'canceled';
  const uri = await LegacyFS.StorageAccessFramework.createFileAsync(dir.directoryUri, name, 'application/json');
  try {
    await LegacyFS.StorageAccessFramework.writeAsStringAsync(uri, json);
    if ((await LegacyFS.StorageAccessFramework.readAsStringAsync(uri)) !== json) throw new Error('The backup file came out incomplete');
  } catch (e) {
    await LegacyFS.StorageAccessFramework.deleteAsync(uri).catch(() => {}); // half a file is no backup
    throw e;
  }
  return 'saved';
}

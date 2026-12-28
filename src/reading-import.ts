// Platform glue for "Import reading history": open a Goodreads CSV through the document picker, and
// write the plan the pure ./reading-history module produced. The sheet itself lives in
// SettingsScreen; the decisions and parsing are pure and tested.
import * as DocumentPicker from 'expo-document-picker';
import { readText } from './backup-io';
import { parseGoodreadsExport } from './goodreads';
import { saveMetaMany, saveReadElsewhere, type BookMeta } from './storage';
import { shelfAfterImport, type ImportPlan, type ReadElsewhere } from './reading-history';

/** Opens the document picker for a Goodreads export; null when the user cancelled. Throws readably. */
export async function pickGoodreadsExport(): Promise<ReadElsewhere[] | null> {
  const res = await DocumentPicker.getDocumentAsync({
    type: ['text/csv', 'text/comma-separated-values', 'text/plain', '*/*'], multiple: false, copyToCacheDirectory: true,
  });
  if (res.canceled || !res.assets?.length) return null;
  return parseGoodreadsExport(await readText(res.assets[0].uri));
}

/**
 * Applies an import plan: blank ratings and finish dates onto matched finished library books (saved
 * like a rating tap, so they sync, but never over one given since the plan was made), then the shelf entries, answering the new shelf. Never touches progress.
 */
export async function applyReadingPlan(plan: ImportPlan): Promise<ReadElsewhere[]> {
  const fills: Record<string, BookMeta> = {};
  for (const f of plan.fills) {
    const patch: BookMeta = (fills[f.hash.toLowerCase()] ??= {});
    if (f.rating != null) patch.rating = f.rating;
    if (f.finishedAt != null) patch.finishedAt = f.finishedAt;
  }
  if (plan.fills.length) await saveMetaMany(fills, true);
  return saveReadElsewhere((now) => shelfAfterImport(plan, now));
}

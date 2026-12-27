import * as DocumentPicker from 'expo-document-picker';
import * as FS from 'expo-file-system';
import { validateScraper, ScraperDef } from './engine';
import { isProvider, providerToScraper } from './provider';
import { readRemoteFile } from './remote-file';
import { serverFromFile } from '../readalong/ebookSearch';
import type { EbookServer } from '../readalong/ebook-servers';

async function readText(uri: string): Promise<string> {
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

/** Accepts one scraper, an array of scrapers, { "scrapers": [...] }, or a provider.json search source. */
export function parseScrapers(text: string): ScraperDef[] {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch (e: any) { throw new Error(`Not valid JSON: ${e.message}`); }
  const list = Array.isArray(raw) ? raw : (raw as any)?.scrapers && Array.isArray((raw as any).scrapers) ? (raw as any).scrapers : [raw];
  return list.map((d: unknown) => {
    const def = validateScraper(isProvider(d) ? providerToScraper(d) : d);
    if (def.kind === 'ebook') throw new Error(`${def.name} searches for ebooks. Add it under EPUB servers instead.`);
    return def;
  });
}

/** Lets the user pick files, and reads them. Null when they picked none. */
async function pickTexts(): Promise<{ name: string; text: () => Promise<string> }[] | null> {
  const res = await DocumentPicker.getDocumentAsync({ type: ['application/json', 'text/plain', '*/*'], multiple: true, copyToCacheDirectory: true });
  if (res.canceled || !res.assets?.length) return null;
  return res.assets.map((a) => ({ name: a.name, text: () => readText(a.uri) }));
}

/** The same for EPUB servers: a source file of kind "ebook", or a preset. */
export async function pickEbookServerFiles(): Promise<{ servers: EbookServer[]; errors: string[] } | null> {
  const files = await pickTexts();
  if (!files) return null;
  const servers: EbookServer[] = [];
  const errors: string[] = [];
  for (const f of files) {
    try { servers.push(serverFromFile(await f.text())); }
    catch (e: any) { errors.push(`${f.name}: ${e.message}`); }
  }
  return { servers, errors };
}

export async function pickScraperFiles(): Promise<{ defs: ScraperDef[]; errors: string[] } | null> {
  const files = await pickTexts();
  if (!files) return null;
  const defs: ScraperDef[] = [];
  const errors: string[] = [];
  for (const f of files) {
    try { defs.push(...parseScrapers(await f.text())); }
    catch (e: any) { errors.push(`${f.name}: ${e.message}`); }
  }
  return { defs, errors };
}

export async function fetchScrapers(url: string) {
  return parseScrapers(await readRemoteFile(url));
}

export const EXAMPLE_SCRAPER = `{
  "id": "my-source",
  "name": "My Source",
  "icon": "🎧",
  "type": "json",
  "search": { "url": "https://example.com/api/search?q={query|urlencode}" },
  "results": {
    "path": "data.items",
    "fields": {
      "title": "{name|clean}",
      "author": "{author}",
      "cover": "{image}",
      "size": "{bytes|bytes}",
      "seeders": "{seeds}",
      "magnet": "{magnet}"
    }
  }
}`;

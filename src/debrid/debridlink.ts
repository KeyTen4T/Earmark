// Debrid-Link. Pure. Written from https://debrid-link.com/api_doc and never tried with a real account.
import { hashFromMagnet } from '../scrapers/bencode';
import type { TBFile } from '../torbox';
import { baseName, DebridError, idFromText, isoFromUnix, request, secondsLeft, type DebridService, type Listed } from './common';

const BASE = 'https://debrid-link.com/api/v2';
const WHO = 'Debrid-Link';
const PAGE = 500;

async function call(key: string, path: string, opts?: Parameters<typeof request>[3]): Promise<any> {
  const { status, json } = await request(WHO, `${BASE}${path}`, key, opts);
  const failed = json?.success === false || json?.result === 'KO' || !!json?.error || status >= 400;
  if (failed) {
    const code = String(json?.error ?? json?.ERR ?? '');
    if (status === 401 || /badToken|expired_token|invalid_token/i.test(code)) throw new DebridError(`Your ${WHO} API key was rejected.`, true, status);
    throw new DebridError(`${WHO}: ${json?.error_description || code || `error ${status}`}`, true, status);
  }
  return json?.value;
}

const STATES: Record<number, string> = { 0: 'paused', 1: 'queued', 2: 'checking', 4: 'downloading', 8: 'completed', 100: 'completed' };

export const debridlink: DebridService = {
  async verify(key) { await call(key, '/account/infos'); },

  async list(key) {
    const rows: any[] = [];
    for (let page = 0; page < 10; page++) {
      const part: any[] = (await call(key, '/seedbox/list', { query: [['page', String(page)], ['perPage', String(PAGE)]] })) ?? [];
      rows.push(...part);
      if (part.length < PAGE) break;
    }
    // A torrent of many files is listed as one zip; asked for by id, it names them all.
    const zips = rows.filter((r) => r.isZip).map((r) => String(r.id));
    const full = new Map<string, any>();
    for (let i = 0; i < zips.length; i += 100) {
      const part = await call(key, '/seedbox/list', { query: [['ids', zips.slice(i, i + 100).join(',')], ['perPage', '100']] });
      for (const r of part ?? []) full.set(String(r.id), r);
    }
    return rows.map((row): Listed => {
      const r = full.get(String(row.id)) ?? row;
      const percent = Number(r.percentDownload ?? r.downloadPercent) || 0;
      const done = percent >= 100 || r.status === 100;
      const size = Number(r.totalSize) || 0, speed = Number(r.rateDownload ?? r.downloadSpeed) || 0;
      const files: TBFile[] = (r.files ?? []).map((f: any) => ({
        id: idFromText(String(f.id)), name: `${r.name}/${f.name}`, short_name: baseName(String(f.name)), size: Number(f.length ?? f.size) || 0,
      }));
      return {
        native: String(r.id),
        torrent: {
          name: r.name || r.hashString, hash: String(r.hashString ?? '').toLowerCase(), size, created_at: isoFromUnix(r.addedDate ?? r.created),
          download_state: done ? 'completed' : r.status === 4 && !speed && r.peersConnected === 0 ? 'stalled' : STATES[r.status] ?? 'downloading',
          download_finished: done, download_present: done, progress: done ? 1 : percent / 100,
          download_speed: speed, eta: secondsLeft(size, percent / 100, speed), files: files.length ? files : null,
        },
      };
    }).filter((l) => l.torrent.hash);
  },

  async add(key, magnet) {
    const r = await call(key, '/seedbox/add', { form: [['torrentUrl', magnet]] });
    return { native: r?.id ? String(r.id) : undefined, hash: String(r?.hashString ?? hashFromMagnet(magnet) ?? '').toLowerCase(), name: r?.name };
  },

  async remove(key, native) { await call(key, `/seedbox/${encodeURIComponent(native)}/remove`, { method: 'DELETE' }); },
  async retry() { throw new DebridError(`${WHO} can’t retry a torrent. Add it again instead.`); },
  async cached() { return new Set(); }, // Debrid-Link no longer says

  // The links it lists run out, so a fresh one is asked for each time.
  async url(key, native, fileId) {
    const rows = (await call(key, '/seedbox/list', { query: [['ids', native], ['perPage', '20']] })) ?? [];
    const file = (rows.find((r: any) => String(r.id) === native)?.files ?? []).find((f: any) => idFromText(String(f.id)) === fileId);
    if (!file) throw new DebridError(`That file is no longer in your ${WHO}.`);
    if (!file.downloadUrl) throw new DebridError(`${WHO} gave no link for this file.`, true);
    return String(file.downloadUrl);
  },
};

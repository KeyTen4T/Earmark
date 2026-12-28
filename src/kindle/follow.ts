// Tells an e-reader what is being read out, as it happens (what: live.ts). Fed by the player's own status reports, which go on
// while the phone is locked. Whatever goes wrong here is kept to itself: it never touches playback or the ordinary sync.
import { Platform } from 'react-native';
import { readalongTime } from '../player/seekbase';
import type { SeekModel } from '../readalong/mp3seek';
import { startTimer } from '../player/timer';
import type { ReadalongRecord } from '../readalong/anchors';
import { loadKindleGist, loadReadalongEffective } from '../storage';
import { getSyncToken } from '../sync';
import { githubTime, writeFile } from '../sync/github';
import { loadText } from './index';
import { LIVE_FILE, liveFrom, middle, movedLive, mustTell, narrowAhead, textRetryMs, type Ahead, type Live, type Playing } from './live';

/** A change must have lasted this long: skipping on and on is told once. */
const SETTLE_MS = 400;
/** GitHub takes some 80 changes a minute and 500 an hour. */
const APART_MS = 2500;
const AFTER_TROUBLE_MS = 30_000;
/** The clocks are compared this many times, spread over a second, and again after a while. */
const COMPARE = 4;
const COMPARE_AGAIN_MS = 30 * 60_000;
/** How long a book without a read-along, or a device without an e-reader, is not looked at again. */
const LOOK_AGAIN_MS = 60_000;

export type Report = { hash: string; fileId: number; position: number; seekBase: number | null; rate: number; playing: boolean };

const model: SeekModel | null = Platform.OS === 'android' ? 'media3' : Platform.OS === 'web' ? 'ffmpeg' : null;
let latest: Playing | null = null;
let told: Live | null = null;
let known: { hash: string; gist: string; record: ReadalongRecord } | null = null;
let looked = { hash: '', at: 0 };
let looking = false;
let waiting: (() => void) | null = null;
let sending = false;
let notBefore = 0;
let ahead: Ahead | null = null;
/** The book whose text can't be loaded, and how often in a row that went wrong. */
let textless = { key: '', times: 0 };
let compared = 0;
let comparing: Promise<void> = Promise.resolve();

/** Every status report of the player, and null once the book is closed. Costs next to nothing without an e-reader. */
export function follow(report: Report | null): void {
  if (!report) {
    // Also when "playing" is still on its way: the pause follows it.
    if (latest && (told?.playing || sending)) { latest = { ...latest, playing: false, at: Date.now() }; plan(); } else latest = null;
    return;
  }
  if (known?.hash !== report.hash || Date.now() - looked.at > LOOK_AGAIN_MS) void look(report.hash);
  if (known?.hash !== report.hash) { latest = null; return; }
  const seek = known.record.files.find((f) => f.id === report.fileId)?.seek ?? null;
  const time = readalongTime(seek, model, report.seekBase, report.position);
  if (!Number.isFinite(time)) return;
  latest = { book: report.hash, file: report.fileId, time, at: Date.now(), rate: report.rate, playing: report.playing };
  if (mustTell(told, latest)) plan();
}

const textKey = (k: { hash: string; record: ReadalongRecord }) => `${k.hash}|${k.record.created}|${k.record.epub.paragraphsSha1}`;

/** Whether there is a reader to tell, and what this book is timed by. Looked up again now and then: both can change. */
async function look(hash: string): Promise<void> {
  if (looking || (looked.hash === hash && Date.now() - looked.at < LOOK_AGAIN_MS)) return;
  looking = true;
  try {
    const gist = getSyncToken() ? await loadKindleGist() : null;
    const record = gist ? await loadReadalongEffective(hash) : null;
    if (known?.gist !== gist || known?.record.created !== record?.created || known?.record.epub.paragraphsSha1 !== record?.epub.paragraphsSha1) told = null;
    known = gist && record ? { hash, gist, record } : null;
    if (known && textless.times && textless.key !== textKey(known)) { // another book, or a new read-along: no reason to wait
      textless = { key: '', times: 0 };
      notBefore = Math.min(notBefore, Date.now() + APART_MS);
      waiting?.();
      waiting = null;
    }
    const token = getSyncToken();
    if (known && token) void compareClocks(token); // so that it is known by the time something plays
  } catch { /* looked at again later */ } finally { looked = { hash, at: Date.now() }; looking = false; }
}

function plan(): void {
  if (waiting || sending) return;
  waiting = startTimer(() => { waiting = null; void send(); }, Math.max(SETTLE_MS, notBefore - Date.now()));
}

/** How far off this device's clock is. Without an answer it is trusted, as in a browser, which doesn't show GitHub's time. */
function compareClocks(token: string): Promise<void> {
  if (!compared || Math.abs(Date.now() - compared) >= COMPARE_AGAIN_MS) { compared = Date.now(); comparing = compare(token); }
  return comparing;
}
async function compare(token: string): Promise<void> {
  let range: Ahead | null = null;
  try {
    for (let i = 0; i < COMPARE; i++) {
      const sent = Date.now();
      const date = await githubTime(token);
      if (date === null) return;
      const got = Date.now();
      range = narrowAhead(range, date, sent, got);
      // The next one is asked where it tells most: when GitHub's second should be just about to change, halfway through what is unsure.
      const wait = 1000 - ((((got + middle(range)) % 1000) + 1000) % 1000) - (got - sent) / 2;
      if (i < COMPARE - 1) await new Promise<void>((r) => { startTimer(r, wait > 50 ? wait : wait + 1000); });
    }
  } catch { /* what is known so far has to do */ }
  if (range) ahead = range;
}

async function send(): Promise<void> {
  const token = getSyncToken(), book = known, now = latest;
  if (!token || !book || !now || now.book !== book.hash || !mustTell(told, now)) return; // back where it was, by now
  sending = true;
  notBefore = Date.now() + APART_MS;
  try {
    let live = movedLive(told, now);
    const clocks = compareClocks(token);
    if (!live) {
      const text = await loadText(book.hash, book.record).catch(() => null);
      if (!text) {
        const key = textKey(book);
        textless = { key, times: textless.key === key ? textless.times + 1 : 1 };
        notBefore = Date.now() + textRetryMs(textless.times);
        return;
      }
      textless = { key: '', times: 0 };
      const { places, wordToPara } = text;
      live = liveFrom(book.record, wordToPara, places, now);
    }
    if (!live) { notBefore = Date.now() + AFTER_TROUBLE_MS; return; } // music, or a part that isn't timed
    if (!ahead) await clocks;
    if (latest && latest.book === now.book && !mustTell(live, latest)) live = movedLive(live, latest) ?? live; // the last word, after the wait
    await writeFile(token, book.gist, LIVE_FILE, JSON.stringify({ ...live, at: live.at + middle(ahead) }));
    told = live;
  } catch { notBefore = Date.now() + AFTER_TROUBLE_MS; } finally {
    sending = false;
    if (latest && mustTell(told, latest)) plan(); // changed meanwhile, or to be tried again
  }
}

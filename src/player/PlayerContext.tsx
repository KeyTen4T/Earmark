import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';
import { createAudioPlayer, preload, setAudioModeAsync } from 'expo-audio';
import type { AudioPlayer } from 'expo-audio';
import { TBTorrent, TBFile, chapterList, chapterTitle } from '../torbox';
import { tidyChapterNames } from '../chapter-names';
import { chapterAt, chapterBounds, type EmbeddedChapter } from '../chapters/embedded';
import { fetchEmbeddedChapters } from '../chapters/fetch';
import { readLocalChapters } from '../chapters/local';
import { lookedLately, LOOKUP_RULES, lookupChapters, lookupNames, wantsLookup } from '../chapters/lookup';
import { loadProgress, saveProgress, saveMeta, fillMissingMeta, loadSettings, saveSettings, loadFileChapters, saveFileChapters, type FileChapters, loadDeviceId, flushListening, BookMeta, type Progress } from '../storage';
import { setSurroundEnabled } from '../surround';
import type { SurroundSetting } from '../settings';
import { displayAuthor, displayTitle, parsedDetails } from '../book-name';
import { syncProgress, getLink, syncFinished } from '../hardcover';
import { syncNow, syncAfterProgress, onSyncApplied, getSyncStatus } from '../sync';
import { follow } from '../kindle/follow';
import { bookSeries, finishedSeriesFile } from '../series-shelf';
import { MOVED_ON } from '../ending';
import { setEnding } from '../ending-source';
import { effectiveRange } from '../hardcover-math';
import { listeningAdvance, addListening, addListeningHour, localDay, type ListeningHours, type ListenAnchor, type ListeningLog } from '../listening-log';
import { decideRecovery, movedForward, nextRecovery, recoverySettled, STALL_MS, type PlaybackSnapshot } from './recovery';
import { startTimer } from './timer';
import { shouldPushUpdate, TICK_FIELDS } from './visibility';
import { detectJump, seekSettled } from './seekbase';
import { jumpOver, noteJump, type Jump } from './jump';
import { rewindFor, rewindPosition } from './rewind';
import { MORE_MINUTES, endNight, fadeVolume, isFading, sampleNight, sleepLeft, startNight, touchNight, type Moment, type Night, type Sleep } from '../bedtime';
import { setBedtime } from '../bedtime-source';
import { awayFrom, noteOpened, setAway } from '../away';
import { adoptSaved, spotAfterOpening, type AdoptInput } from './adopt';
import { localUriFor, markFileForRedownload, noteOpenBook } from '../downloads';
import { readyNextInSeries } from '../next-in-series-source';
import { LINK_TTL_MS } from './links';
import { createSaveWatch } from './save-watch';
import { toast } from '../components/ui';
import { holdingStamp, isOwn, retryDelay, type Unsure } from './unsure';
import { streamLinks } from './stream-links';
import { placeIndex } from '../progress-carry';

type PlayerState = {
  book: TBTorrent | null;
  meta: BookMeta;
  chapters: TBFile[];
  /**
   * Chapters inside the loaded file, or null when it is one chapter itself. The files stay `chapters`, so
   * progress, sync, recovery and the read-along (which all go by file and time) are untouched.
   */
  embedded: EmbeddedChapter[] | null;
  index: number;
  position: number;
  /** Wall-clock time (ms epoch) of the last position report or seek, for read-along extrapolation. */
  positionAt: number;
  /** True after a seek until the next player status lands; suppresses extrapolation in between. */
  seekPending: boolean;
  /**
   * Player-time (seconds) of the last seek/load for the current file, or null when it started at 0
   * and was never seeked. The Android read-along uses it to undo media3's Xing seek error.
   */
  seekBase: number | null;
  duration: number;
  playing: boolean;
  loading: boolean;
  /** True while a fresh stream link is being fetched after a stall (shows "Reconnecting…"). */
  recovering: boolean;
  /** True when the current chapter is playing from a downloaded file, so no link is involved. */
  local: boolean;
  rate: number;
  error: string;
  sleep: Sleep;
  /** The sleep timer is turning the sound down right now. */
  fading: boolean;
  /** Whether the sleep timer fades out before it stops the book. */
  sleepFade: boolean;
  skipBack: number;
  skipForward: number;
  /** Seconds the seek bar moves per Left/Right press of a TV remote. */
  seekStep: number;
  /** Whether 5.1 books are offered as Dolby Digital (AC-3), or always downmixed to stereo. TV only. */
  surround: SurroundSetting;
  /** Whether playback jumps back a little when it resumes after a pause. */
  rewindAfterPause: boolean;
  /** Where the listener was before the last jump (src/player/jump.ts). */
  jump: Jump | null;
};

/** A field a playback status tick can move; these are the ones held back while backgrounded. */
type TickField = (typeof TICK_FIELDS)[number];

/** The per-tick slice of the player state. Read with {@link usePlayerTick}; it changes several times a second. */
type PlayerTick = Pick<PlayerState, TickField>;

/** The action functions: stable identities, so the stable context value never changes per tick. */
type PlayerActions = Pick<PlayerApi, 'open' | 'toggle' | 'seek' | 'skip' | 'goChapter' | 'pickChapter'
  | 'prevChapter' | 'nextChapter' | 'setRate' | 'setSleep' | 'setSkips' | 'setSeekStep' | 'setSurround' | 'stop'
  | 'retry' | 'undoJump' | 'finishBook' | 'setRewindAfterPause' | 'setSleepFade' | 'sleepMore' | 'touch' | 'updateMeta' | 'isPlaying' | 'positionNow'>;

type PlayerPrefs = Pick<PlayerState, 'skipBack' | 'skipForward' | 'seekStep' | 'surround' | 'rewindAfterPause'>;

/**
 * Everything that is NOT a per-tick field, plus the actions and the chapter-derived values. The value
 * identity only changes when one of these fields changes, so `usePlayer()` consumers are not
 * re-rendered by a playback status tick.
 */
type PlayerApi = Omit<PlayerState, TickField> & {
  open: (book: TBTorrent, meta: BookMeta, opts?: { autoplay?: boolean; chapter?: number; /** Seconds into `chapter`. */ position?: number }) => Promise<void>;
  toggle: () => void;
  seek: (seconds: number) => void;
  skip: (delta: number) => void;
  /** To the file at `i`, or a spot in it. */
  goChapter: (i: number, startAt?: number) => void;
  /** Loads the current file again after an error, at the listener's place. */
  retry: () => void;
  /** Back to where the listener was before jumping. */
  undoJump: () => void;
  /** The listener says the book is over: the book of a series that is playing, or the whole download, which then closes. */
  finishBook: () => void;
  /** Moves to a chapter: one inside the loaded file when it has them, otherwise the file at `i`. */
  pickChapter: (i: number) => void;
  prevChapter: () => void;
  nextChapter: () => void;
  setRate: (r: number) => void;
  setSleep: (m: 'off' | 'chapter' | number) => void;
  setSkips: (back: number, forward: number) => void;
  setSeekStep: (seconds: number) => void;
  setSurround: (mode: SurroundSetting) => void;
  /** Turns the rewind-on-resume playback aid on or off (device-local). */
  setRewindAfterPause: (on: boolean) => void;
  /** Turns the sleep timer's fade on or off (device-local). */
  setSleepFade: (on: boolean) => void;
  /** Puts off the sleep timer by a quarter of an hour, at full volume again. */
  sleepMore: () => void;
  /** The listener did something, so was awake at this spot. */
  touch: () => void;
  stop: () => void;
  /** Refreshes the now-playing book's metadata (e.g. a new cover); ignored if another book is playing. */
  updateMeta: (bookId: number, m: BookMeta) => void;
  /** Whether a book is loaded and playing, read on demand so a caller need not subscribe to ticks. */
  isPlaying: () => boolean;
  /** The position in the current file, read on demand, for an action that needs it only when it runs. */
  positionNow: () => number;
  displayTitle: string;
  chapterName: string;
  /** Readable names of all chapters, for display (see src/chapter-names.ts). */
  chapterNames: string[];
  /** Readable names of the files, and the loaded one's when it has chapters and is not the only file. */
  fileNames: string[];
  fileName: string;
  hasNextChapter: boolean;
  /** Index of the embedded chapter playing now, or the file index when there are none. */
  chapterIndex: number;
  /** How many chapters the loaded file holds, otherwise the audio file count. */
  chapterCount: number;
  /** Index into `embedded` (same as `chapterIndex` when embedded chapters are present, -1 otherwise). */
  embeddedIndex: number;
};

const StableCtx = createContext<PlayerApi | null>(null);
const TickCtx = createContext<PlayerTick | null>(null);
/** The player state that is not a per-tick field: safe for a whole screen to subscribe to. */
export const usePlayer = () => {
  const c = useContext(StableCtx);
  if (!c) throw new Error('usePlayer outside PlayerProvider');
  return c;
};
const ActionsCtx = createContext<PlayerActions | null>(null);
const NowCtx = createContext<number | undefined>(undefined);
const PrefsCtx = createContext<PlayerPrefs | null>(null);
/** Only what the player can do. It never changes, so a screen that just starts books is not redrawn by the player. */
export const usePlayerActions = () => {
  const c = useContext(ActionsCtx);
  if (!c) throw new Error('usePlayerActions outside PlayerProvider');
  return c;
};
/** The id of the loaded book. */
export const useNowPlayingId = () => useContext(NowCtx);
/** The player's settings, for the Settings page. */
export const usePlayerPrefs = () => {
  const c = useContext(PrefsCtx);
  if (!c) throw new Error('usePlayerPrefs outside PlayerProvider');
  return c;
};
/** The per-tick player fields (position, duration, playing, …): only for what draws them. */
export const usePlayerTick = () => {
  const c = useContext(TickCtx);
  if (!c) throw new Error('usePlayerTick outside PlayerProvider');
  return c;
};

/** The tick fields that stay put while a file simply plays on: for a whole screen that shows play or pause. */
type Playback = Pick<PlayerState, 'playing' | 'loading' | 'recovering' | 'duration'>;
const PlaybackCtx = createContext<Playback | null>(null);
export const usePlayback = () => {
  const c = useContext(PlaybackCtx);
  if (!c) throw new Error('usePlayback outside PlayerProvider');
  return c;
};

const CHECK_INTERVAL_MS = 3_000; // how often the stall watchdog runs
const INTENT_GRACE_MS = 2_000; // ignore a brief "paused" right after we asked to play
const LISTEN_FLUSH_MS = 30_000; // how often the in-memory listening log is written to storage
/** Actions only a listener who is awake takes. */
const TOUCHES: readonly string[] = ['toggle', 'seek', 'skip', 'goChapter', 'pickChapter', 'prevChapter', 'nextChapter', 'setRate', 'undoJump', 'retry'];
/** Actions that move around the book, so may need a way back. */
const MOVES: readonly string[] = ['seek', 'skip', 'goChapter', 'pickChapter', 'prevChapter', 'nextChapter'];
const MIN_PROBE_BYTES = 15 * 1024 * 1024; // smaller files of a set are not searched for chapters (about 30 min)
const RESUME_SYNC_MS = 60_000; // a resume after at least this long syncs before playing

/** Seconds listened around a chosen spot in a finished book before it counts as listening to it again. */
const GLANCE = 600;

/** A book from this device whose file does not open. */
const LOCAL_GONE = 'This file can’t be opened. It may have been moved, renamed or deleted.';
/** A book that is neither here nor in a connected account. Trying again can't help, so nothing does. */
const NO_ACCOUNT = 'This book isn’t on this device, and no account is connected. Connect one in Settings to play it.';

export function PlayerProvider({ token, children }: { token: string; children: React.ReactNode }) {
  const [s, setS] = useState<PlayerState>({
    book: null, meta: {}, chapters: [], embedded: null, index: 0, position: 0, positionAt: 0, seekPending: false,
    seekBase: null,
    duration: 0, playing: false, loading: false,
    recovering: false, local: false, rate: 1, error: '', sleep: null, fading: false, sleepFade: true, skipBack: 15, skipForward: 30, seekStep: 5, surround: 'auto', rewindAfterPause: true, jump: null,
  });
  const st = useRef(s);
  // The status listener is made once and keeps the functions of that render, so the key is read from here.
  const tokenRef = useRef(token);
  tokenRef.current = token;
  // Whether React is currently drawing. While the app is backgrounded the refs keep advancing but
  // setState is held back (see patch) so no Animated nodes are mounted with no frames to draw them.
  const appActive = useRef(AppState.currentState !== 'background');
  const player = useRef<AudioPlayer | null>(null);
  const pending = useRef<{ seek: number; play: boolean } | null>(null);
  const jsSeek = useRef<{ target: number; at: number } | null>(null); // a seek of ours that has not landed yet
  const linkTime = useRef(0);
  // Whether the current source is a downloaded file. A local file needs no link, so stream recovery
  // and the 2 h link-TTL reload must leave it alone.
  const localChapter = useRef(false);
  const lastSave = useRef(0);
  // Whether the loaded book was already finished when it was opened, so persist() can tell a real
  // finish (or a re-listen from the start) from a status tick that merely reports the end.
  const finishedRef = useRef<{ id: number; done: boolean }>({ id: 0, done: false });
  /** A finished book opened at a chosen spot, such as a clip: it stays finished unless the listener goes on from there. */
  const glance = useRef<{ id: number; index: number; from: number } | null>(null);
  /** The last file whose end was noted, so finishing by hand and then hearing it out counts once. */
  const endedFile = useRef('');
  // ---- Bedtime. `night` remembers where the listener was while a sleep timer runs; `heard` counts the
  // book seconds played, which measures distance across files. Refs only, like the listening log. ----
  const sleepTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const night = useRef<Night | null>(null);
  const heard = useRef(0);
  const volume = useRef(1);
  const sleptAt = useRef(0);
  /** Chapters already found in the open book's files, so a file that starts shows its own at once. */
  const known = useRef<{ hash: string; files: Map<number, FileChapters> }>({ hash: '', files: new Map() });
  const probing = useRef(new Set<string>());
  const asked = useRef(new Set<string>());
  const sleepChapter = useRef<number | null>(null); // the embedded chapter an "end of chapter" timer is waiting on
  const loadToken = useRef(0);
  const warmed = useRef(''); // the next file whose link was made ready
  // True from the start of a load until its source is handed to the player. Reports in between are still
  // about the old file: a second "finished" from it once passed for the end of the next chapter, and the book.
  const awaitingSource = useRef(false);
  // Set when a file's link could not be had: the player still holds the file before it, whose reports must not
  // pass for this one's (`awaitingSource` stays on). 'stopping' until that old file is known to be silent.
  const unloaded = useRef<false | 'stopping' | 'stopped'>(false);
  /** A spot chosen while the file was still on its way: it wins over the one the load began with. */
  const aimed = useRef<number | null>(null);
  /** The next save is written at once: a spot chosen while paused gets no later report to save it. */
  const saveNow = useRef(false);
  const saveWatch = useRef(createSaveWatch(() => toast('Your place in this book couldn’t be saved. Is this device’s storage full?', 'err'))).current;
  // Which open() call is newest: a slower earlier open must not replace a later one.
  const openToken = useRef(0);
  // Set while playback has begun from this device's own spot and a sync is still finding out whether another device
  // is further on. Nothing is saved for the first moments: a save would pass the old spot off as the newest. `forced`
  // notes that a save that matters (a pause, a change of file) was held back. `late`: the sync did not answer in time,
  // so places are saved again, but in a way that a newer one from elsewhere still beats (unsure.ts).
  const checking = useRef<(Unsure & { forced: boolean; late: boolean }) | null>(null);
  // When the user last chose a spot (seek, chapter jump) without a save after it: counts like a local
  // save, so a synced position never overrides a place the user just picked.
  const chosenAt = useRef(0);
  const movedAt = useRef(0); // the last such choice that went far: another file, or more than a minute away
  // True while open() syncs and adopts by itself; the sync-applied handler must not adopt at the same
  // time, or open() sees the half-loaded new spot as current and plays the old source.
  const opening = useRef(false);

  // ---- Listening log. The anchor and the pending deltas live only in refs, so a playback status
  // tick never re-renders anything; the log is flushed to storage every ~30 s and wherever progress
  // is persisted for real (pause, book change, app background). ----
  const listenDevice = useRef('');
  const listenAnchor = useRef<ListenAnchor>(null);
  const listenPending = useRef<ListeningLog>({});
  const listenHours = useRef<ListeningHours>({});
  const listenFlushedAt = useRef(0);

  // ---- Rewind after a pause. `pausedAt` is the wall-clock ms a genuine pause began (any cause:
  // the button, an OS interruption, headphones, the lock screen, the sleep timer); it is consumed
  // by the first resume. `loadStarted` marks a source swap (a chapter load, an auto-advance or a
  // recovery reload) so its play is never mistaken for a resume. ----
  const pausedAt = useRef<number | null>(null);
  const loadStarted = useRef(false);

  // ---- Stream recovery. User intent is tracked separately from what the player reports, so a
  // system interruption (which just pauses us) is never mistaken for a dead link. ----
  const wantPlaying = useRef(false);
  const wantPlayingSince = useRef(0); // when playback was last requested, for the interruption grace
  const lastSnapshot = useRef<PlaybackSnapshot | null>(null);
  const lastGoodPosition = useRef(0); // the last position worth resuming from
  const lastProgressAt = useRef(0); // when the position last moved forward
  const recovering = useRef(false);
  const recoveryTimer = useRef<(() => void) | null>(null); // cancels the retry that is waiting
  const recoveryAttempts = useRef(0);
  const recoveryStartedAt = useRef(0);
  const recoveryAnchor = useRef(0); // position a recovery reload should beat
  const recoveryAdvancedAt = useRef(0);

  // The ref is the source of truth: background ticks update it without touching React, so playback
  // keeps advancing while the screen is off. React only re-renders when it can draw (or for a rare
  // change the user must see on return); the whole state is flushed when the app becomes active.
  const patch = (p: Partial<PlayerState>) => {
    const next = { ...st.current, ...p };
    st.current = next;
    if (shouldPushUpdate(appActive.current, Object.keys(p))) setS(next);
  };

  // seekBase changes only on a seek or a file load, never per tick, so it stays out of TICK_FIELDS.
  // A native seek detected while backgrounded must not push a render (the flush on return already
  // carries the whole ref), so update the ref always and push only while React can draw.
  const setSeekBase = (v: number | null) => {
    if (st.current.seekBase === v) return;
    st.current = { ...st.current, seekBase: v };
    if (appActive.current) setS(st.current);
  };

  const snapshot = (status: any): PlaybackSnapshot => ({
    position: status.currentTime ?? 0,
    duration: status.duration ?? 0,
    playing: !!status.playing,
    isBuffering: !!status.isBuffering,
    isLoaded: !!status.isLoaded,
    didJustFinish: !!status.didJustFinish,
    error: typeof status.error === 'string' && status.error ? status.error : null,
    playbackState: status.playbackState ?? '',
    timeControlStatus: status.timeControlStatus ?? '',
    reasonForWaitingToPlay: status.reasonForWaitingToPlay ?? '',
  });

  /** An e-reader beside the player highlights what is being read out (src/kindle/follow.ts). Not while a file or a seek is on its way. */
  function tellReader() {
    const c = st.current, file = c.chapters[c.index];
    if (!c.book || !file || c.loading || pending.current || jsSeek.current || recovering.current) return;
    // Nor while another device, often the reader itself, may turn out to be further on: it would jump back to this place first.
    if (c.playing && checking.current && !isOwn(checking.current, movedAt.current, heard.current)) return;
    follow({ hash: c.book.hash.toLowerCase(), fileId: file.id, position: c.position, seekBase: c.seekBase, rate: c.rate, playing: c.playing });
  }

  // A genuine pause (not a source swap) began: remember when, so the resume can rewind. Called from
  // every pause source; the status listener also catches the ones the app is not told about.
  function notePaused() {
    if (pausedAt.current === null) pausedAt.current = Date.now();
  }

  // Playback resumed after a recorded pause: go back by rewindFor once, then forget the pause.
  // `seek` moves lastGoodPosition and the read-along seek base with the jump, so a recovery reload
  // that follows starts from the rewound spot. A function (not a const) so the status listener,
  // built before `seek` is assigned, can close over it.
  function resumeRewind() {
    const at = pausedAt.current;
    pausedAt.current = null; // consume it whether or not the jump is worth making
    if (at === null) return;
    if (!st.current.rewindAfterPause) return; // the aid is off: the plain load resume applies
    const pausedMs = Date.now() - at;
    if (rewindFor(pausedMs) <= 0) return;
    seek(rewindPosition(st.current.position, pausedMs));
  }

  // Any user action cancels a pending recovery so it can't fight the new intent.
  function cancelRecovery() {
    if (recoveryTimer.current) { recoveryTimer.current(); recoveryTimer.current = null; }
    if (recovering.current || recoveryAttempts.current || recoveryStartedAt.current) {
      recovering.current = false;
      recoveryAttempts.current = 0;
      recoveryStartedAt.current = 0;
      recoveryAdvancedAt.current = 0;
      patch({ recovering: false });
    }
  }

  function giveUp() {
    if (recoveryTimer.current) { recoveryTimer.current(); recoveryTimer.current = null; }
    recovering.current = false;
    wantPlaying.current = false;
    recoveryAttempts.current = 0;
    recoveryStartedAt.current = 0;
    patch({ recovering: false, loading: false, error: 'Couldn’t reconnect to the stream.' });
  }

  function scheduleRecovery() {
    if (!wantPlaying.current || !st.current.book) return;
    if (localChapter.current) return; // a local file needs no fresh link
    if (recoveryTimer.current || recovering.current) return;
    pausedAt.current = null; // a stall is not a pause; a stale record must not rewind a later resume
    const now = Date.now();
    if (!recoveryStartedAt.current) recoveryStartedAt.current = now;
    const plan = nextRecovery(recoveryAttempts.current, now - recoveryStartedAt.current);
    if (!plan) { giveUp(); return; }
    recovering.current = true;
    patch({ recovering: true, error: '' });
    recoveryTimer.current = startTimer(() => {
      recoveryTimer.current = null;
      const snap = lastSnapshot.current;
      // The stream healed while we waited: forward progress and a healthy status mean no reload.
      const healed = lastProgressAt.current > now && !!snap && !snap.error && snap.playbackState !== 'idle';
      if (healed) { cancelRecovery(); return; }
      recoveryAttempts.current = plan.attempts;
      runRecovery();
    }, plan.delayMs);
  }

  function runRecovery() {
    const c = st.current;
    if (!c.book || !wantPlaying.current || !c.chapters[c.index]) { cancelRecovery(); return; }
    recoveryAnchor.current = lastGoodPosition.current;
    recoveryAdvancedAt.current = 0;
    lastSnapshot.current = null; // the stale error must not immediately queue another attempt
    const start = Math.max(0, lastGoodPosition.current - 2); // rewind a little to cover the gap
    void loadChapter(c.index, start, true);
  }

  // The watchdog: a status event tells us about errors at once, but a web stream can go quiet
  // without any event at all, so poll the last snapshot for a position that isn't moving.
  // Interruptions are left to the status listener, which sees the player's pause as it happens.
  function checkNow() {
    const c = st.current;
    if (!c.book || !wantPlaying.current) return;
    if (localChapter.current) return; // local playback is judged by the status listener, not the stall watchdog
    if (c.loading || pending.current) return;
    if (recoveryTimer.current) return;
    const stalledForMs = Date.now() - lastProgressAt.current;
    // A recovery reload can stall again before it settles; line up the next attempt.
    if (recovering.current) {
      if (stalledForMs >= STALL_MS) { recovering.current = false; scheduleRecovery(); }
      return;
    }
    const cur = lastSnapshot.current;
    if (!cur) return;
    const decision = decideRecovery({ wantPlaying: true, prev: null, cur, stalledForMs });
    if (decision === 'recover') scheduleRecovery();
  }

  useEffect(() => {
    setAudioModeAsync({ playsInSilentMode: true, shouldPlayInBackground: true, interruptionMode: 'doNotMix' } as any).catch(() => {});
    loadSettings().then((x) => {
      // Tell the native sink the stored choice before any book is opened, so the very first chapter
      // of the session is configured with the right path.
      setSurroundEnabled(x.surround === 'auto');
      patch({ rate: x.rate, skipBack: x.skipBack, skipForward: x.skipForward, seekStep: x.seekStep, surround: x.surround, rewindAfterPause: x.rewindAfterPause, sleepFade: x.sleepFade });
    });
    // The device-local id the listening log is keyed by; generated once on first use.
    void loadDeviceId().then((id) => { listenDevice.current = id; }, () => {});
    const check = setInterval(checkNow, CHECK_INTERVAL_MS);
    return () => {
      // Pause before letting go: a released player can keep sounding in the background with nothing left to control it.
      flushListen();
      clearInterval(check);
      recoveryTimer.current?.();
      try { player.current?.pause(); } catch { /* already gone */ }
      player.current?.remove();
      player.current = null;
      if (sleepTimer.current) clearInterval(sleepTimer.current);
    };
  }, []);

  // Timers can be frozen while the app is backgrounded, so re-check as soon as we're foregrounded.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      const active = next !== 'background';
      appActive.current = active;
      // Going to the background: write the listening log now, since progress may not be saved again
      // until the OS pauses us. Ticks keep accumulating afterwards if the audio keeps playing.
      if (!active) { flushListen(); return; }
      touch(); // coming back to the app
      saveWatch.shown();
      const status = (player.current as any)?.currentStatus;
      if (status) {
        const pos = status.currentTime ?? 0;
        if (pos > lastGoodPosition.current + 0.25) {
          lastGoodPosition.current = pos;
          lastProgressAt.current = Date.now();
          lastSnapshot.current = snapshot(status);
        } else if (wantPlaying.current && Date.now() - wantPlayingSince.current > INTENT_GRACE_MS && !status.playing && !status.isBuffering && !status.error && !status.didJustFinish
          && !recovering.current && status.playbackState !== 'idle') { // a dead stream is not a pause: its retry goes on
          // The OS paused us while we were away (a call, another app took focus): don't fight it.
          wantPlaying.current = false;
          notePaused(); // remember it, so the eventual resume rewinds like any other pause
          patch({ playing: false }); // active again, so this pushes the whole held-back state
          return;
        }
      }
      // A paused book may have moved on from another device while we were away; let the applied
      // handler adopt the newer position.
      if (st.current.book && !st.current.playing && Date.now() - getSyncStatus().lastSyncAt > 30_000) void syncNow({ timeoutMs: 5000 });
      checkNow();
      // Push whatever the background ticks held back, so the UI shows the current position at once.
      setS(st.current);
    });
    return () => sub.remove();
  }, []);

  /** `done` finishes the book wherever it is. */
  const persist = useCallback((force = false, done = false) => {
    if (force) flushListen();
    const c = st.current;
    if (!c.book || !c.chapters.length) return;
    // A recovery reload can briefly report 0; never let that wipe out real progress.
    if (recovering.current && c.position <= 0) return;
    if (unloaded.current && !done) return; // nothing of this file was heard
    const check = checking.current;
    if (check && !check.late && !done) { if (force) check.forced = true; return; }
    const atRest = !c.playing || !wantPlaying.current;
    const now = Date.now();
    if (!force && !saveNow.current && now - lastSave.current < 5000) return;
    saveNow.current = false;
    const g = glance.current;
    if (g && !done) {
      if (g.id === c.book.id && g.index === c.index && Math.abs(c.position - g.from) < GLANCE) return;
      glance.current = null;
    }
    lastSave.current = now;
    const lastChapter = c.index === c.chapters.length - 1;
    const finished = done || (lastChapter && c.duration > 0 && c.position >= c.duration - 2);
    const at = done ? c.chapters.length - 1 : c.index;
    const here = at === c.index;
    const unsure = !!check && !finished && !isOwn(check, movedAt.current, heard.current);
    if (check?.late && !unsure) checking.current = null; // this place counts from here on, whatever the sync says later
    // A real change of finished state stamps or clears the finish date on the book's metadata. It
    // only fires on the transition, so a book already finished on open keeps its stored date.
    const wasDone = finishedRef.current.id === c.book.id && finishedRef.current.done;
    if (c.book.hash && finished !== wasDone) {
      const hash = c.book.hash;
      if (finished) {
        const patch = parsedDetails(c.book.name);
        void saveMeta(hash, { finishedAt: now })
          .then(() => fillMissingMeta({ [hash]: patch }))
          .catch(() => {});
      } else {
        void saveMeta(hash, { finishedAt: undefined, finished: undefined }).catch(() => {});
      }
    }
    finishedRef.current = { id: c.book.id, done: finished };
    const id = c.book.id;
    const place: Progress = {
      fileId: c.chapters[at].id,
      chapterIndex: at,
      chapterCount: c.chapters.length,
      position: done ? (here ? c.duration : 0) : c.position,
      duration: here ? c.duration : 0,
      updated: unsure ? holdingStamp(check) : now,
      finished,
    };
    // Tried once more on failure, but never over a newer place saved meanwhile.
    void saveProgress(id, place, unsure).catch(() => saveProgress(id, place, true))
      .then(() => { saveWatch.saved(); syncAfterProgress(force, atRest || finished); }, () => saveWatch.failed(appActive.current));
    if (done && (!here || c.duration <= 0)) void syncFinished(c.book.id, true, c.book.hash);
    else if (c.duration > 0 && !unsure) {
      syncProgress(c.book.id, { sizes: c.chapters.map((f) => f.size), index: at, position: done ? c.duration : c.position, duration: c.duration }, finished, force, c.book.hash);
    }
    // Saves come with the player's status reports, so this runs with the screen locked too.
    if (!done) void readyNextInSeries(c.book, c.index, c.chapters.length, c.position, c.duration);
  }, []);

  // Writes the in-memory listening deltas to storage and clears them. The snapshot is handed off
  // before the async write, so ticks arriving meanwhile are not lost; a failed write is dropped
  // rather than pausing playback. A queued write must not call another queued function, and
  // `flushListening` is the only queued one here (the read inside it is plain storage).
  function flushListen() {
    const snapshot = listenPending.current;
    listenPending.current = {};
    const hours = listenHours.current;
    listenHours.current = {};
    if (!Object.keys(snapshot).length) return;
    void flushListening(snapshot, hours).catch(() => {});
  }

  // One playback status observation, recorded entirely in refs. The advance is only counted when it
  // is plausible for the wall-clock time and rate (a seek or chapter jump is dropped); a book change
  // or a pause resets the anchor. Never touches React state.
  function recordListen(position: number, playing: boolean, now: number) {
    const book = st.current.book;
    const r = listeningAdvance(listenAnchor.current, book?.id ?? 0, position, playing && !!book, st.current.rate, now);
    listenAnchor.current = r.anchor;
    heard.current += r.book;
    const j = st.current.jump;
    if (j && r.book && jumpOver(j, { index: st.current.index, position }, heard.current)) patch({ jump: null });
    if (night.current && r.book) night.current = sampleNight(night.current, moment());
    if (!book || !listenDevice.current || !r.book) return;
    addListening(listenPending.current, listenDevice.current, localDay(now), String(book.id), r.book, r.wall);
    addListeningHour(listenHours.current, listenDevice.current, now, r.wall);
    if (now - listenFlushedAt.current >= LISTEN_FLUSH_MS) {
      listenFlushedAt.current = now;
      flushListen();
    }
  }

  const moment = (): Moment => {
    const c = st.current;
    return { bookId: c.book?.id ?? 0, index: c.index, position: c.position, seekBase: c.seekBase, at: Date.now(), heard: heard.current };
  };

  const touch = () => { if (night.current) night.current = touchNight(night.current, moment()); };

  const setVolume = (v: number) => {
    if (volume.current === v) return;
    volume.current = v;
    if (player.current) player.current.volume = v;
  };

  // The night is over: keep its spots for the morning.
  const keepNight = (ended = false, onward = false) => {
    const b = night.current && endNight(night.current, moment(), ended, onward);
    night.current = null;
    if (b) setBedtime(b);
  };

  const clearSleep = () => {
    if (sleepTimer.current) clearInterval(sleepTimer.current);
    sleepTimer.current = null;
    night.current = null;
    if (st.current.sleep || st.current.fading) patch({ sleep: null, fading: false });
  };

  /**
   * Fades out and stops when the time has come; true when it stopped the book. Called by a timer, for a smooth
   * fade, and by every status report: Android freezes timers while the phone is locked, but the reports still come.
   */
  const checkSleep = (playing: boolean): boolean => {
    const c = st.current;
    if (!c.sleep) {
      // Back to full volume, but not while the sound that was just stopped may still be running out.
      if (volume.current !== 1 && (!playing || Date.now() - sleptAt.current > 1000)) setVolume(1);
      return false;
    }
    const now = Date.now();
    const settled = !c.loading && !pending.current && c.duration > 0;
    const end = !settled ? 0 : c.embedded ? chapterBounds(c.embedded, chapterAt(c.embedded, c.position), c.duration).end : c.duration;
    // Between two reports the position is behind by up to half a second.
    const ahead = c.playing && !c.seekPending ? Math.min(1, (now - c.positionAt) / 1000) * c.rate : 0;
    const left = sleepLeft(c.sleep, now, { position: c.position + ahead, end, rate: c.rate });
    if (c.sleep.kind === 'minutes' && left !== null && left <= 0) {
      // Paused already: whoever did that was awake, and saving now would pass off an old position as new.
      if (!wantPlaying.current && !c.playing) { clearSleep(); return false; }
      sleepNow();
      return true;
    }
    const fading = isFading(c.sleep, left, c.sleepFade);
    if (fading !== c.fading) patch({ fading });
    setVolume(fadeVolume(c.sleep, left, c.sleepFade));
    return false;
  };

  /** The sleep timer stops the book here. */
  const sleepNow = () => {
    wantPlaying.current = false;
    if (pending.current) pending.current.play = false; // a file still loading must not start by itself
    cancelRecovery();
    player.current?.pause();
    sleptAt.current = Date.now();
    notePaused(); // the sleep timer paused us; a resume later still rewinds
    keepNight();
    clearSleep();
    patch({ playing: false });
    persist(true);
  };

  const ensurePlayer = () => {
    if (player.current) return player.current;
    const p = createAudioPlayer(null);
    volume.current = 1;
    p.addListener('playbackStatusUpdate', (status: any) => {
      if (awaitingSource.current) {
        if (!unloaded.current) return;
        if (!status.playing) unloaded.current = 'stopped';
        else if (unloaded.current === 'stopped') { p.pause(); retry(); } // play on the lock screen: it means this file, not the old one
        return;
      }
      const snap = snapshot(status);
      // A seek we did not initiate (a lock-screen / notification / headset skip, handled natively by
      // expo-audio) shows up only as a jump in the reported position. Record it as the seek target
      // the read-along conversion needs. Not while a file is loading, recovering, or a seek of our
      // own has yet to land: a source reports 0 until its start position is applied, and reading
      // that as a jump would throw away the target we already recorded.
      const reportedNow = status.currentTime ?? 0;
      const ours = jsSeek.current;
      if (ours && seekSettled(ours.target, ours.at, reportedNow, Date.now(), st.current.rate)) jsSeek.current = null;
      let skipped = false;
      if (!jsSeek.current && !pending.current && !recovering.current && status.isLoaded) {
        const jump = detectJump({
          position: st.current.position,
          at: st.current.positionAt,
          rate: st.current.rate,
          playing: st.current.playing,
          seekPending: st.current.seekPending,
        }, reportedNow, Date.now());
        skipped = jump.jumped;
        // A recovery right after it must go on from the new spot, not from before the jump.
        if (jump.jumped) { lastGoodPosition.current = jump.target; lastProgressAt.current = Date.now(); setSeekBase(jump.target); if (night.current) night.current = touchNight(night.current, { ...moment(), position: reportedNow }); }
      }
      const pend = pending.current;
      if (pend && status.isLoaded && (status.duration ?? 0) > 0) {
        pending.current = null;
        // The start was asked for along with the file; this is for a player that ignored it.
        if (pend.seek > 1 && Math.abs((status.currentTime ?? 0) - pend.seek) > 1) {
          jsSeek.current = { target: pend.seek, at: Date.now() };
          p.seekTo(pend.seek).catch(() => {});
        }
        p.setPlaybackRate(st.current.rate);
        if (pend.play) p.play();
        patch({ loading: false });
      }
      // While a load/seek is pending trust the requested position. During a recovery reload a
      // source can report 0 before the seek lands, which must not clobber the last good position.
      let pos = pend && pend.seek > 1 ? pend.seek : status.currentTime ?? 0;
      if (recovering.current && (!Number.isFinite(pos) || pos <= 0)) pos = lastGoodPosition.current;
      snap.position = pos;
      const prev = lastSnapshot.current;

      // Forward progress is what separates a stall from normal playback.
      // Not from an earlier spot while a load or a seek of our own is on its way: those reports are still about the old one.
      const progressed = movedForward(lastGoodPosition.current, pend || jsSeek.current || recovering.current ? null : prev, snap);
      if (progressed) {
        lastGoodPosition.current = pos;
        lastProgressAt.current = Date.now();
      } else if (!lastProgressAt.current) {
        lastProgressAt.current = Date.now();
      }
      lastSnapshot.current = snap;

      // Rewind-after-pause bookkeeping. A "pause" is the player going from playing to not, that is
      // not a source swap: a chapter load, an auto-advance or a recovery reload all set `loadStarted`
      // (or leave `pend`/`loading`/`recovering` set), which this skips. A resume is the reverse
      // transition; its seek is applied after this tick's position report so it is not overwritten.
      const freshLoad = loadStarted.current;
      if (snap.playing) loadStarted.current = false;
      // Buffering also drops `playing` on Android; a network stall is not a pause, and counting it would
      // let the rewind's own seek rebuffer and rewind again.
      if (prev && prev.playing && !snap.playing && !snap.isBuffering && !pend && !st.current.loading && !recovering.current && !freshLoad) {
        notePaused();
      }
      const pausedBefore = pausedAt.current !== null;
      const resumed = !!prev && !prev.playing && snap.playing && !pend && !recovering.current && !freshLoad;

      // A downloaded file that won't play isn't a stream problem: fall back to the stream for this
      // chapter and forget the file so it can be fetched again.
      if (snap.error && localChapter.current) {
        const lc = st.current;
        const chapter = lc.chapters[lc.index];
        if (lc.book?.local) { // there is no stream to fall back on; play tries the file again
          wantPlaying.current = false;
          recovering.current = false;
          pending.current = null;
          unloaded.current = 'stopped';
          // The place it should have started at: a try once the file is back (an SD card, say) goes on from there.
          patch({ playing: false, loading: false, recovering: false, position: lastGoodPosition.current, positionAt: Date.now(), seekPending: false, error: LOCAL_GONE });
          return;
        }
        if (lc.book && chapter) {
          localChapter.current = false;
          markFileForRedownload(lc.book.hash, chapter.id);
          void loadChapter(lc.index, Math.max(0, lastGoodPosition.current - 2), wantPlaying.current, { forceStream: true, keepTrying: true });
        }
        return;
      }

      // The stream healed on its own while a retry was pending: stand the recovery down.
      if (progressed && recoveryTimer.current && !snap.error && snap.playbackState !== 'idle') {
        cancelRecovery();
      }

      patch({
        position: pos,
        positionAt: Date.now(),
        seekPending: false,
        duration: status.duration ?? 0,
        playing: !!status.playing,
      });
      tellReader();
      lookupOnline();

      // Listening stats: record the plausible advance of this tick (refs only, no re-render).
      recordListen(pos, !!status.playing, Date.now());

      // A resume after a recorded pause goes back a little; done here, after the report above, so the
      // seek wins and the next tick reads it as a landing rather than a jump.
      if (resumed) {
        // Resumed outside the app (lock screen, headphones, or by itself when a phone call ends): the listener
        // wants sound again, so a stall from here on is recovered like any other.
        if (!wantPlaying.current) { wantPlaying.current = true; wantPlayingSince.current = Date.now(); }
        resumeRewind();
      }
      // Pausing or resuming from the lock screen or headphones takes someone awake; a stall does not.
      if (resumed && pausedBefore) touch();

      if (!status.didJustFinish && checkSleep(!!status.playing)) return;

      // "End of chapter" for a one-file book: there is no file boundary to catch, so stop when playback
      // crosses into the next embedded chapter. Status ticks are too coarse to catch the boundary
      // itself, so remember the chapter the timer is waiting on and stop once a later one is playing.
      const emb = st.current.embedded;
      if (!emb || st.current.sleep?.kind !== 'chapter' || pend || jsSeek.current || skipped) sleepChapter.current = null; // a seek re-arms it, once it has landed
      else if (!st.current.loading && !recovering.current) {
        const bi = chapterAt(emb, pos);
        if (sleepChapter.current === null || bi < sleepChapter.current) sleepChapter.current = bi;
        else if (bi > sleepChapter.current) {
          sleepChapter.current = null;
          sleepNow();
          return;
        }
      }

      if (status.didJustFinish) {
        const c = st.current;
        cancelRecovery(); // it played to its end after all, and the next file must not load as a repair of this one
        pausedAt.current = null; // a finished chapter (or book) is an end, not a pause
        const hasNext = c.index < c.chapters.length - 1;
        noteEnding(!hasNext);
        if (!hasNext) {
          st.current = { ...c, position: status.duration ?? c.position, playing: false };
          wantPlaying.current = false;
          keepNight(true); // asleep before the last page: it has spots to go back to as well
          clearSleep();
          patch({ playing: false });
          persist(true);
        } else {
          persist(true); // a chapter change is worth syncing straight away
          if (c.sleep?.kind === 'chapter') {
            wantPlaying.current = false;
            sleptAt.current = Date.now();
            keepNight(false, true);
            clearSleep();
            loadChapter(c.index + 1, 0, false); // queue next chapter, paused
          } else {
            wantPlaying.current = true;
            loadChapter(c.index + 1, 0, true, { keepTrying: true });
          }
        }
        return;
      }

      persist();
      warmNext(pos, status.duration ?? 0);

      // Recovery is judged first: a failed reload reports an error while a load is still pending,
      // and must hand off to the backoff schedule rather than be skipped.
      if (recovering.current) {
        if (snap.error) {
          // The fresh source failed too: hand off to the backoff schedule.
          recovering.current = false;
          scheduleRecovery();
          return;
        }
        if (!pend && !st.current.loading && pos > recoveryAnchor.current + 1) {
          if (!recoveryAdvancedAt.current) recoveryAdvancedAt.current = Date.now();
          if (recoverySettled(recoveryAnchor.current, pos, Date.now() - recoveryAdvancedAt.current)) {
            recoveryAttempts.current = 0;
            recoveryStartedAt.current = 0;
            recoveryAdvancedAt.current = 0;
            recovering.current = false;
            patch({ recovering: false });
          }
        }
        return;
      }

      // Only judge the stream once a load is done and no seek is pending.
      if (pend || st.current.loading) return;
      if (wantPlaying.current) {
        const decision = decideRecovery({ wantPlaying: true, prev, cur: snap, stalledForMs: Date.now() - lastProgressAt.current });
        if (decision === 'recover') scheduleRecovery();
        else if (decision === 'interrupted' && Date.now() - wantPlayingSince.current > INTENT_GRACE_MS) {
          wantPlaying.current = false;
          patch({ playing: false }); // active again, so this pushes the whole held-back state
          return;
        }
      }
    });
    player.current = p;
    return p;
  };

  const loadChapter = async (i: number, startAt: number, autoplay: boolean, opts?: { forceStream?: boolean; keepTrying?: boolean; newLink?: boolean }) => {
    const c = st.current;
    if (!c.book || !c.chapters[i]) return;
    const my = ++loadToken.current;
    awaitingSource.current = true;
    aimed.current = null;
    // A source swap is in progress: its play is not a resume from a pause (see the status listener).
    loadStarted.current = true;
    // A fresh load carries the user's intent and a new progress anchor (recovery keeps its own).
    wantPlaying.current = autoplay;
    if (autoplay) wantPlayingSince.current = Date.now();
    lastProgressAt.current = Date.now();
    if (!recovering.current) lastGoodPosition.current = startAt;
    // A file loaded at 0 was never seeked (no Xing error to undo); a resume/recovery load is a seek.
    setSeekBase(startAt > 1 ? startAt : null); // same threshold as the seek applied once it loads
    sleepChapter.current = null; // it counted in the previous file's list
    patch({ index: i, embedded: chaptersFor(c.book.hash, c.chapters[i].id)?.chapters ?? null, position: startAt, positionAt: Date.now(), seekPending: true, duration: 0, loading: true, error: '' });
    let hadPlayer = true;
    try {
      // A finished chapter plays from disk with no link and no network. Anything else streams.
      const local = opts?.forceStream ? null : localUriFor(c.book.hash, c.chapters[i].id);
      if (!local && c.book.local) throw new Error(LOCAL_GONE);
      if (!local && !tokenRef.current) throw new Error(NO_ACCOUNT);
      localChapter.current = !!local;
      patch({ local: !!local });
      hadPlayer = !!player.current;
      const p = ensurePlayer(); // before the link, so making it costs no extra time
      // A link that was waiting may be the one that just failed, so a retry always gets a new one.
      const link = local ? null : await streamLinks.get(tokenRef.current, c.book.id, c.chapters[i].id, recovering.current || !!unloaded.current || !!opts?.newLink);
      if (my !== loadToken.current) return; // a newer request superseded this one
      const url = local ?? link!.url;
      if (link) linkTime.current = link.at;
      const seekTo = aimed.current ?? startAt;
      pending.current = { seek: seekTo, play: wantPlaying.current }; // the sleep timer may have run out meanwhile
      p.replace({ uri: url });
      // Asked for at once, so the player fetches the right part of the file first instead of its beginning.
      if (seekTo > 1) p.seekTo(seekTo).catch(() => {});
      // Android starts by itself once enough is there. A browser's early play() would fail loudly on a bad link instead.
      if (wantPlaying.current && Platform.OS !== 'web') { p.setPlaybackRate(st.current.rate); p.play(); }
      awaitingSource.current = false;
      unloaded.current = false;
      if (!recovering.current) {
        void probeChapters(c.book, c.chapters[i], url, !!local);
        // The files on either side are the likeliest to be picked next.
        for (const f of [c.chapters[i + 1], c.chapters[i - 1]]) if (f && tokenRef.current && !localUriFor(c.book.hash, f.id)) streamLinks.warm(tokenRef.current, c.book.id, f.id);
      }
      showOnLockScreen(p, c, i);
      // Fallback in case no "loaded" status arrives (some formats report late).
      setTimeout(() => {
        if (my === loadToken.current && pending.current) {
          const pend = pending.current;
          pending.current = null;
          if (pend.seek > 1 && Math.abs((p.currentTime ?? 0) - pend.seek) > 1) p.seekTo(pend.seek).catch(() => {});
          p.setPlaybackRate(st.current.rate);
          if (pend.play) p.play();
          patch({ loading: false });
        }
      }, 4000);
    } catch (e: any) {
      if (my === loadToken.current) {
        pending.current = null;
        const error = e?.message ?? 'Could not load chapter';
        const hopeless = error === NO_ACCOUNT;
        const again = recovering.current;
        if (again && !unloaded.current) awaitingSource.current = false; // the player holds this very file
        else {
          // It holds another file, which must neither play on under this one's name nor save its place as this one's.
          const p = player.current;
          unloaded.current = p?.playing ? 'stopping' : 'stopped';
          p?.pause();
          if (p && hadPlayer) showOnLockScreen(p, c, i);
        }
        if (hopeless) cancelRecovery();
        patch({ loading: false, playing: false, error });
        // A recovery reload that can't even fetch a link lines up the next attempt. So does a file reached by listening
        // on: the phone may be locked, with nobody to tap "retry". One opened by hand must not start talking minutes later.
        if (again) recovering.current = false;
        if (!hopeless && (again || (opts?.keepTrying && wantPlaying.current))) {
          scheduleRecovery();
          if (unloaded.current) patch({ error }); // trying again hides it, but here a tap can help
        } else wantPlaying.current = false;
      }
    }
  };

  /**
   * Near the end of a file, the next one's link is made ready, and on Android its beginning is fetched too, so the change
   * is hardly heard. (`preload` is Earmark's own there, see the expo-audio patch; the web's would fetch the whole file.)
   */
  const warmNext = (position: number, duration: number) => {
    const c = st.current;
    const next = c.chapters[c.index + 1];
    if (!c.book || !next || !(duration > 0) || duration - position > 120 || !c.playing) return;
    const key = `${c.book.id}:${next.id}`;
    if (warmed.current === key) return;
    warmed.current = key;
    if (!tokenRef.current || localUriFor(c.book.hash, next.id)) return;
    void streamLinks.get(tokenRef.current, c.book.id, next.id)
      .then((link) => (Platform.OS === 'android' ? preload({ uri: link.url }) : undefined))
      .catch(() => {}); // the change of file then asks for what it needs itself
  };

  const showOnLockScreen = (p: AudioPlayer, c: PlayerState, i: number) => {
    const lock = (p as any).setActiveForLockScreen;
    if (typeof lock !== 'function' || !c.book) return;
    lock.call(p, true, {
      title: tidyChapterNames(c.chapters.map(chapterTitle))[i],
      artist: displayAuthor(c.book.name, c.meta) ?? displayTitle(c.book.name, c.meta),
      albumTitle: displayTitle(c.book.name, c.meta),
      artworkUrl: c.meta.cover,
    });
  };

  // A sync can bring a newer position from another device. Adopt it only when this book is loaded
  // and paused: while playing, the local position is the one that should win on the next save.
  useEffect(() => onSyncApplied(() => {
    const c = st.current;
    if (!c.book || c.playing || !c.chapters.length) return;
    if (opening.current || checking.current) return; // that caller adopts by itself
    void loadProgress().then((all) => {
      const cur = st.current;
      if (!cur.book || cur.playing || !cur.chapters.length) return;
      if (opening.current || checking.current) return;
      const target = adoptSaved({
        saved: all[String(cur.book.id)],
        lastSave: Math.max(lastSave.current, chosenAt.current),
        fileIds: cur.chapters.map((ch) => ch.id),
        currentIndex: cur.index,
        currentPosition: cur.position,
        now: Date.now(),
        rewindAfterPause: cur.rewindAfterPause,
      });
      if (!target) return;
      // The target carries its own rewind, measured from the other device's save; this device's
      // older pause must not add a second one when play is pressed.
      pausedAt.current = null;
      patch({ jump: null });
      loadChapter(target.fileIndex, target.position, false);
    });
  }), []);

  // A sync can also bring new playback settings from another device. Adopt any that actually changed
  // and apply a new rate to the audio already loaded, the same way a manual rate change does.
  useEffect(() => onSyncApplied(() => {
    void loadSettings().then((x) => {
      const c = st.current;
      if (x.rate === c.rate && x.skipBack === c.skipBack && x.skipForward === c.skipForward) return;
      if (x.rate !== c.rate) player.current?.setPlaybackRate(x.rate);
      patch({ rate: x.rate, skipBack: x.skipBack, skipForward: x.skipForward });
    });
  }), []);

  // ---- Chapters inside the loaded file: its own, else an online list for the same recording. Looked for once
  // the file is loading, never awaited, and applied only while that file is still the loaded one. ----
  const chaptersFor = (hash: string | undefined, fileId: number | undefined) =>
    (hash && fileId !== undefined && known.current.hash === hash.toLowerCase() ? known.current.files.get(fileId) : undefined);
  const learnChapters = (book: TBTorrent, fileId: number, found: FileChapters) => {
    if (known.current.hash === book.hash!.toLowerCase()) known.current.files.set(fileId, found);
    void saveFileChapters(book.hash!, fileId, found).catch(() => {});
    const c = st.current;
    if (c.book?.id !== book.id || c.chapters[c.index]?.id !== fileId) return;
    sleepChapter.current = null; // it counted in the old list
    patch({ embedded: found.chapters });
  };
  const probeChapters = async (book: TBTorrent, file: TBFile, url: string, local: boolean) => {
    if (!book.hash || !(file.size > 0)) return;
    if (st.current.chapters.length > 1 && file.size < MIN_PROBE_BYTES) return; // a chapter by itself
    const key = `${book.hash.toLowerCase()}:${file.id}`;
    if (!chaptersFor(book.hash, file.id) && !probing.current.has(key)) {
      probing.current.add(key);
      try {
        const chapters = local && Platform.OS !== 'web' ? await readLocalChapters(url) : await fetchEmbeddedChapters(url, file.size);
        learnChapters(book, file.id, { chapters });
      } catch { /* best effort: the next load tries again */ }
      finally { probing.current.delete(key); }
    }
    lookupOnline();
  };
  /** Needs the file's length, so the status reports call it too. Asks once per file, and again after a month. */
  const lookupOnline = () => {
    const c = st.current;
    const file = c.chapters[c.index];
    if (!c.book?.hash || !file || c.loading || pending.current || !(c.duration > 0)) return;
    const own = chaptersFor(c.book.hash, file.id);
    if (!own || !wantsLookup(own.chapters, c.duration)) return;
    if (lookedLately(own, Date.now())) return;
    const book = c.book;
    const key = `${book.hash!.toLowerCase()}:${file.id}`;
    if (asked.current.has(key)) return;
    asked.current.add(key); // a failure is not repeated until the app starts again
    const author = displayAuthor(book.name, c.meta);
    const names = c.chapters.length === 1 ? lookupNames(displayTitle(book.name, c.meta)) : lookupNames(chapterTitle(file), author, true);
    void lookupChapters({ ...names, author, duration: c.duration })
      .then((found) => learnChapters(book, file.id, { chapters: found ?? own.chapters, looked: Date.now(), rules: LOOKUP_RULES }))
      .catch(() => {});
  };

  /** Moves the book to a spot another device saved, playing on if it was playing. */
  const adoptSpot = (t: { fileIndex: number; position: number }) => {
    pausedAt.current = null; // the spot already carries its rewind
    patch({ jump: null });
    const p = player.current;
    if (t.fileIndex !== st.current.index || unloaded.current || !p) { void loadChapter(t.fileIndex, t.position, wantPlaying.current); return; }
    lastGoodPosition.current = t.position;
    lastProgressAt.current = Date.now();
    setSeekBase(t.position);
    sleepChapter.current = null;
    patch({ position: t.position, positionAt: Date.now(), seekPending: true });
    if (awaitingSource.current) { aimed.current = t.position; return; }
    if (pending.current) pending.current.seek = t.position;
    jsSeek.current = { target: t.position, at: Date.now() };
    p.seekTo(t.position).catch(() => {});
  };

  /**
   * Another device may have moved the book on. Playback does not wait to find out: it starts from this device's spot,
   * and moves if the sync brings a newer one. `newest` is the time of the last spot known here, and a spot the listener
   * picks meanwhile wins. When the book was just opened, `opened` gets its saved place; `follow` is off when that was at
   * a chosen spot. A sync that is slow or fails is tried again until it answers: only then is this device's spot the newest.
   */
  const checkOtherDevices = async (bookId: number, newest: number, follow = true, opened?: (saved: Progress | undefined, again: boolean) => void) => {
    const mine = { forced: checking.current?.forced ?? false, late: false, newest, began: Date.now(), heard: heard.current };
    checking.current = mine;
    const over = () => checking.current !== mine || st.current.book?.id !== bookId; // another book, a new check, or settled
    const known = () => (mine.late ? holdingStamp(mine) : newest);
    const read = async () => (await loadProgress().catch(() => ({} as Record<string, Progress>)))[String(bookId)];
    let answered = await syncNow({ timeoutMs: 2500 }).catch(() => false);
    let saved = await read();
    // A newer place that did arrive is an answer too, even when the sync failed after bringing it. A book opened at a
    // chosen spot stays there in any case, so it waits no longer.
    for (let n = 0; follow && !answered && !((saved?.updated ?? 0) > known()); n++) {
      if (over()) return;
      if (!mine.late) {
        mine.late = true;
        opened?.(saved, false);
        if (mine.forced) { mine.forced = false; persist(true); }
      }
      const delay = retryDelay(n);
      if (delay === null) return; // `checking` stays, so what is saved keeps giving way; playing on after a pause tries again
      await new Promise<void>((resolve) => { startTimer(resolve, delay); });
      if (over()) return;
      answered = await syncNow({ timeoutMs: 20_000 }).catch(() => false);
      saved = await read();
    }
    if (over()) return;
    checking.current = null;
    const c = st.current;
    opened?.(saved, mine.late);
    if (follow && saved && !isOwn(mine, movedAt.current, heard.current)) {
      const input: AdoptInput = {
        saved,
        lastSave: known(),
        fileIds: c.chapters.map((f) => f.id),
        currentIndex: c.index,
        currentPosition: c.position,
        now: Date.now(),
        rewindAfterPause: c.rewindAfterPause,
      };
      const target = opened ? spotAfterOpening(input, finishedRef.current.done) : adoptSaved(input);
      if (opened) finishedRef.current = { id: bookId, done: !!saved.finished };
      if (target) {
        adoptSpot(target);
        // Some of the book was heard by now, so the way back is offered, as after any jump.
        if (mine.late) patch({ jump: noteJump(null, bookId, { index: c.index, position: c.position }, { index: target.fileIndex, position: target.position }, heard.current) });
        return;
      }
    }
    if ((mine.forced || mine.late) && c.duration > 0 && !c.loading) persist(true); // held back, or saved as unsure
  };

  /** Plays the loaded book on from where it is. */
  const resume = () => {
    const c = st.current;
    if (!c.book) return;
    const pausedMs = pausedAt.current !== null ? Date.now() - pausedAt.current : Date.now() - lastSave.current;
    if (pausedMs >= RESUME_SYNC_MS) {
      // Saves made while a check was unanswered do not count as the newest known place.
      const was = checking.current;
      const unsure = !!was?.late && !isOwn(was, movedAt.current, heard.current);
      void checkOtherDevices(c.book.id, unsure ? holdingStamp(was) : Math.max(lastSave.current, chosenAt.current));
    }
    cancelRecovery();
    wantPlaying.current = true;
    wantPlayingSince.current = Date.now();
    lastProgressAt.current = Date.now();
    // Goes back a little after a pause; done here, so the bookkeeping is in place before a possible link reload.
    resumeRewind();
    const p = player.current;
    // No player (it was released under us), a file that never loaded, or an old link: load it again where we left off.
    if (!p || unloaded.current || (!localChapter.current && Date.now() - linkTime.current > LINK_TTL_MS)) { void loadChapter(c.index, st.current.position, true); return; }
    p.play();
  };

  const open: PlayerApi['open'] = async (book, meta, opts = {}) => {
    const my = ++openToken.current;
    opening.current = true;
    try { await openBook(book, meta, opts, my); } finally {
      // An earlier open finishing late must not clear the flag while the latest is still running.
      if (my === openToken.current) opening.current = false;
    }
  };

  const openBook = async (
    book: TBTorrent,
    meta: BookMeta,
    opts: { autoplay?: boolean; chapter?: number; position?: number },
    my: number,
  ) => {
    if (st.current.book?.id === book.id && opts.chapter === undefined) {
      // It is the loaded book: play on, unless it is playing or on its way already.
      const busy = st.current.playing || (st.current.loading && wantPlaying.current);
      if (opts.autoplay && !busy) resume();
      return;
    }
    // Where this book is now, when it is opened again to start over.
    const here = st.current.book?.id === book.id && !finishedRef.current.done ? { index: st.current.index, position: st.current.position } : null;
    cancelRecovery();
    wantPlaying.current = false;
    // Never stamp the stale in-memory position of the same paused book as fresh; opening a
    // different or still-playing book is a real progress change worth persisting.
    if (st.current.book?.id !== book.id || st.current.playing) persist(true);
    const chapters = chapterList(book);
    if (!chapters.length) { patch({ error: 'No audio files in this torrent' }); return; }
    checking.current = null; // a check still under way was for the book before
    player.current?.pause();
    const saved = (await loadProgress())[String(book.id)];
    if (my !== openToken.current) return;
    finishedRef.current = { id: book.id, done: !!saved?.finished };
    const from = opts.position;
    const glanceFor = (p?: Progress) => (p?.finished && from !== undefined ? { id: book.id, index: opts.chapter ?? 0, from } : null);
    glance.current = glanceFor(saved);
    let idx = opts.chapter ?? 0;
    let start = opts.position ?? 0;
    if (opts.position !== undefined) chosenAt.current = Date.now(); // the user's own choice of spot
    if (opts.chapter === undefined && saved && !saved.finished) {
      const found = placeIndex(chapters.map((c) => c.id), saved);
      if (found >= 0) {
        idx = found;
        // Rewind a little on resume. With the aid on, a pause since the last save pushes the start
        // further back; with it off it stays the plain 3 s.
        const back = st.current.rewindAfterPause ? Math.max(3, rewindFor(Date.now() - saved.updated)) : 3;
        start = Math.max(0, saved.position - back);
      }
    }
    if (book.hash && known.current.hash !== book.hash.toLowerCase()) {
      const files = await loadFileChapters(book.hash).catch(() => new Map<number, FileChapters>());
      if (my !== openToken.current) return;
      known.current = { hash: book.hash.toLowerCase(), files };
    }
    pausedAt.current = null; // a different book starts fresh; no pause carries across
    noteOpenBook(book.hash);
    st.current = { ...st.current, book, meta, chapters, embedded: null };
    // Starting over is a jump like any other: the way back to the old place is offered.
    const place = here ?? (saved && !saved.finished ? { index: placeIndex(chapters.map((c) => c.id), saved), position: saved.position } : null);
    const over = opts.chapter !== undefined && opts.position === undefined && !!place && place.index >= 0;
    patch({ book, meta, chapters, embedded: null, jump: over ? noteJump(null, book.id, place, { index: idx, position: start }, heard.current) : null });
    saveSettings({ lastBookId: book.id });
    const loading = loadChapter(idx, start, opts.autoplay ?? true);
    void checkOtherDevices(book.id, saved?.updated ?? 0, opts.chapter === undefined, (now, again) => {
      if (opts.chapter === undefined) {
        if (!again) noteOpened(book.id, awayFrom(book.id, now, Date.now()));
      } else if (now?.finished && !finishedRef.current.done) { // finished on another device: a look at one spot leaves it so
        finishedRef.current = { id: book.id, done: true };
        glance.current ??= glanceFor(now);
      }
    });
    await loading;
  };

  const toggle = () => {
    const p = player.current;
    const c = st.current;
    if (!c.book) return;
    // Still on its way: the old file must not sound. A tap means play, even when it was to load paused.
    if (c.loading && !unloaded.current && !recovering.current) {
      wantPlaying.current = true;
      wantPlayingSince.current = Date.now();
      if (pending.current) { pending.current.play = true; p?.play(); }
      return;
    }
    // Ask the player itself; the last status update we saw can be out of date.
    if (p?.playing || c.playing) {
      wantPlaying.current = false;
      cancelRecovery();
      p?.pause();
      notePaused(); // remember when, for the rewind on the next resume
      patch({ playing: false });
      persist(true);
      return;
    }
    // The app can stay open for days with the book paused.
    const gap = awayFrom(c.book.id, { updated: pausedAt.current ?? lastSave.current, position: c.position, chapterIndex: c.index, finished: finishedRef.current?.done }, Date.now());
    if (gap) setAway(gap);
    resume();
  };

  const seek = (sec: number) => {
    const c = st.current;
    if (!c.book) return; // a TV bar sends its last nudge as it goes, also when the book was closed
    const t = Math.max(0, Math.min(c.duration || sec, sec));
    cancelRecovery(); // a user seek wins over any pending recovery position
    pausedAt.current = null; // the user chose this spot; do not rewind on the next resume
    chosenAt.current = Date.now();
    lastGoodPosition.current = t;
    lastProgressAt.current = Date.now();
    setSeekBase(t);
    sleepChapter.current = null; // "end of this chapter" now means the one chosen here
    patch({ position: t, positionAt: Date.now(), seekPending: true });
    if (awaitingSource.current || pending.current) { // the file is still on its way: it starts here instead
      aimed.current = t;
      if (pending.current) pending.current.seek = t;
      if (unloaded.current && wantPlaying.current) scheduleRecovery(); // `cancelRecovery` above dropped the next try
      return;
    }
    jsSeek.current = { target: t, at: Date.now() };
    player.current?.seekTo(t).catch(() => {});
    if (!c.playing) { saveNow.current = true; persist(); }
  };

  const skip = (d: number) => seek(st.current.position + d);

  /** The loaded file is over. A whole book of a series goes on the Finished shelf, and its ending is kept to be shown. */
  const noteEnding = (last: boolean) => {
    const c = st.current;
    const file = c.chapters[c.index];
    if (!c.book || !file) return;
    const book = c.book;
    const series = bookSeries(book, c.meta);
    const entry = series?.books.find((b) => b.fileId === file.id);
    if (entry) void finishedSeriesFile(book, file.id).catch(() => {});
    if (!entry && !last) return; // a chapter or a part
    const key = `${book.id}:${file.id}`;
    if (!last && endedFile.current === key) return;
    endedFile.current = key;
    const bytes = c.chapters.reduce((n, f) => n + f.size, 0);
    const length = entry || c.chapters.length === 1 ? c.duration : file.size > 0 ? (c.duration * bytes) / file.size : 0;
    const base = {
      kind: last ? 'book' as const : 'series' as const, bookId: book.id, hash: (book.hash || `id:${book.id}`).toLowerCase(), fileId: file.id, fileIndex: c.index,
      title: entry?.title ?? displayTitle(book.name, c.meta), author: series?.author ?? displayAuthor(book.name, c.meta), cover: c.meta.cover,
      entryId: entry?.id, length, at: Date.now(),
    };
    const index = c.index, count = c.chapters.length;
    void getLink(book.id).catch(() => undefined).then((link) => {
      const r = link && effectiveRange(link, count);
      const mine = !!link && !!r && index >= r.fromIndex && index <= r.toIndex && (!entry || r.fromIndex === r.toIndex || count === 1);
      setEnding({ ...base, hardcoverId: mine ? link.userBookId : undefined });
    });
  };

  const finishBook = () => {
    const c = st.current;
    if (!c.book || !c.chapters.length) return;
    const last = c.index === c.chapters.length - 1 || !bookSeries(c.book, c.meta)?.books.some((b) => b.fileId === c.chapters[c.index].id);
    noteEnding(last);
    if (last) stop(true);
  };

  const goChapter = (i: number, startAt = 0) => {
    const c = st.current;
    if (i < 0 || i >= c.chapters.length) return;
    cancelRecovery();
    pausedAt.current = null; // a chapter jump is a chosen spot, not a resume
    chosenAt.current = Date.now();
    persist(true);
    // Moving on during the closing credits or a glossary finishes a book of a series too.
    if (i === c.index + 1 && c.duration > 0 && c.position / c.duration >= MOVED_ON) noteEnding(false);
    loadChapter(i, startAt, true);
  };

  /** After an error: this file again, from where it stopped. */
  const retry = () => {
    const c = st.current;
    cancelRecovery();
    void loadChapter(c.index, c.position > 1 ? c.position : lastGoodPosition.current, true, { newLink: true });
  };

  const undoJump = () => {
    const c = st.current;
    const j = c.jump;
    if (!c.book || !j?.offer || j.bookId !== c.book.id) return;
    patch({ jump: null });
    if (j.index === c.index) seek(j.position);
    else {
      // Not goChapter: going back to the next file is not moving on from this one, and a paused book stays paused.
      cancelRecovery();
      pausedAt.current = null;
      chosenAt.current = Date.now();
      void loadChapter(j.index, j.position, wantPlaying.current);
    }
    persist(true); // while paused no report would save it soon
  };

  // Tapping a row in the chapter list. An embedded row is a position inside the one file, so it
  // goes through `seek` and the read-along's seek-base tracking like the scrubber does.
  const pickChapter = (i: number) => {
    const c = st.current;
    if (c.embedded && c.embedded[i]) { seek(c.embedded[i].start); return; }
    goChapter(i);
  };

  const prevChapter = () => {
    const c = st.current;
    if (c.embedded && c.embedded.length) {
      const i = chapterAt(c.embedded, c.position);
      const b = chapterBounds(c.embedded, i, c.duration);
      if (i > 0 && c.position <= b.start + 5) seek(c.embedded[i - 1].start);
      else if (i <= 0 && c.position <= 5) previousFile();
      else seek(b.start); // a few seconds in: restart this chapter, like the multi-file control
      return;
    }
    if (c.position > 5) seek(0);
    else previousFile();
  };
  /** Back into the file before: its last chapter when they are known, else its start. */
  const previousFile = () => {
    const c = st.current;
    const list = chaptersFor(c.book?.hash, c.chapters[c.index - 1]?.id)?.chapters;
    if (c.index > 0) goChapter(c.index - 1, list?.[list.length - 1].start ?? 0);
    else if (c.position > 0) seek(0);
  };

  const nextChapter = () => {
    const c = st.current;
    if (c.embedded && c.embedded.length) {
      const i = chapterAt(c.embedded, c.position);
      if (i >= c.embedded.length - 1) { goChapter(c.index + 1); return; }
      seek(c.embedded[i + 1].start);
      return;
    }
    goChapter(c.index + 1);
  };

  const setRate = (r: number) => {
    patch({ rate: r });
    player.current?.setPlaybackRate(r);
    saveSettings({ rate: r });
  };

  const setSleep: PlayerApi['setSleep'] = (m) => {
    clearSleep();
    if (m !== 'off') {
      night.current = startNight(moment());
      patch({ sleep: m === 'chapter' ? { kind: 'chapter' } : { kind: 'minutes', endsAt: Date.now() + m * 60_000 } });
      sleepTimer.current = setInterval(() => checkSleep(st.current.playing), 200);
      setBedtime(null); // a new night replaces the last one's spots
    }
    checkSleep(st.current.playing);
  };

  const sleepMore = () => {
    const now = Date.now();
    const s = st.current.sleep;
    if (!s) return;
    const from = s.kind === 'minutes' ? Math.max(now, s.endsAt) : now;
    patch({ sleep: { kind: 'minutes', endsAt: from + MORE_MINUTES * 60_000 } });
    touch();
    checkSleep(st.current.playing);
  };

  const setSleepFade = (on: boolean) => {
    patch({ sleepFade: on });
    saveSettings({ sleepFade: on });
    checkSleep(st.current.playing);
  };

  const setSkips = (back: number, forward: number) => {
    patch({ skipBack: back, skipForward: forward });
    saveSettings({ skipBack: back, skipForward: forward });
  };

  const setSeekStep = (seconds: number) => {
    patch({ seekStep: seconds });
    saveSettings({ seekStep: seconds });
  };

  const setRewindAfterPause = (on: boolean) => {
    patch({ rewindAfterPause: on });
    saveSettings({ rewindAfterPause: on });
  };

  const setSurround = (mode: SurroundSetting) => {
    patch({ surround: mode });
    saveSettings({ surround: mode });
    setSurroundEnabled(mode === 'auto');
    // The native sink decides its path in configure(), so a new choice must rebuild the current
    // source for it to take effect now. Re-open the same chapter at the live position — the same
    // path recovery uses. `loadChapter` carries the position and the play intent, so playback
    // continues where it was and the saved position never jumps.
    const c = st.current;
    if (!c.book || !c.chapters[c.index]) return;
    const playing = c.playing || !!player.current?.playing;
    cancelRecovery();
    persist(true);
    void loadChapter(c.index, c.position, playing);
  };

  const stop = (done = false) => {
    wantPlaying.current = false;
    clearSleep();
    sleptAt.current = Date.now();
    localChapter.current = false;
    cancelRecovery();
    pausedAt.current = null;
    loadStarted.current = false;
    persist(true, done);
    checking.current = null;
    // A file still loading must not start once the book is closed, nor bring the lock screen controls back.
    // Neither may a book that was only just being opened.
    openToken.current++;
    opening.current = false;
    loadToken.current++;
    pending.current = null;
    awaitingSource.current = false;
    unloaded.current = false;
    player.current?.pause();
    const lock = (player.current as any)?.clearLockScreenControls;
    if (typeof lock === 'function') lock.call(player.current);
    setSeekBase(null);
    follow(null);
    patch({ book: null, chapters: [], embedded: null, jump: null, playing: false, loading: false, recovering: false, local: false });
    noteOpenBook(undefined);
  };

  const updateMeta = (bookId: number, m: BookMeta) => {
    if (st.current.book?.id === bookId) patch({ meta: { ...st.current.meta, ...m } });
  };

  // The context hands out one permanent wrapper per action that calls this render's copy, so the
  // identities are stable (the stable value must not change per tick) and a new `token` is still seen.
  const latest = useRef<PlayerActions>(null as unknown as PlayerActions);
  latest.current = {
    open, toggle, seek, skip, goChapter, retry, undoJump, finishBook, pickChapter, prevChapter, nextChapter, setRate, setSleep,
    setSkips, setSeekStep, setSurround, setRewindAfterPause, setSleepFade, sleepMore, touch, stop, updateMeta,
    isPlaying: () => st.current.playing,
    positionNow: () => st.current.position,
  };
  const actions = useMemo(() => {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(latest.current) as (keyof PlayerActions)[]) {
      out[k] = (...args: unknown[]) => {
        const { book, index, position } = st.current;
        const r = (latest.current[k] as (...a: unknown[]) => unknown)(...args);
        if (book && MOVES.includes(k)) {
          const c = st.current;
          const jump = noteJump(c.jump, book.id, { index, position }, { index: c.index, position: c.position }, heard.current);
          if (jump !== c.jump) { if (jump?.offer) movedAt.current = Date.now(); patch({ jump }); }
        }
        if (TOUCHES.includes(k)) latest.current.touch(); // after it, so a jump counts from where it landed
        return r;
      };
    }
    return out as PlayerActions;
  }, []);

  // The chapter-derived values depend on position, but only need to reach React when the chapter
  // actually changes. `embeddedIndex` is recomputed each render but is a primitive, so it is a
  // dependency of the stable memo below: a tick within one chapter leaves the value identity intact.
  const embeddedIndex = s.embedded ? chapterAt(s.embedded, s.position) : -1;
  const chapterIndex = s.embedded ? embeddedIndex : s.index;
  const chapterNames = useMemo(() => tidyChapterNames(s.embedded ? s.embedded.map((c) => c.title) : s.chapters.map(chapterTitle)), [s.embedded, s.chapters]);
  const chapterName = chapterNames[chapterIndex] ?? '';
  const chapterCount = chapterNames.length;
  const fileNames = useMemo(() => tidyChapterNames(s.chapters.map(chapterTitle)), [s.chapters]);
  const fileName = s.embedded && s.chapters.length > 1 ? fileNames[s.index] ?? '' : '';
  const hasNextChapter = s.index < s.chapters.length - 1 || (!!s.embedded && embeddedIndex < s.embedded.length - 1);

  const value = useMemo<PlayerApi>(() => ({
    ...actions,
    book: s.book, meta: s.meta, chapters: s.chapters, embedded: s.embedded, index: s.index,
    seekBase: s.seekBase, local: s.local, rate: s.rate, error: s.error, sleep: s.sleep, fading: s.fading, sleepFade: s.sleepFade,
    skipBack: s.skipBack, skipForward: s.skipForward, seekStep: s.seekStep, surround: s.surround,
    rewindAfterPause: s.rewindAfterPause, jump: s.jump,
    displayTitle: s.book ? displayTitle(s.book.name, s.meta) : '',
    chapterName, chapterNames, chapterIndex, chapterCount, embeddedIndex, fileNames, fileName, hasNextChapter,
  }), [actions, s.book, s.meta, s.chapters, s.embedded, s.index, s.seekBase, s.local, s.rate, s.error,
    s.sleep, s.fading, s.sleepFade, s.skipBack, s.skipForward, s.seekStep, s.surround, s.rewindAfterPause, s.jump, embeddedIndex, chapterName, chapterNames, chapterIndex, chapterCount, fileNames, fileName, hasNextChapter]);

  const prefs = useMemo<PlayerPrefs>(() => ({
    skipBack: s.skipBack, skipForward: s.skipForward, seekStep: s.seekStep, surround: s.surround, rewindAfterPause: s.rewindAfterPause,
  }), [s.skipBack, s.skipForward, s.seekStep, s.surround, s.rewindAfterPause]);

  const tick = useMemo<PlayerTick>(() => ({
    position: s.position, positionAt: s.positionAt, seekPending: s.seekPending,
    duration: s.duration, playing: s.playing, loading: s.loading, recovering: s.recovering,
  }), [s.position, s.positionAt, s.seekPending, s.duration, s.playing, s.loading, s.recovering]);

  const playback = useMemo<Playback>(() => ({ playing: s.playing, loading: s.loading, recovering: s.recovering, duration: s.duration }),
    [s.playing, s.loading, s.recovering, s.duration]);

  return (
    <ActionsCtx.Provider value={actions}>
      <NowCtx.Provider value={s.book?.id}>
        <PrefsCtx.Provider value={prefs}>
          <StableCtx.Provider value={value}>
            <PlaybackCtx.Provider value={playback}>
              <TickCtx.Provider value={tick}>{children}</TickCtx.Provider>
            </PlaybackCtx.Provider>
          </StableCtx.Provider>
        </PrefsCtx.Provider>
      </NowCtx.Provider>
    </ActionsCtx.Provider>
  );
}

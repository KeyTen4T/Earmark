import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { View, Text, Modal, FlatList, ScrollView, useWindowDimensions, ActivityIndicator, Image, Animated, Easing, PanResponder, Platform, AppState, StyleSheet } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { C, R, T, paletteFor, fmtTime, bookFont, accentWash, accentOnWash, hcWash, tint, isDarkTheme } from '../theme';
import { CoverBackdrop } from '../components/CoverBackdrop';
import { Ring, RiseNote, SlideText, useCalm } from '../components/motion';
import { Tap, Cover, Sheet, Lingering, haptic, Button, IconButton, toast, Bar, Pop, FadeIn, SkipIcon, Input, AudioBadges, FocusSwitch, confirmAction, ToastHost } from '../components/ui';
import { Scrubber } from '../components/Scrubber';
import { usePlayback, usePlayer, usePlayerTick } from '../player/PlayerContext';
import { chapterNumbers, chapterRows, fileRows, fmtLength } from '../chapter-names';
import { chapterAt, chapterBounds } from '../chapters/embedded';
import { BookStrip, useChapterLengths, useChapterSpan } from '../components/BookStrip';
import { chapterTitle, type TBFile, type TBTorrent } from '../torbox';
import { getHcToken, getLink, linkBook, unlink, updateLinkRange, deleteHardcoverBook, setUserBookRating, searchBooks, subscribeHcSyncError, subscribeHcRangeFinished, HcBook, HcLink, HcSyncError } from '../hardcover';
import { effectiveRange, hasRange, rangeSummary, type HcRange } from '../hardcover-math';
import { Stars } from '../components/Stars';
import { ratingAfterTap } from '../shelf';
import { queueRating } from '../rating-queue';
import { CoverPicker } from '../components/CoverPicker';
import { DetailsEditor } from '../components/DetailsEditor';
import { QuizSheet } from '../components/QuizSheet';
import { PreviouslyBar, PreviouslySheet } from '../components/PreviouslySheet';
import { FinishBar, SeriesEndingCard } from '../components/Ending';
import { NEAR_END } from '../ending';
import { BedtimeBar, BedtimeSheet, FadeBar } from '../components/BedtimeSheet';
import { StorySheet } from '../components/StorySheet';
import { AskSheet } from '../components/AskSheet';
import { WhoSheet } from '../components/WhoSheet';
import type { WhoSpot } from '../whos-this-source';
import { findCover } from '../covers';
import { MarkReadSheet } from '../components/MarkReadSheet';
import { bookSeries, onSeriesShelf, shareSeriesShelf } from '../series-shelf';
import type { ReadElsewhere } from '../reading-history';
import { sameBook } from '../year-review';
import { ClipsSheet, ReturnBar, useClipButton, useReturnSpot } from '../components/ClipsSheet';
import { DownloadControls } from '../components/DownloadControls';
import { storyPlace } from '../story';
import { displayAuthor } from '../book-name';
import { ReadalongSheet, useReadalongJob } from '../components/ReadalongSheet';
import { ReadalongView } from '../components/ReadalongView';
import { useReadStyle } from '../use-read-style';
import { readalongTime, readalongSeekTarget } from '../player/seekbase';
import { seekAllowed, CHROME_IDLE_MS, CHROME_HIDE_MS, CHROME_SHOW_MS } from '../player/idle-chrome';
import type { SeekModel } from '../readalong/mp3seek';
import { loadReadalongEffective, loadReadElsewhere } from '../storage';
import type { BookMeta } from '../storage';
import { effectiveReadalong, type ReadalongRecord } from '../readalong/anchors';
import { readalongBridge } from '../readalong/desktop';
import { serverConfigured } from '../readalong/server';
import { checkPendingForBook, checkPartialForBook, titleBuildingNow } from '../readalong/background';
import { onPartial } from '../readalong/partials';
import { getJobBook, jobActive } from '../readalong/job';
import { buildProgress, serverState, type BuildProgress } from '../readalong/build-progress';
import { onSyncApplied } from '../sync';
import { useLayout, isTV } from '../layout';
import { outputMode } from '../surround';
import { useHasAiKey } from '../use-ai-key';
import { useEscape } from '../escape';
import { playerPanes } from '../player/panes';
import { CHAPTER_FADE_SECONDS, FADE_SECONDS } from '../bedtime';
import { CarMode } from './CarMode';
import { appPage, MINI_COVER, miniCover, PLAYER_CARET, PLAYER_CARET_ROOM, PLAYER_CARET_SPOT, type PlayerBarSheet } from '../components/Chrome';
import { PULL_SHARE, closesPlayer, flight, isPullDown, spotAt, type Spot } from '../player/dismiss';
import { PullPage } from '../components/PullPage';

/**
 * Where a square view is laid out on its full-screen page, or null when it can't be told. Laid out, not drawn: a pull
 * under way makes no difference, nor does the player being in a window of its own.
 */
function spotOf(view: View | null, page: View | null, done: (s: Spot | null) => void) {
  if (!view || !page) return done(null);
  view.measureLayout(page, (x, y, w) => done(spotAt(x, y, w)), () => done(null));
}

/** Where a pull may begin: the `nativeID`s of the player's header and of the space around its cover. */
const PULL_ZONES = ['pull-header', 'pull-art'];
/** One glide for both ways, quick off the mark and soft at the end. */
const GLIDE = { duration: 380, easing: Easing.bezier(0.25, 0.1, 0.1, 1), useNativeDriver: true };
/** The player opens after this even if it was never told that it is ready. */
const OPEN_ANYWAY_MS = 400;

/**
 * Opening the phone's player is closing it backwards: its cover grows out of the mini player's while the page fades in
 * around it. The page is built first, unseen, and only then moves: building it takes a few frames, which showed as jitter.
 *
 * Closing the phone's player: pulled down it follows the finger, and let go it gives way while its cover flies into the
 * mini player's. The arrow and Back close it the same way. Without a cover on screen (reading along) it slides off below.
 */
function usePullDown({ on, visible, drawn, height, coverScale, onClose }: {
  on: boolean; visible: boolean; drawn: boolean; height: number; /** How large the cover is drawn: it shrinks while paused. */ coverScale: number; onClose: () => void;
}) {
  const calm = useCalm();
  const drag = useRef(new Animated.Value(0)).current; // how far the page is pulled down
  const fly = useRef(new Animated.Value(0)).current; // 0 to 1 as the cover goes to the mini player
  const to = useRef({ x: new Animated.Value(0), y: new Animated.Value(0), shrink: new Animated.Value(0) }).current;
  const art = useRef<View>(null);
  const page = useRef<View>(null);
  // Both covers' places, taken as a pull begins, so that letting go need not wait.
  const rest = useRef<Spot | null>(null);
  const mini = useRef<Spot | null>(null);
  const leaving = useRef(false);
  const there = useRef(new Animated.Value(0)).current; // 0 while the page is being built
  const waiting = useRef<Set<'window' | 'cover'> | null>(null); // what the opening still waits for; null once it has begun
  const pulledAt = useRef(0);
  const now = useRef({ height, coverScale, onClose, calm });
  now.current = { height, coverScale, onClose, calm };

  // Back in place once it is gone, or as it opens again.
  useLayoutEffect(() => {
    if (!visible && drawn) return;
    drag.stopAnimation();
    fly.stopAnimation();
    drag.setValue(0);
    fly.setValue(0);
    leaving.current = false;
    if (!visible) return;
    const plain = !on || now.current.calm;
    there.setValue(plain ? 1 : 0);
    waiting.current = plain ? null : new Set(['window', 'cover']);
    if (plain) return;
    const id = setTimeout(() => rise(), OPEN_ANYWAY_MS);
    return () => clearTimeout(id);
  }, [visible, drawn, on]);

  const rise = useRef(() => {
    if (!waiting.current || leaving.current) return;
    waiting.current = null;
    measure(() => {
      if (leaving.current) return;
      const way = art.current && wayTo(0);
      if (way) fly.setValue(1); else drag.setValue(now.current.height);
      there.setValue(1);
      Animated.timing(way ? fly : drag, { ...GLIDE, toValue: 0 }).start();
    });
  }).current;
  /** The window is up, or the cover has its picture. With both, one more frame lets the page be drawn before it moves. */
  const ready = useRef((what: 'window' | 'cover') => {
    waiting.current?.delete(what);
    if (what === 'window' && !art.current) waiting.current?.clear(); // reading along: there is no cover to wait for
    if (waiting.current?.size === 0) requestAnimationFrame(() => requestAnimationFrame(() => rise()));
  }).current;

  /** Aims the cover, on a page pulled down this far, at the mini player's. False when either's place is unknown. */
  const wayTo = (pulled: number): boolean => {
    const from = rest.current, mine = mini.current;
    const way = flight(from && { x: from.x, y: from.y + pulled, size: from.size * now.current.coverScale }, mine && { ...mine, size: MINI_COVER });
    if (!way) return false;
    to.x.setValue(way.x);
    to.y.setValue(way.y);
    to.shrink.setValue(way.scale - 1);
    return true;
  };

  const measure = (done?: () => void) => {
    rest.current = mini.current = null;
    spotOf(miniCover.current, appPage.current, (s) => { mini.current = s; });
    spotOf(art.current, page.current, (s) => { rest.current = s; done?.(); });
  };
  const leave = useRef((pulled: number) => {
    if (leaving.current) return;
    leaving.current = true;
    if (now.current.calm) return now.current.onClose();
    const end = () => now.current.onClose();
    let begun = false;
    const go = () => {
      if (begun) return;
      begun = true;
      there.setValue(1);
      if (!art.current || !wayTo(pulled)) {
        Animated.timing(drag, { toValue: now.current.height, duration: 220, easing: Easing.in(Easing.quad), useNativeDriver: true }).start(end);
        return;
      }
      Animated.timing(fly, { ...GLIDE, toValue: 1 }).start(end);
    };
    if (pulled > 0 && mini.current && (rest.current || !art.current)) return go();
    setTimeout(go, 150); // it closes even if the measuring never answers
    if (pulled > 0) spotOf(miniCover.current, appPage.current, (s) => { mini.current = s; go(); });
    else measure(go);
  }).current;

  /** Back up, going on at the finger's speed (`vy`, per ms), and without a bounce: past the top there is nothing to show. */
  const back = (vy = 0) => Animated.spring(drag, { toValue: 0, velocity: Math.max(-3, Math.min(3, vy)) * 1000, stiffness: 260, damping: 32, mass: 1,
    overshootClamping: true, useNativeDriver: true }).start();
  const pan = useRef(PanResponder.create({
    onMoveShouldSetPanResponder: (_e, g) => !leaving.current && isPullDown(g.dx, g.dy),
    onPanResponderGrant: () => measure(),
    onPanResponderMove: (_e, g) => { if (!leaving.current) drag.setValue(Math.max(0, g.dy)); },
    onPanResponderRelease: (_e, g) => {
      pulledAt.current = Date.now();
      if (closesPlayer(g.dy, g.vy, now.current.height)) { haptic(); leave(Math.max(0, g.dy)); } else back(g.vy);
    },
    onPanResponderTerminate: () => { if (!leaving.current) back(); },
  })).current;

  const parts = useRef({
    // Everything but the cover fades out as it flies: the text and buttons at once, then the page behind them. The other
    // way round when opening, so the player's text never lies over the Library's.
    fade: fly.interpolate({ inputRange: [0, 0.35], outputRange: [1, 0], extrapolate: 'clamp' }),
    backFade: fly.interpolate({ inputRange: [0.25, 0.9], outputRange: [1, 0], extrapolate: 'clamp' }),
    /** The plain page behind the player: it hides the app as the player opens, and is gone at the first pull. */
    behind: Animated.multiply(there, Animated.multiply(drag.interpolate({ inputRange: [0, 1], outputRange: [1, 0], extrapolate: 'clamp' }),
      fly.interpolate({ inputRange: [0, 0.01], outputRange: [1, 0], extrapolate: 'clamp' }))),
    cover: [{ translateX: Animated.multiply(fly, to.x) }, { translateY: Animated.multiply(fly, to.y) }, { scale: Animated.add(1, Animated.multiply(fly, to.shrink)) }],
  }).current;
  /** In a browser, letting go of the mouse after a pull is also a click on what is under it; that one is ignored. */
  const unlessPulled = (press: () => void) => () => { if (Date.now() - pulledAt.current > 100) press(); };
  /** For `PullPage`, which moves the page without this hook: `drag` stays 0 there. */
  const native = useRef({
    onPullStart: () => measure(),
    onPullEnd: (e: { nativeEvent: { pulled: number; close: boolean } }) => { if (e.nativeEvent.close) { leaving.current = true; haptic(); } },
    // Android runs the way to the mini player by itself, through these same values.
    onFly: Animated.event([{ nativeEvent: { progress: fly, x: to.x, y: to.y, shrink: to.shrink } }], { useNativeDriver: true }),
    onFlown: () => now.current.onClose(),
  }).current;
  return { drag, there, ready, art, page, native, pan: PullPage ? {} : pan.panHandlers, close: () => leave(0), unlessPulled, ...parts };
}

/** Its own tag, so leaving car mode does not end it, nor the other way round. */
const READING_AWAKE_TAG = 'earmark-read-along';

const RATES = [0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];
const SLEEP = [5, 15, 30, 45, 60, 90];

// One toast a session for the first Hardcover sync failure; later ones only light up the pill.
let hcFailureToasted = false;

// Immersive reading. While `active`, no input for CHROME_IDLE_MS fades the player's chrome out and
// then drops it from the layout; any input fades it back and restarts the timer. `poke` is called
// from every input; `revealedAt` is a ref so the tap that reveals the chrome can be told apart from
// one that should seek within the same touch.
function useIdleChrome(active: boolean) {
  const [hidden, setHidden] = useState(false);       // the fade-out has begun
  const [collapsed, setCollapsed] = useState(false); // the fade-out finished: out of layout
  const opacity = useRef(new Animated.Value(1)).current;
  const activeRef = useRef(active); activeRef.current = active;
  const hiddenRef = useRef(false); hiddenRef.current = hidden;
  const collapsedRef = useRef(false); collapsedRef.current = collapsed;
  const revealedAt = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Bumped on every reveal; a hide animation only collapses the layout if its generation is current,
  // so a reveal that lands as the fade finishes cannot be undone by the stale completion.
  const generation = useRef(0);

  const stopTimer = useCallback(() => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
  }, []);

  const show = useCallback(() => {
    stopTimer();
    if (!hiddenRef.current && !collapsedRef.current) return; // already shown
    generation.current++;
    setCollapsed(false);
    setHidden(false);
    revealedAt.current = Date.now();
    opacity.setValue(0);
    Animated.timing(opacity, { toValue: 1, duration: CHROME_SHOW_MS, useNativeDriver: true }).start();
  }, [opacity, stopTimer]);

  const schedule = useCallback(() => {
    stopTimer();
    const g = generation.current;
    timer.current = setTimeout(() => {
      timer.current = null;
      setHidden(true);
      Animated.timing(opacity, { toValue: 0, duration: CHROME_HIDE_MS, useNativeDriver: true })
        .start(({ finished }) => { if (finished && g === generation.current) setCollapsed(true); });
    }, CHROME_IDLE_MS);
  }, [opacity, stopTimer]);

  const poke = useCallback(() => {
    if (!activeRef.current) return;
    show();
    schedule();
  }, [show, schedule]);

  useEffect(() => {
    if (!active) {
      // Leaving the eligible state shows everything again at once and cancels the timer.
      stopTimer();
      generation.current++;
      if (hiddenRef.current || collapsedRef.current) {
        setCollapsed(false);
        setHidden(false);
        revealedAt.current = Date.now();
        opacity.setValue(1);
      }
      return;
    }
    schedule();
    return stopTimer;
  }, [active, schedule, stopTimer, opacity]);

  return { hidden, collapsed, opacity, poke, revealedAt };
}

export function PlayerScreen({ visible, openSheet, onSheetOpened, onClose, onMeta, ending }: {
  /** The page of a finished book, shown over the player. */
  ending?: React.ReactNode; visible: boolean; openSheet?: PlayerBarSheet; onSheetOpened?: () => void; onClose: () => void; onMeta: (all: Record<string, BookMeta>) => void;
}) {
  const p = usePlayer();
  const t = usePlayback(); // never usePlayerTick here: what follows the playhead is a component of its own, below
  const drawn = useLinger(visible);
  const chapterStart = p.embedded && t.duration > 0 ? chapterBounds(p.embedded, p.embeddedIndex, t.duration).start : 0;
  const { height, fontScale } = useWindowDimensions();
  // Large system text needs wider buttons in the speed and sleep sheets.
  const perRow = (n: number) => (fontScale > 1.3 ? Math.ceil(n / 2) : n);
  const cell = (n: number) => Math.floor((width - 40 - 10 * (perRow(n) - 1)) / perRow(n));
  const [paneRest, setPaneRest] = useState(0); // height of the two-pane player's title and controls, measured
  // Inside an Android Modal neither the app-level insets nor SafeAreaView reliably report the
  // navigation bar, and a three-button bar (48dp) then covers the bottom row. Reserve at least that
  // much on Android whatever the insets say; on gesture phones it is just a little extra space. A TV
  // has no navigation bar, so it keeps the desktop-like inset only.
  const appInsets = useSafeAreaInsets();
  const bottomPad = 16 + Math.max(appInsets.bottom, !isTV && Platform.OS === 'android' ? 48 : 0);
  const { dialogWidth: width, wide, width: windowWidth } = useLayout(); // the player is a centred column on desktop
  const aiOn = useHasAiKey();
  const [sheet, setSheet] = useState<null | 'chapters' | 'speed' | 'sleep' | 'hardcover' | 'menu' | 'cover' | 'details' | 'readalong' | 'quiz' | 'clips' | 'previously' | 'story' | 'who' | 'bedtime' | 'ask'>(null);
  const [whoSpot, setWhoSpot] = useState<WhoSpot | null>(null);
  const [clipNote, setClipNote] = useState<string | null>(null); // the clip whose note the sheet opens on
  const clip = useClipButton();
  // Motion (1.3.42): on a wide screen the player rises into place, a press of play sends out a ring, a skip says how far it went.
  const calm = useCalm();
  const pulls = !wide && !isTV; // a phone's player can be pulled down, and opens its own way
  const rise = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (!visible || calm || pulls) return;
    rise.setValue(0);
    Animated.spring(rise, { toValue: 1, speed: 14, bounciness: 4, useNativeDriver: true }).start();
  }, [visible]);
  const [playPress, setPlayPress] = useState(0);
  const [skipNote, setSkipNote] = useState({ n: 0, dir: 1, total: 0, at: 0 });
  const skipBy = (s: number) => {
    p.skip(s);
    const dir = s < 0 ? -1 : 1;
    // Presses in quick succession add up: three taps say "+1:30".
    setSkipNote((o) => {
      const now = Date.now();
      return { n: o.n + 1, dir, total: o.dir === dir && now - o.at < 1500 ? o.total + Math.abs(s) : Math.abs(s), at: now };
    });
  };
  const skipText = `${skipNote.dir < 0 ? '−' : '+'}${skipNote.total < 60 ? `${skipNote.total} s` : fmtTime(skipNote.total)}`;
  const skipRise = (dir: number) => (
    <RiseNote trigger={skipNote.dir === dir ? skipNote.n : null} hold={500} style={{ position: 'absolute', top: -12, left: -20, right: -20, alignItems: 'center' }}>
      <Text style={{ color: C.accent, fontSize: 12, fontWeight: '700', fontVariant: ['tabular-nums'] }}>{skipText}</Text>
    </RiseNote>
  );
  const [chaptersSignal, setChaptersSignal] = useState(0); // bumped to scroll the desktop pane to the current chapter
  const [hcLink, setHcLink] = useState<HcLink | null | undefined>(undefined);
  const [hcError, setHcError] = useState<HcSyncError | null>(null);
  const [hcOn, setHcOn] = useState(false);
  const [nextBook, setNextBook] = useState<{ title: string; userBookId: number; fromIndex: number; toIndex: number; rating?: number } | null>(null);
  const nextBookRef = useRef(nextBook); nextBookRef.current = nextBook;
  const nextBookRate = useRef(0);
  const [startNewRange, setStartNewRange] = useState<HcRange | null>(null);
  const [readalongRecord, setReadalongRecord] = useState<ReadalongRecord | null>(null);
  // Every finished sync re-reads the record. Keep the object we already have when nothing in it
  // changed: the text view reloads the whole EPUB (seconds of blank screen) for a new record.
  const keepRecord = (r: ReadalongRecord | null) =>
    setReadalongRecord((prev) => (prev && r && JSON.stringify(prev) === JSON.stringify(r) ? prev : r));
  // A piece of a running build: it must not push out a finished record that already covers it.
  const keepPartial = (r: ReadalongRecord) =>
    setReadalongRecord((prev) => {
      const next = prev && !prev.partial ? effectiveReadalong(prev, r) : r;
      return prev && JSON.stringify(prev) === JSON.stringify(next) ? prev : next;
    });
  // How far the server is with this book's build, for the bar above the text.
  const [serverBuild, setServerBuild] = useState<BuildProgress | null>(null);
  const keepBuild = (b: BuildProgress | null) =>
    setServerBuild((prev) => (prev?.label === b?.label && prev?.value === b?.value ? prev : b));
  const textOnScreen = useRef(false); // the poll runs faster while the bar can be seen
  const pollBuild = useRef<() => void>(() => {});
  const [artBox, setArtBox] = useState(0); // height left for the cover, measured below
  const [showText, setShowText] = useState(false);
  const readStyle = useReadStyle();
  const [carMode, setCarMode] = useState(false);
  const carDrawn = useLinger(carMode);
  const [appActive, setAppActive] = useState(AppState.currentState !== 'background');
  const readalong = readalongBridge();
  const readalongJob = useReadalongJob();
  const [serverReady, setServerReady] = useState(false);

  // Escape closes this screen, but only when no Sheet inside it is on top of the escape stack.
  useEscape(onClose, visible, true);
  // Closing the player closes car mode with it; a book swap meanwhile leaves car mode closed too.
  useEffect(() => { if (!visible) setCarMode(false); }, [visible]);
  // A PlayerBar control asks for the player to open with one of its sheets already showing. On
  // desktop there is no chapters sheet: the chapters button focuses the right pane instead.
  useEffect(() => {
    if (!visible || !openSheet) return;
    if (wide && openSheet === 'chapters') {
      setShowText(false);
      setChaptersSignal((n) => n + 1);
    } else {
      setSheet(openSheet);
    }
    onSheetOpened?.();
  }, [visible, openSheet, wide]);

  // The artwork leans in while the book is playing and settles back when paused.
  const artScale = useRef(new Animated.Value(t.playing ? 1 : 0.86)).current;
  useEffect(() => {
    Animated.spring(artScale, { toValue: t.playing ? 1 : 0.86, useNativeDriver: true, damping: 14, stiffness: 140, mass: 0.9 }).start();
  }, [t.playing]);

  useEffect(() => {
    if (!visible || !p.book) return;
    getHcToken().then((t) => setHcOn(!!t));
    // The same link again must not redraw the player, which is on its way in just now.
    getLink(p.book.id).then((l) => setHcLink((prev) => (prev && l && JSON.stringify(prev) === JSON.stringify(l) ? prev : l ?? null)));
  }, [visible, p.book?.id]);

  useEffect(() => {
    setNextBook(null);
    setStartNewRange(null);
  }, [p.book?.id]);

  // When a range link reaches its end, syncProgress marks that book Read on Hardcover and fires this
  // once. Offer the file(s) after the old range as the next book, both in a toast and a player pill.
  useEffect(() => {
    if (!visible || !p.book) return;
    const bookId = p.book.id;
    return subscribeHcRangeFinished((e) => {
      if (e.torrentId !== bookId) return;
      setHcLink((cur) => (cur && cur.userBookId === e.link.userBookId ? { ...cur, finished: true } : cur));
      setNextBook({ title: e.link.title, userBookId: e.link.userBookId, ...e.nextRange });
      const open = () => { setStartNewRange(e.nextRange); setSheet('hardcover'); };
      toast(`${e.link.title} marked read on Hardcover. Link the next book?`, 'ok', open);
    });
  }, [visible, p.book?.id]);

  const markFinished = async () => {
    const file = p.chapters[p.index];
    const closing = !!(p.book && bookSeries(p.book, p.meta)?.books.find((b) => b.fileId === file?.id)) || p.index === p.chapters.length - 1;
    const near = closing && t.duration > 0 && p.positionNow() / t.duration >= NEAR_END;
    if (!near && !(await confirmAction('Mark as finished?', `${p.fileName || p.displayTitle} goes on the Finished shelf.`, 'Mark as finished'))) return;
    setSheet(null);
    p.finishBook();
  };

  const rateFinishedBook = async (star: number) => {
    const cur = nextBookRef.current;
    if (!cur) return;
    const before = cur.rating;
    const next = ratingAfterTap(before, star);
    const mine = ++nextBookRate.current;
    const updated = { ...cur, rating: next };
    nextBookRef.current = updated;
    setNextBook((n) => (n && n.userBookId === cur.userBookId ? updated : n));
    try {
      const sent = await queueRating(cur.userBookId, next ?? null, setUserBookRating);
      if (sent && mine === nextBookRate.current) toast(next != null ? `Rated ${next} on Hardcover` : 'Rating cleared on Hardcover');
    } catch (e: any) {
      if (mine === nextBookRate.current && nextBookRef.current?.userBookId === cur.userBookId) {
        nextBookRef.current = { ...updated, rating: before };
        setNextBook((n) => (n && n.userBookId === cur.userBookId ? { ...n, rating: before } : n));
      }
      toast(e?.message ?? 'Could not save rating on Hardcover', 'err');
    }
  };

  // Hardcover sync failures: the Track pill turns red and the link sheet explains; the first one this
  // session also gets a toast. Cleared when a later update succeeds.
  useEffect(() => subscribeHcSyncError((e) => {
    setHcError(e);
    if (e && !hcFailureToasted) {
      hcFailureToasted = true;
      toast('Hardcover didn’t accept the progress update; will keep trying.', 'err');
    }
  }), []);

  useEffect(() => { // the saved record drives the Read pill / text view (a phone has no desktop bridge)
    if (!p.book) return;
    setReadalongRecord(null);
    setServerBuild(null);
    setShowText(false);
  }, [p.book?.hash]);

  // Look the record up again whenever the player opens and after a sync that brought something, because a read-along
  // made on the desktop arrives through sync while this book may already be loaded. A partial (a
  // build still running) is used until the final record arrives.
  useEffect(() => {
    if (!p.book || !visible) return;
    const hash = p.book.hash;
    let alive = true;
    const reload = () => { loadReadalongEffective(hash).then((r) => { if (alive) keepRecord(r); }, () => {}); };
    reload();
    const unsubscribe = onSyncApplied(reload);
    return () => { alive = false; unsubscribe(); };
  }, [p.book?.hash, visible]);

  useEffect(() => { // a configured server means the Read pill can start a build
    if (!visible) return;
    let alive = true;
    serverConfigured().then((ok) => { if (alive) setServerReady(ok); }, () => { if (alive) setServerReady(false); });
    return () => { alive = false; };
  }, [visible]);

  useEffect(() => { // picking up a book checks for a server build that finished while away
    if (!p.book || !visible) return;
    const hash = p.book.hash;
    let alive = true;
    checkPendingForBook(hash)
      .then(() => loadReadalongEffective(hash).then((r) => { if (alive) keepRecord(r); }, () => {}))
      .catch(() => {});
    return () => { alive = false; };
  }, [p.book?.hash, visible]);

  useEffect(() => { // a finished build (this book or another) refreshes the record for the pill
    if (!p.book || readalongJob.status !== 'done') return;
    loadReadalongEffective(p.book.hash).then((r) => keepRecord(r), () => {});
  }, [readalongJob.status, p.book?.hash]);

  // While the player is visible, poll a pending server job (every 15 s with the text on screen, else
  // once a minute) so a long build shows its progress as the text arrives, not only when it finishes.
  // When the job finishes the same tick picks up the final record.
  useEffect(() => {
    if (!p.book || !visible || !appActive) return;
    const hash = p.book.hash;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let lastPartialDone = 0;
    const tick = async () => {
      timer = undefined;
      if (!alive || !appActive) return;
      const res = await checkPartialForBook(hash, lastPartialDone, (partial) => {
        if (alive) keepPartial(partial);
      });
      if (!alive) return;
      lastPartialDone = res.partialDone;
      if (res.job) {
        const now = await titleBuildingNow(res.job).catch(() => null);
        if (!alive) return;
        keepBuild(buildProgress(serverState(res.job, now)));
      }
      else if (!res.hadJob) keepBuild(null); // otherwise the server is out of reach: keep the last bar
      if (res.hadJob && !res.running) {
        await checkPendingForBook(hash).catch(() => {});
        loadReadalongEffective(hash).then((r) => { if (alive) keepRecord(r); }, () => {});
        lastPartialDone = 0;
      }
      // Keep ticking even with no job: a build started from the sheet while this screen stays open
      // must still get its partials. Without a pending job a tick only reads local storage.
      if (alive) timer = setTimeout(tick, textOnScreen.current ? 15_000 : 60_000);
    };
    // Soon after opening, so text that is already waiting shows without a minute's delay.
    timer = setTimeout(tick, 3_000);
    // Check at once instead of waiting for the timer. Without a timer a check is already under way.
    pollBuild.current = () => { if (timer) { clearTimeout(timer); void tick(); } };
    return () => { alive = false; pollBuild.current = () => {}; if (timer) clearTimeout(timer); };
  }, [p.book?.hash, visible, appActive]);

  useEffect(() => { if (showText) pollBuild.current(); }, [showText]); // opening the text wants the bar now

  useEffect(() => { // a fresh partial (desktop build or server poll) updates the record live
    return onPartial((hash, partial) => {
      if (p.book && hash === p.book.hash.toLowerCase()) keepPartial(partial);
    });
  }, [p.book?.hash]);

  useEffect(() => { // removing the record (via Manage) puts the artwork back
    if (!readalongRecord) setShowText(false);
  }, [readalongRecord]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => setAppActive(next !== 'background'));
    return () => sub.remove();
  }, []);

  // With a Xing seek map, the read-along works in true audio time: the highlight follows the
  // converted clock and a tap seeks to the player-time that lands on those words. Android seeks
  // with media3, the desktop/web build with Chromium's ffmpeg demuxer; every other consumer of
  // p.position keeps the reported time unchanged.
  const raFileId = p.chapters[p.index]?.id ?? -1;
  const raSeek = readalongRecord?.files.find((f) => f.id === raFileId)?.seek ?? null;
  const raModel: SeekModel | null = Platform.OS === 'android' ? 'media3' : Platform.OS === 'web' ? 'ffmpeg' : null;
  // Where to start a new build: the current chapter and its true audio seconds (falls back to the
  // raw position when there is no seek map/model).
  const startAt = () => {
    const seconds = readalongTime(raSeek, raModel, p.seekBase, p.positionNow());
    return raFileId >= 0 && Number.isFinite(seconds) && seconds >= 0 ? { fileId: raFileId, seconds } : undefined;
  };

  // The desktop split: what the right pane holds, or no second pane for a one-file book with no
  // read-along. Pure logic, in src/player/panes.ts so the test runner covers it.
  const panes = playerPanes({ wide, chapterCount: p.chapterCount, hasReadalong: !!readalongRecord, showText });
  // The right pane's content and its heading. The title is the same text the chapters Sheet shows.
  const showingText = panes.right === 'text' && !!readalongRecord;
  // In the single column, reading puts the text above a compacted controls block. Never true in the
  // desktop two-pane split (that pane renders `controls(true)`, always full size).
  const reading = showText && !!readalongRecord;
  textOnScreen.current = reading || showingText;
  const localBuild = p.book && getJobBook() === p.book.hash.toLowerCase() ? buildProgress(readalongJob) : null;
  // Nobody touches the screen while reading along, so the phone would go to sleep mid-page. Only while the book
  // plays: a paused one left open lets the screen turn off as usual.
  const keepAwake = visible && (reading || showingText) && t.playing;
  useEffect(() => {
    if (!keepAwake) return;
    activateKeepAwakeAsync(READING_AWAKE_TAG).catch(() => {});
    return () => { deactivateKeepAwake(READING_AWAKE_TAG).catch(() => {}); };
  }, [keepAwake]);
  // Immersive reading is eligible only in the full player, with the text showing and no sheet open.
  // Car mode is a separate full-screen layer, so the fade is suspended while it is up. Not on a TV:
  // only a touch (or, on the web, the mouse and keys) brings the chrome back, and a remote sends
  // neither, so the controls would be gone for good. Nor in a wide window, which has room for the player beside the text.
  const pull = usePullDown({ on: pulls, visible, drawn, height, coverScale: t.playing ? 1 : 0.86, onClose });
  // On Android the page moves by itself, so nothing that keeps JavaScript busy can hold it up.
  const PageMover = (pulls && PullPage ? PullPage : React.Fragment) as React.ComponentType<any>;
  const mover = pulls && PullPage ? { style: { flex: 1 }, zones: PULL_ZONES, behind: 'pull-behind', closeAt: height * PULL_SHARE, cover: 'pull-cover', landing: 'mini-cover', coverScale: t.playing ? 1 : 0.86, calm, ...pull.native } : null;
  const PageBox = (pulls ? View : SafeAreaView) as typeof SafeAreaView;
  // Made once: a new one on each redraw would take the place of one that is moving, which shows as a stutter.
  const pageMoves = useRef({
    opacity: rise.interpolate({ inputRange: [0, 1], outputRange: [0.4, 1], extrapolate: 'clamp' }),
    transform: [
      { translateY: Animated.add(rise.interpolate({ inputRange: [0, 1], outputRange: [70, 0] }), pull.drag) },
      { scale: rise.interpolate({ inputRange: [0, 1], outputRange: [0.94, 1] }) },
    ],
  }).current;
  const chromeActive = visible && (reading || showingText) && sheet === null && !carMode && !wide;
  const { hidden: chromeHidden, collapsed: chromeCollapsed, opacity: chromeOpacity, poke: chromePoke, revealedAt } = useIdleChrome(chromeActive);
  const chromeFade = useRef(Animated.multiply(chromeOpacity, pull.fade)).current;

  // The touch that reveals the chrome must not also seek (paragraphs are tap-to-seek). `touchHidden`
  // records whether the chrome was hidden when this touch began, before `poke` reveals it, and
  // `revealedAt` covers a tap just after a reveal — both refs, so they hold within one touch.
  const chromeHiddenRef = useRef(false); chromeHiddenRef.current = chromeHidden;
  const touchHidden = useRef(false);
  const canSeek = useCallback(() => seekAllowed(touchHidden.current, revealedAt.current, Date.now()), [revealedAt]);
  // The "Back to current" chip keeps working while the chrome is hidden, but its tap must not bring
  // the chrome back. The chip's wrapper sets this flag on touch start (which bubbles child-first);
  // the root handler below then skips the poke. Only set while hidden, so a tap on a visible chip is
  // an ordinary input.
  const chipTouched = useRef(false);
  const onChipTouch = useCallback(() => {
    if (chromeHiddenRef.current) chipTouched.current = true;
  }, []);
  const onRootTouchStart = useCallback(() => {
    p.touch(); // awake, as far as bedtime mode is concerned
    if (chipTouched.current) { chipTouched.current = false; return; } // the chip's tap: stay hidden
    touchHidden.current = chromeHiddenRef.current;
    chromePoke();
  }, [chromePoke, p.touch]);

  // The sleep timer is about to stop the book: the way to put it off must be on the screen.
  useEffect(() => { if (p.fading) chromePoke(); }, [p.fading, chromePoke]);

  // On the web, moving the mouse, wheeling and pressing a key are input too. Added only while the
  // player is visible; the keydown listener does not consume the event, so the app's space/arrow
  // shortcuts and Escape keep working.
  useEffect(() => {
    if (Platform.OS !== 'web' || !visible) return;
    const w = globalThis as any;
    const onAny = () => chromePoke();
    w.addEventListener?.('mousemove', onAny);
    w.addEventListener?.('wheel', onAny, { passive: true });
    w.addEventListener?.('keydown', onAny);
    return () => {
      w.removeEventListener?.('mousemove', onAny);
      w.removeEventListener?.('wheel', onAny);
      w.removeEventListener?.('keydown', onAny);
    };
  }, [visible, chromePoke]);

  if (!p.book || !drawn) return null;
  const book = p.book;
  const [c1] = paletteFor(p.displayTitle);
  // The cover takes whatever height is left once the title, scrubber, controls and buttons are laid
  // out, so the whole player fits on short phone screens.
  const art = Math.max(120, Math.min(width - 64, artBox ? artBox - 16 : height * 0.4, 380));

  const twoPane = panes.twoPane;
  // The left pane stays a comfortable fixed width; the cover is scaled to fit it rather than filling it.
  const paneWidth = Math.min(430, Math.max(370, Math.round(windowWidth * 0.34)));
  // A TV at 1080p is only 540 units tall: there the pane's fixed rows (header, title, scrubber,
  // compact transport, pills: about 400) leave little for the cover, so it shrinks and the transport
  // goes compact. Otherwise the transport and pills fall below the screen, behind a scroll.
  const shortPane = height < 640;
  // The cover gets exactly what the measured title and controls leave (they vary: a two-line title,
  // an error banner). Fixed rows: top padding 6, header 46, cover margins 10, pane padding 8.
  const paneArt = shortPane
    ? Math.max(88, Math.min(paneWidth - 48, paneRest ? height - appInsets.top - bottomPad - 70 - paneRest - 6 : height - 410))
    : Math.max(140, Math.min(paneWidth - 48, height * 0.42, 340));
  const paneTitle = showingText ? 'Read along' : `${p.chapterCount} chapter${p.chapterCount === 1 ? '' : 's'}`;

  const bookCover = { title: p.displayTitle, uri: p.meta.cover ?? hcLink?.image };
  const readalongView = () => (
    <LiveReadalong seek={raSeek} model={raModel}
      audioHash={book.hash}
      record={readalongRecord!}
      fileId={p.chapters[p.index]?.id ?? -1}
      build={localBuild ?? serverBuild}
      onSeek={(seconds) => p.seek(readalongSeekTarget(raSeek, raModel, seconds))}
      onManage={(readalong || serverReady) ? () => setSheet('readalong') : undefined}
      onWho={(para, current) => { setWhoSpot({ fileId: p.chapters[p.index]?.id ?? -1, para, current }); setSheet('who'); }}
      chromeHidden={chromeCollapsed}
      canSeek={canSeek}
      onChipTouch={onChipTouch}
      look={readStyle}
      cover={bookCover}
      // The height the text has once the chrome is out of the layout: see the page's own padding below.
      fullHeight={twoPane ? undefined : height - 6 - appInsets.top - bottomPad - 8}
      onReveal={chromePoke}
    />
  );

  // The top row is the same in both layouts; on desktop there is no chapters button, because
  // the chapter list lives in the right pane, not a sheet.
  const menuButton = <IconButton label="More for this book" name="ellipsis-horizontal" onPress={() => setSheet('menu')} size={22} />;
  const closePage = pulls ? pull.close : onClose;
  // In a desktop window the caret that closes the player stands where the bar's caret opened it, not in the header.
  const closeInCorner = wide && !isTV;
  const headerRow = (desktop: boolean) => (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
      {closeInCorner ? <View style={{ width: 42, height: 46 }} /> // as wide as the menu button, so the title stays in the middle
        : <IconButton label="Close player" name="chevron-down" onPress={pull.unlessPulled(closePage)} size={26} />}
      <View style={{ alignItems: 'center', flex: 1 }}>
        <Text style={[T.label, { color: tint(0.65) }]}>Now playing</Text>
        <SlideText value={`${p.fileName ? `${p.fileName} · ` : ''}Chapter ${p.chapterIndex + 1} of ${p.chapterCount}`}
          style={{ color: C.text, fontWeight: '600', fontSize: 13, marginTop: 2, textAlign: 'center' }} />
      </View>
      {/* The menu also opens from the cover, which nothing on the screen says and which the read-along text takes
          the place of. A TV takes the desktop bar and can never reach car mode. */}
      {desktop || isTV ? menuButton : (
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <IconButton label="Car mode" name="car-sport-outline" onPress={() => setCarMode(true)} size={22} />
          <IconButton label="Chapters" name="list" onPress={() => setSheet('chapters')} size={22} />
          {menuButton}
        </View>
      )}
    </View>
  );

  const hcFailed = !!hcLink && !!hcError;
  const titleRow = (
    <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 12, marginBottom: twoPane && shortPane ? 6 : 18 }}>
      <View style={{ flex: 1 }}>
        <Text numberOfLines={2} style={[T.h2, bookFont(24)]}>{p.displayTitle}</Text>
        <Text numberOfLines={1} style={[T.body, { marginTop: 4, fontSize: 15 }]}>
          {displayAuthor(book.name, p.meta) ?? hcLink?.authors?.[0] ?? p.chapterName}
        </Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
          <AudioBadges name={book.name} />
          <SurroundBadge active={visible && appActive} />
        </View>
      </View>
      {hcOn && (
        <View style={{ alignItems: 'flex-end', gap: 6 }}>
          <Tap onPress={() => setSheet('hardcover')} scaleTo={0.9} style={{
            flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, height: 34, borderRadius: R.pill,
            backgroundColor: hcFailed ? 'rgba(255,107,107,0.16)' : hcLink ? hcWash(0.22) : tint(0.08),
            borderWidth: 1, borderColor: hcFailed ? C.danger : hcLink ? C.hc : C.line,
          }}>
            <Ionicons name={hcLink ? 'bookmarks' : 'bookmarks-outline'} size={14} color={hcFailed ? C.danger : hcLink ? C.hcIcon : C.sub} />
            <Text style={{ color: hcFailed ? C.danger : hcLink ? C.hcText : C.sub, fontSize: 12, fontWeight: '700' }}>{hcLink ? 'Tracking' : 'Track'}</Text>
          </Tap>
          {nextBook && (hcLink ? hcLink.finished : true) && (
            <Tap onPress={() => { setStartNewRange({ fromIndex: nextBook.fromIndex, toIndex: nextBook.toIndex }); setSheet('hardcover'); }}
              scaleTo={0.9} accessibilityLabel="Link the next book on Hardcover"
              style={{ flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 10, height: 30, borderRadius: R.pill, backgroundColor: hcWash(0.18), borderWidth: 1, borderColor: C.hc }}>
              <Ionicons name="add-circle-outline" size={13} color={C.hcText} />
              <Text style={{ color: C.hcText, fontSize: 11, fontWeight: '700' }}>Link next book</Text>
            </Tap>
          )}
        </View>
      )}
    </View>
  );

  // Error banner, scrubber and transport, then the pills: the bottom of the column on a phone, the
  // bottom of the left pane on desktop. There is no Chapters pill on desktop — the pane already shows
  // the list — and a one-file read-along pins its text, so its Read toggle is dropped too. While the
  // phone shows the text, `compact` shrinks the transport and drops the "left in book" line to give
  // the reading more room; everything else is identical.
  // `dense` (the two-pane player on a short screen, i.e. a TV) also drops the chapter-name line, which
  // the chapter list beside it already shows, and tightens the gaps: every row saved goes to the cover.
  const controls = (desktop: boolean, compact = false, dense = false) => (
    <>
      {p.error ? (
        <Tap onPress={p.retry} style={{ flexDirection: 'row', gap: 8, alignItems: 'center', padding: 10, borderRadius: R.md, backgroundColor: 'rgba(255,107,107,0.12)', marginBottom: 10 }}>
          <Ionicons name="refresh" size={16} color={C.danger} />
          <Text style={{ color: C.text, flex: 1, fontSize: 13 }}>{p.error} · tap to retry</Text>
        </Tap>
      ) : null}

      <FadeBar />
      <BedtimeBar onOpen={() => setSheet('bedtime')} />
      <ReturnBar />
      <PreviouslyBar onOpen={() => setSheet('previously')} />
      <SeriesEndingCard />
      <FinishBar />
      <PlayerScrubber
        label={t.recovering ? 'Reconnecting…' : dense ? undefined : `${p.chapterName}${p.local && !p.book?.local && Platform.OS !== 'web' ? ' · Downloaded' : ''}`} />
      {/* The chapter list has this strip on top, so it is not repeated while the list is beside it. */}
      {compact || (panes.twoPane && !showingText) ? null : <View style={{ marginTop: 6, marginBottom: -8 }}><BookStrip place onPress={() => setSheet('chapters')} /></View>}

      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: dense ? 4 : compact ? 10 : 18, marginBottom: dense ? 8 : compact ? 14 : 26 }}>
        <IconButton label="Previous chapter" name="play-skip-back" size={compact ? 22 : 26} onPress={p.prevChapter} />
        <View>
          <Tap onPress={() => skipBy(-p.skipBack)} haptic scaleTo={0.8} hitSlop={8} accessibilityLabel={`Skip back ${p.skipBack} seconds`} style={{ padding: 8 }}>
            <SkipIcon dir="back" seconds={p.skipBack} size={compact ? 28 : 34} />
          </Tap>
          {skipRise(-1)}
        </View>
        <View style={{ alignItems: 'center', justifyContent: 'center' }}>
        <Ring trigger={playPress} size={compact ? 60 : 84} color={C.accent} />
        <Tap onPress={() => { setPlayPress((n) => n + 1); p.toggle(); }} haptic scaleTo={0.9} accessibilityLabel={t.playing ? 'Pause' : 'Play'} style={{ width: compact ? 60 : 84, height: compact ? 60 : 84, borderRadius: compact ? 30 : 42, overflow: 'hidden' }}>
          <LinearGradient colors={[C.accent, C.accentDeep]} style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
            {t.loading || t.recovering ? <ActivityIndicator color={C.accentInk} size={compact ? 'small' : 'large'} /> : (
              <Pop on={t.playing} from={0.55}>
                <Ionicons name={t.playing ? 'pause' : 'play'} size={compact ? 28 : 40} color={C.accentInk} style={{ marginLeft: t.playing ? 0 : 4 }} />
              </Pop>
            )}
          </LinearGradient>
        </Tap>
        </View>
        <View>
          <Tap onPress={() => skipBy(p.skipForward)} haptic scaleTo={0.8} hitSlop={8} accessibilityLabel={`Skip forward ${p.skipForward} seconds`} style={{ padding: 8 }}>
            <SkipIcon dir="forward" seconds={p.skipForward} size={compact ? 28 : 34} />
          </Tap>
          {skipRise(1)}
        </View>
        <IconButton label="Next chapter" name="play-skip-forward" size={compact ? 22 : 26} disabled={!p.hasNextChapter} onPress={p.nextChapter} />
      </View>

      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
        {/* A saved clip: a filled bookmark and the time rise above the pills, then fade. */}
        <RiseNote trigger={clip.saved?.id} style={{ position: 'absolute', bottom: 54, left: 0, right: 0, alignItems: 'center', zIndex: 2 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, height: 34, borderRadius: R.pill, backgroundColor: C.elevated, borderWidth: 1, borderColor: C.accent }}>
            <Ionicons name="bookmark" size={14} color={C.accent} />
            <Text style={{ color: C.text, fontSize: 13, fontWeight: '600', fontVariant: ['tabular-nums'] }}>
              Clip saved at {fmtTime(Math.max(0, (clip.saved?.position ?? 0) - chapterStart))}
            </Text>
          </View>
        </RiseNote>
        <Pill icon="speedometer-outline" label={`${p.rate}×`} accessibilityLabel={`Playback speed, ${p.rate}×`} active={p.rate !== 1} onPress={() => setSheet('speed')} />
        <SleepPill appActive={appActive} onPress={() => setSheet('sleep')} />
        {/* The phone's Chapters button is in the header; a fifth pill would not fit here. */}
        <Pill icon={clip.failed ? 'alert-circle-outline' : clip.saved ? 'create-outline' : 'bookmark-outline'} label={clip.failed ? 'Not saved' : clip.saved ? 'Add note' : 'Clip'}
          accessibilityLabel={clip.failed ? 'The clip was not saved, try again' : clip.saved ? 'Clip saved. Add a note' : 'Save a clip of this moment'} active={!!clip.saved}
          onPress={() => {
            if (!clip.saved) { void clip.save(); return; }
            setClipNote(clip.saved.id);
            setSheet('clips');
            clip.reset();
          }} />
        {(readalong || readalongRecord || serverReady) && !(desktop && panes.textFixed) && (
          <Pill icon="book-outline" label="Read" accessibilityLabel="Read along" active={showText || jobActive(readalongJob)}
            onPress={() => {
              if (readalongRecord) setShowText((v) => !v);
              else setSheet('readalong');
            }} />
        )}
      </View>
    </>
  );

  // The phone layout, and the desktop fallback for a one-file book with no read-along. Unchanged
  // except while reading: the text sits closer to the compacted controls below it. While reading the
  // header and the controls block are the phone's chrome — they fade out and then leave the layout
  // so the text fills the screen. When Read is off nothing changes.
  const singleBody = (
    <>
      <Animated.View nativeID="pull-header" {...(pulls ? pull.pan : {})} style={{ opacity: chromeFade, display: chromeCollapsed ? 'none' : 'flex' }}>
        {headerRow(wide)}
      </Animated.View>
      {reading ? (
        <View style={{ flex: 1, marginBottom: 8 }}>{readalongView()}</View>
      ) : (
        <>
          <View nativeID="pull-art" {...(pulls ? pull.pan : {})} style={{ flex: 1, minHeight: 0, alignItems: 'center', justifyContent: 'center' }} onLayout={(e) => setArtBox(e.nativeEvent.layout.height)}>
            <View ref={pull.art} nativeID="pull-cover" collapsable={false}>
            <Animated.View style={{ transform: pull.cover }}>
            <Animated.View style={{ transform: [{ scale: artScale }] }}>
              <Tap haptic={false} onPress={pull.unlessPulled(() => { haptic(); setSheet('menu'); })} scaleTo={0.98} accessibilityLabel="More for this book" style={{ shadowColor: '#000', shadowOpacity: 0.6, shadowRadius: 30, shadowOffset: { width: 0, height: 16 }, elevation: 24, borderRadius: R.lg }}>
                <Cover title={p.displayTitle} uri={p.meta.cover ?? hcLink?.image} size={art} radius={R.lg} onReady={() => pull.ready('cover')} />
              </Tap>
            </Animated.View>
            </Animated.View>
            </View>
          </View>
          <Animated.View style={{ opacity: pull.fade }}>{titleRow}</Animated.View>
        </>
      )}
      <Animated.View style={{ opacity: chromeFade, display: chromeCollapsed ? 'none' : 'flex' }}>
        {controls(wide, reading)}
      </Animated.View>
    </>
  );

  // Two panes: the controls on the left, the chapter list or the read-along text on the right. Each
  // pane scrolls on its own; the divider uses the theme's border colour. Both stay while the text is
  // showing: only the single column hides its controls while reading.
  const splitBody = (
    <View style={{ flex: 1, flexDirection: 'row' }}>
      <View style={{ width: paneWidth, borderRightWidth: 1, borderRightColor: C.line }}>
        <ScrollView style={{ flex: 1 }} showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 8 }}>
          {headerRow(true)}
          <View style={{ alignItems: 'center', marginTop: shortPane ? 2 : 8, marginBottom: shortPane ? 8 : 18 }}>
            <Animated.View style={{ transform: [{ scale: artScale }] }}>
              <Tap onPress={() => setSheet('menu')} scaleTo={0.98} accessibilityLabel="More for this book" style={{ shadowColor: '#000', shadowOpacity: 0.6, shadowRadius: 30, shadowOffset: { width: 0, height: 16 }, elevation: 24, borderRadius: R.lg }}>
                <Cover title={p.displayTitle} uri={p.meta.cover ?? hcLink?.image} size={paneArt} radius={R.lg} />
              </Tap>
            </Animated.View>
          </View>
          <View onLayout={shortPane ? (e) => setPaneRest(Math.round(e.nativeEvent.layout.height)) : undefined}>
            {titleRow}
            {controls(true, shortPane, shortPane)}
          </View>
        </ScrollView>
      </View>

      <View style={{ flex: 1, paddingRight: closeInCorner ? PLAYER_CARET_ROOM - 16 : 0 }}>
        <View style={{ flex: 1, width: '100%', maxWidth: 780, alignSelf: 'center', paddingHorizontal: 24 }}>
          {/* The heading row is the height of the left pane's header (IconButton box: 26 + 20) so the
              two panes' titles sit on the same line. Its 20px inset lines it up with the list rows. */}
          <View style={{ height: 46, justifyContent: 'center', paddingHorizontal: 20 }}>
            <Text numberOfLines={1} style={T.h2}>{paneTitle}</Text>
          </View>
          <View style={{ flex: 1, marginTop: 10, paddingHorizontal: showingText ? 20 : 0 }}>
            {showingText ? readalongView() : (
              <ChapterList onPick={(i) => p.pickChapter(i)} onFile={(i) => p.goChapter(i)} scrollToken={chaptersSignal} style={{ flex: 1 }} />
            )}
          </View>
        </View>
      </View>
    </View>
  );

  return (
    <Modal visible={visible} animationType={calm ? 'slide' : pulls ? 'none' : 'fade'} onShow={() => pull.ready('window')} onRequestClose={closePage} statusBarTranslucent transparent={pulls}>
      <View style={{ flex: 1, backgroundColor: pulls ? undefined : C.bg }}>
      {pulls ? <Animated.View nativeID="pull-behind" pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: C.bg, opacity: pull.behind }]} /> : null}
      <PageMover {...mover}>
      {/* Any touch anywhere in the player is input for the immersive reading timer. This bubbling
          onTouchStart never takes the responder, so scrolling the text and pressing buttons work as
          usual; the "Back to current" chip, whose wrapper handles the touch first, is the one touch
          that keeps the chrome hidden. */}
      <Animated.View ref={pull.page} collapsable={false}
        style={{ flex: 1, backgroundColor: pulls ? undefined : C.bg, opacity: pulls ? pull.there : pageMoves.opacity, transform: pageMoves.transform }}
        onTouchStart={onRootTouchStart}
      >
        {/* Darker behind the chapter list, and darkest behind the read-along text. */}
        {/* Kept as one finished picture on Android, so moving it costs nothing. */}
        <Animated.View pointerEvents="none" renderToHardwareTextureAndroid={pulls} style={[StyleSheet.absoluteFill, pulls && { backgroundColor: C.bg, opacity: pull.backFade, borderTopLeftRadius: R.xl, borderTopRightRadius: R.xl, overflow: 'hidden' }]}>
        <CoverBackdrop uri={p.meta.cover ?? hcLink?.image} top={reading || showingText ? 0.86 : twoPane ? 0.54 : 0.44} bottom={reading || showingText ? 0.92 : twoPane ? 0.8 : 0.76}
          fallback={<LinearGradient colors={[c1 + (reading || showingText ? (isDarkTheme() ? '33' : '1F') : isDarkTheme() ? 'AA' : '40'), C.bg]} locations={[0, 0.7]} style={{ position: 'absolute', left: 0, right: 0, top: 0, height: height * 0.75 }} />} />
        </Animated.View>
        {/* First on the page, so the keyboard lands on it as it did in the header; zIndex keeps it above what follows. */}
        {closeInCorner ? <View style={[PLAYER_CARET_SPOT, { zIndex: 1 }]}><IconButton label="Close player" name="chevron-down" onPress={closePage} size={PLAYER_CARET} /></View> : null}
        {/* SafeAreaView measures the insets itself: inside an Android Modal the app-level insets can be
            wrong, which pushed the bottom row behind the navigation bar. */}
        {/* A page that can be pulled down is never in one, only in a plain View with a fixed gap for the status bar. On
            Android SafeAreaView skips drawing every frame in which its overlap with the bar has changed: a page on its way
            back up froze just below the bar and then jumped into place. It would also drop the gap in mid-pull. */}
        <PageBox edges={['top']} style={twoPane
          ? { flex: 1, paddingTop: 6, paddingBottom: bottomPad, width: '100%' }
          : { flex: 1, paddingTop: 6 + (pulls ? appInsets.top : 0), paddingBottom: bottomPad, paddingHorizontal: 24, width: '100%', maxWidth: 600, alignSelf: 'center' }}>
          {twoPane ? splitBody : singleBody}
        </PageBox>

        <Sheet visible={sheet === 'chapters'} onClose={() => setSheet(null)} title={`Chapter ${p.chapterIndex + 1} of ${p.chapterCount}`}>
          <ChapterList onPick={(i) => { p.pickChapter(i); setSheet(null); }} onFile={(i) => { p.goChapter(i); setSheet(null); }} />
        </Sheet>

        <Sheet visible={sheet === 'speed'} onClose={() => setSheet(null)} title="Playback speed">
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, paddingHorizontal: 20 }}>
            {RATES.map((r) => (
              <Tap key={r} onPress={() => { p.setRate(r); setSheet(null); }} style={{
                width: cell(5), minHeight: 56, borderRadius: R.md, alignItems: 'center', justifyContent: 'center',
                backgroundColor: p.rate === r ? C.accent : C.elevated,
              }}>
                <Text style={{ color: p.rate === r ? C.accentInk : C.text, fontWeight: '800', fontSize: 16 }}>{r}×</Text>
              </Tap>
            ))}
          </View>
        </Sheet>

        <Sheet visible={sheet === 'sleep'} onClose={() => setSheet(null)} title="Sleep timer">
          <View style={{ paddingHorizontal: 20, gap: 10 }}>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
              {SLEEP.map((m) => (
                <Tap key={m} onPress={() => { p.setSleep(m); setSheet(null); toast(`Pausing in ${m} minutes`); }}
                  style={{ width: cell(3), minHeight: 56, borderRadius: R.md, alignItems: 'center', justifyContent: 'center', backgroundColor: C.elevated }}>
                  <Text style={{ color: C.text, fontWeight: '800', fontSize: 16 }}>{m} min</Text>
                </Tap>
              ))}
            </View>
            <Button kind="ghost" icon="bookmark-outline" label="End of this chapter" onPress={() => { p.setSleep('chapter'); setSheet(null); }} />
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 6 }}>
              <View style={{ flex: 1 }}>
                <Text style={T.title}>Fade out</Text>
                <Text style={[T.small, { marginTop: 2 }]}>Over the last {FADE_SECONDS} seconds, or {CHAPTER_FADE_SECONDS} at the end of a chapter</Text>
              </View>
              <FocusSwitch value={p.sleepFade} onValueChange={p.setSleepFade} accessibilityLabel="Fade out"
                trackColor={{ false: C.line, true: C.accent }} thumbColor={C.thumb}
                {...({ activeThumbColor: C.thumb, activeTrackColor: C.accent } as any)} />
            </View>
            {p.sleep && <Button kind="danger" icon="close" label="Turn off timer" onPress={() => { p.setSleep('off'); setSheet(null); }} />}
          </View>
        </Sheet>

        <HardcoverLinkSheet visible={sheet === 'hardcover'} onClose={() => { setSheet(null); setStartNewRange(null); }} link={hcLink ?? null}
          error={hcError} torrentId={p.book.id} hash={p.book.hash} defaultQuery={p.displayTitle}
          onLink={(l) => { setHcLink(l); if (!l) setNextBook(null); setStartNewRange(null); }}
          chapters={p.chapters} index={p.index} startNew={startNewRange} hasToken={hcOn}
          finishedBook={nextBook ? { title: nextBook.title, rating: nextBook.rating, onRate: rateFinishedBook } : null}
          showFinishedBook={!!nextBook && (!!startNewRange || (!!hcLink && hcLink.userBookId !== nextBook.userBookId))} />

        <ReadalongSheet visible={sheet === 'readalong'} onClose={() => {
          setSheet(null);
          pollBuild.current(); // a build may have been started or cancelled there
          if (p.book) loadReadalongEffective(p.book.hash).then((r) => keepRecord(r), () => {});
        }}
          book={p.book} meta={p.meta} chapters={p.chapters} index={p.index} startAt={startAt}
          onRead={(partial) => { keepPartial(partial); setShowText(true); setSheet(null); }} />

        <Sheet visible={sheet === 'menu'} onClose={() => setSheet(null)} title={p.displayTitle} book>
          <ScrollView style={{ maxHeight: height * 0.65 }} contentContainerStyle={{ paddingHorizontal: 20, gap: 10, paddingTop: 6 }}>
            <Button kind="ghost" icon="bookmarks-outline" label="Clips and notes" onPress={() => { setClipNote(null); setSheet('clips'); }} />
            <DownloadControls book={p.book} title={p.displayTitle} onDone={() => setSheet(null)} />
            <Button kind="ghost" icon="checkmark-circle-outline" label="Mark as finished" onPress={() => { void markFinished(); }} />
            {aiOn ? <Button kind="ghost" icon="sparkles" label="Ask the book" onPress={() => setSheet('ask')} /> : null}
            <Button kind="ghost" icon="create-outline" label="Edit details and cover" onPress={() => setSheet('details')} />
          </ScrollView>
        </Sheet>
        <Lingering>{sheet === 'details' && <DetailsEditor onClose={() => setSheet(null)} onCover={() => setSheet('cover')} book={p.book} meta={p.meta} onSaved={onMeta} />}</Lingering>
        <Lingering>{sheet === 'cover' && <CoverPicker visible onClose={() => setSheet(null)} book={p.book} meta={p.meta} onSaved={onMeta} />}</Lingering>
        <Lingering>{sheet === 'quiz' && <LiveQuiz onClose={() => setSheet(null)} book={p.book} meta={p.meta} />}</Lingering>

        <Lingering>{sheet === 'previously' && <PreviouslySheet onClose={() => setSheet(null)} />}</Lingering>
        <Lingering>{sheet === 'ask' && <AskSheet onClose={() => setSheet(null)} onMore={setSheet} />}</Lingering>
        <Lingering>{sheet === 'story' && <StorySheet onClose={() => setSheet(null)} onJump={() => setSheet(null)} />}</Lingering>
        <BedtimeSheet visible={sheet === 'bedtime'} onClose={() => setSheet(null)} />
        <Lingering>{sheet === 'who' && whoSpot && <WhoSheet spot={whoSpot} onClose={() => setSheet(null)} />}</Lingering>
        <ClipsSheet visible={sheet === 'clips'} onClose={() => setSheet(null)} books={[p.book]} metaOf={() => p.meta} only={p.book} edit={clipNote} />

        {carMode ? null : ending}
        {carDrawn && <CarMode visible={carMode} onClose={() => setCarMode(false)} />}
        {/* The app's own toast host is drawn under this Modal. */}
        <ToastHost />
      </Animated.View>
      </PageMover>
      </View>
    </Modal>
  );
}

/** Where the listener was before a jump, while going back is offered. After a clip the bar above the controls offers it already. */
function useJumpBack() {
  const p = usePlayer();
  const clipReturn = useReturnSpot();
  return { clipReturn, jump: p.jump?.offer && !clipReturn ? p.jump : null };
}

/** The seek bar with the way back after a jump. It follows the playhead, so the player around it does not have to. */
function PlayerScrubber({ label }: { label?: string }) {
  const p = usePlayer();
  const span = useChapterSpan();
  const { jump } = useJumpBack();
  const back = useMemo(() => {
    if (!jump) return null;
    const into = jump.position - span.start;
    const here = jump.index === p.index && into >= 0 && (into < span.length || !p.embedded);
    const place = here ? fmtTime(into) : jump.index === p.index && p.embedded ? p.chapterNames[chapterAt(p.embedded, jump.position)] : p.fileNames[jump.index];
    return { text: `Back to ${place || fmtTime(jump.position)}`, mark: here ? into : null, onPress: p.undoJump };
  }, [jump, p.index, p.embedded, span.start, span.length]);
  return <Scrubber position={span.into} duration={span.length} start={span.start} onSeek={p.seek} step={p.seekStep} bookId={p.book?.id} fileId={p.chapters[p.index]?.id} back={back} label={label} />;
}

/** The quiz, told how far the book was really heard: it must not tell what a jump ahead passed over. */
function LiveQuiz(props: { onClose: () => void; book: TBTorrent; meta: BookMeta }) {
  const p = usePlayer();
  const { position } = usePlayerTick();
  const { jump, clipReturn } = useJumpBack();
  const heard = storyPlace({ index: p.index, position }, jump, clipReturn);
  return <QuizSheet {...props} live={{ fileId: p.chapters[heard.index]?.id ?? 0, position: heard.position }} />;
}

/** The read-along text with the player's clock, which it reads when it needs it instead of being redrawn for it. */
function LiveReadalong({ seek, model, ...view }: Omit<React.ComponentProps<typeof ReadalongView>, 'clock' | 'playing' | 'stillAt'> & {
  seek: Parameters<typeof readalongTime>[0]; model: SeekModel | null;
}) {
  const p = usePlayer();
  const t = usePlayerTick();
  const now = {
    position: readalongTime(seek, model, p.seekBase, t.position), at: t.positionAt, rate: p.rate,
    playing: t.playing, loading: t.loading, recovering: t.recovering, seekPending: t.seekPending,
  };
  const clock = useRef(now);
  clock.current = now;
  return <ReadalongView {...view} clock={clock} playing={now.playing} stillAt={now.playing ? -1 : now.position} />;
}

/** The sleep timer's button, which counts down by itself while the app can draw it. */
function SleepPill({ appActive, onPress }: { appActive: boolean; onPress: () => void }) {
  const { sleep } = usePlayer();
  const [, tick] = useState(0);
  useEffect(() => {
    if (sleep?.kind !== 'minutes' || !appActive) return;
    tick((x) => x + 1); // recompute at once when the app comes back
    const id = setInterval(() => tick((x) => x + 1), 1000);
    return () => clearInterval(id);
  }, [sleep, appActive]);
  const label = !sleep ? 'Sleep' : sleep.kind === 'chapter' ? 'End ch.' : fmtTime((sleep.endsAt - Date.now()) / 1000);
  return <Pill icon="moon-outline" label={label} accessibilityLabel={`Sleep timer, ${label}`} active={!!sleep} onPress={onPress} />;
}

/** True while `on`, and long enough after it for the closing animation. What is closed is then not built on every tick. */
function useLinger(on: boolean): boolean {
  const [late, setLate] = useState(on);
  useEffect(() => {
    if (on) { setLate(true); return; }
    const id = setTimeout(() => setLate(false), 500);
    return () => clearTimeout(id);
  }, [on]);
  return on || late;
}

/**
 * The "Dolby Digital 5.1" badge. Reads the native sink's chosen path on its own 2 s timer, only
 * while the player is open and the app is in the foreground, and re-renders only itself when the
 * value changes (never `usePlayerTick`, so it cannot redraw the player several times a second). An
 * idle sink, or a phone playing PCM, shows nothing.
 */
function SurroundBadge({ active }: { active: boolean }) {
  const [ac3, setAc3] = useState(false);
  useEffect(() => {
    if (!active) { setAc3(false); return; }
    const read = () => setAc3(outputMode() === 'ac3');
    read();
    const id = setInterval(read, 2000);
    return () => clearInterval(id);
  }, [active]);
  if (!ac3) return null;
  return (
    <View focusable={false} accessible={false} style={{ backgroundColor: tint(0.08), borderWidth: 1, borderColor: C.line, borderRadius: R.pill, paddingHorizontal: 6, paddingVertical: 1 }}>
      <Text style={{ color: C.sub, fontSize: 10, fontWeight: '800', letterSpacing: 0.3 }}>Dolby Digital 5.1</Text>
    </View>
  );
}

function Pill({ icon, label, onPress, active, accessibilityLabel }: { icon: any; label: string; onPress: () => void; active?: boolean; accessibilityLabel?: string }) {
  const on = accentOnWash();
  return (
    <Tap onPress={onPress} accessibilityLabel={accessibilityLabel ?? label} accessibilityState={{ selected: !!active }} style={{
      flex: 1, height: 44, borderRadius: R.pill, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4,
      backgroundColor: active ? accentWash(0.15) : tint(0.07), borderWidth: 1, borderColor: active ? C.accent : 'transparent',
    }}>
      <Ionicons name={icon} size={15} color={active ? on : C.sub} />
      <Text numberOfLines={1} maxFontSizeMultiplier={1.2} style={{ color: active ? on : C.text, fontWeight: '700', fontSize: 12, fontVariant: ['tabular-nums'] }}>{label}</Text>
    </Tap>
  );
}

/** The chapters: how far into the book, the finished ones folded into one row, then the current one and the rest. */
/** In a series download, the shelf entry of each book and whether it is there already. */
function useSeriesShelf() {
  const p = usePlayer();
  const series = useMemo(() => (p.book ? bookSeries(p.book, p.meta) : null), [p.book, p.meta]);
  const [shelf, setShelf] = useState<ReadElsewhere[]>([]);
  useEffect(() => {
    if (!series) return;
    let live = true;
    const load = () => { loadReadElsewhere().then((l) => { if (live) setShelf(l); }, () => {}); };
    load();
    const off = onSeriesShelf((l) => { if (live) setShelf(l); });
    return () => { live = false; off(); };
  }, [series]);
  return {
    author: series?.author,
    /** The book in the file at `i`, or null when that file is not surely a whole book. */
    bookAt: (i: number) => series?.books.find((b) => b.fileId === p.chapters[i]?.id) ?? null,
    done: (b: { id: string; title: string }) => shelf.some((e) => e.id === b.id || sameBook(e, { title: b.title, author: series?.author })),
  };
}

type RowProps = { name: string; number: string; length: number | null; done: boolean; onPress: () => void };

/** The current chapter's row: the only one that follows the playhead. */
function CurrentRow(props: RowProps) {
  const { into } = useChapterSpan();
  const { playing } = usePlayback();
  return <ChapterRow {...props} cur into={into} playing={playing} />;
}

function ChapterRow({ name, number, length, done, onPress, cur = false, into = 0, playing = false }: RowProps & { cur?: boolean; into?: number; playing?: boolean }) {
  const left = cur && length ? Math.max(0, length - into) : null;
  const time = cur ? (left != null ? `${fmtLength(left) || 'Under 1 min'} left` : '') : fmtLength(length);
  return (
    <Tap onPress={onPress} scaleTo={0.99} accessibilityLabel={[name, cur ? 'current' : done ? 'finished' : '', time].filter(Boolean).join(', ')} accessibilityState={{ selected: cur }}
      style={{ paddingHorizontal: 20, backgroundColor: cur ? accentWash(0.08) : 'transparent' }}>
      <View style={{ height: 48, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <View style={{ width: 24, alignItems: 'center' }}>
          {cur ? <Ionicons name={playing ? 'volume-high' : 'pause'} size={18} color={C.accent} /> :
            done ? <Ionicons name="checkmark" size={16} color={C.faint} /> :
              <Text numberOfLines={1} style={{ color: C.faint, fontWeight: '700', fontSize: 12, fontVariant: ['tabular-nums'] }}>{number}</Text>}
        </View>
        <Text numberOfLines={1} style={{ flex: 1, color: cur ? C.accent : done ? C.sub : C.text, fontWeight: cur ? '700' : '500', fontSize: 15 }}>{name}</Text>
        <Text style={[T.small, { color: cur ? C.text : C.sub, fontVariant: ['tabular-nums'] }]}>{time}</Text>
      </View>
      {cur ? <View style={{ marginLeft: 36, paddingBottom: 12 }}><Bar value={length ? into / length : 0} height={3} /></View> : null}
    </Tap>
  );
}

function ChapterList({ onPick, onFile, scrollToken = 0, style }: { onPick: (i: number) => void; onFile: (i: number) => void; scrollToken?: number; style?: any }) {
  const p = usePlayer(); // not the tick: only the current row follows the playhead
  const ref = useRef<FlatList>(null);
  const [open, setOpen] = useState(false); // the finished chapters unfolded
  const [openFiles, setOpenFiles] = useState(false); // and the finished files
  const { chapterNames: names, chapterIndex: current } = p;
  // The desktop bar's chapters button bumps `scrollToken` to bring the current chapter back into view
  // (the pane may already be open and scrolled away). With the fold closed it is always near the top.
  useEffect(() => {
    if (!scrollToken) return;
    setOpen(false);
    setOpenFiles(false);
    ref.current?.scrollToOffset({ offset: 0, animated: true });
  }, [scrollToken]);
  // Picking a later chapter folds the ones before it away, which would leave the list scrolled past the one
  // picked. Only a pick does this: playback moving on must not pull the list from under the reader.
  const picked = useRef(false);
  useEffect(() => {
    if (picked.current && !open) ref.current?.scrollToOffset({ offset: 0, animated: false });
    picked.current = false;
  }, [current, p.index]);
  const series = useSeriesShelf();
  const [marking, setMarking] = useState<{ title: string; author?: string; cover?: string } | null>(null);
  const mark = (title: string) => {
    setMarking({ title, author: series.author });
    findCover(title, series.author).then((cover) => { if (cover) setMarking((m) => (m?.title === title ? { ...m, cover } : m)); }, () => {});
  };
  const lengths = useChapterLengths();
  const numbers = useMemo(() => chapterNumbers(names), [names]);
  const grouped = !!p.fileName;
  const rows = useMemo(() => (grouped ? fileRows(p.chapters.length, p.index, names.length, current, { files: openFiles, chapters: open })
    : chapterRows(names.length, current, open)), [grouped, p.chapters, p.index, names, current, open, openFiles]);

  return (
    <>
    <FlatList
      ref={ref}
      style={style}
      data={rows}
      keyExtractor={(r) => r.key}
      ListHeaderComponent={<View style={{ paddingHorizontal: 20, paddingBottom: 14 }}><BookStrip /></View>}
      renderItem={({ item }) => {
        if (item.kind === 'file') {
          const here = item.index === p.index;
          const entry = series.bookAt(item.index);
          const finished = entry ? series.done(entry) : item.index < p.index;
          const body = (
            <View style={{ minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 12, paddingLeft: 20, paddingRight: entry && !finished ? 4 : 20 }}>
              <Text numberOfLines={2} style={[bookFont(17), { flex: 1, color: item.index < p.index ? C.sub : C.text }]}>{p.fileNames[item.index]}</Text>
              {finished ? <Ionicons name="checkmark" size={16} color={C.sub} /> : null}
              <Text style={[T.small, { color: C.sub, fontVariant: ['tabular-nums'] }]}>{fmtLength(lengths.files[item.index])}</Text>
            </View>
          );
          const row = here ? body : <Tap onPress={() => { picked.current = true; onFile(item.index); }} scaleTo={0.99} accessibilityLabel={`Play ${p.fileNames[item.index]} from its start`}>{body}</Tap>;
          if (!entry || finished) return row;
          return (
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <View style={{ flex: 1 }}>{row}</View>
              <Tap onPress={() => mark(entry.title)} accessibilityLabel={`Already finished ${entry.title}?`}
                style={{ width: 48, height: 48, marginRight: 6, alignItems: 'center', justifyContent: 'center' }}>
                <Ionicons name="checkmark-circle-outline" size={22} color={C.sub} />
              </Tap>
            </View>
          );
        }
        if (item.kind === 'fold' || item.kind === 'files') {
          const files = item.kind === 'files';
          const unfolded = files ? openFiles : open;
          return (
            <Tap onPress={() => (files ? setOpenFiles : setOpen)((v) => !v)} scaleTo={0.99} accessibilityLabel={files ? `${item.count} finished before this` : `Finished up to ${names[item.count - 1]}`} accessibilityState={{ expanded: unfolded }}
              style={{ height: 48, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 20, borderTopWidth: 1, borderBottomWidth: 1, borderColor: tint(0.08) }}>
              <View style={{ width: 24, alignItems: 'center' }}><Ionicons name="checkmark" size={16} color={C.sub} /></View>
              {/* Not a count: "14 finished" reads as chapter 14. */}
              <Text numberOfLines={1} style={{ flex: 1, color: C.sub, fontWeight: '500', fontSize: 15 }}>{files ? `${item.count} before this` : `Finished up to ${names[item.count - 1]}`}</Text>
              <Ionicons name={unfolded ? 'chevron-up' : 'chevron-down'} size={16} color={C.sub} />
            </Tap>
          );
        }
        const { index } = item;
        const cur = index === current;
        const Row = cur ? CurrentRow : ChapterRow;
        return <Row name={names[index]} number={numbers[index]} length={lengths.chapters[index]} done={index < current} onPress={() => { picked.current = !cur; onPick(index); }} />;
      }}
    />
    <MarkReadSheet visible={!!marking} book={marking} onClose={() => setMarking(null)} onSaved={shareSeriesShelf} />
    </>
  );
}

function Stepper({ label, value, onMinus, onPlus, minusDisabled, plusDisabled }: {
  label: string; value: number; onMinus: () => void; onPlus: () => void; minusDisabled?: boolean; plusDisabled?: boolean;
}) {
  const btn = { width: 34, height: 34, borderRadius: 17, alignItems: 'center' as const, justifyContent: 'center' as const, backgroundColor: C.elevated, borderWidth: 1, borderColor: C.line };
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
      <Text style={T.body}>{label}</Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <Tap onPress={onMinus} disabled={minusDisabled} accessibilityLabel={`Decrease ${label}`} style={btn}>
          <Ionicons name="remove" size={16} color={C.text} />
        </Tap>
        <Text style={{ minWidth: 24, textAlign: 'center', color: C.text, fontWeight: '700', fontVariant: ['tabular-nums'] }}>{value}</Text>
        <Tap onPress={onPlus} disabled={plusDisabled} accessibilityLabel={`Increase ${label}`} style={btn}>
          <Ionicons name="add" size={16} color={C.text} />
        </Tap>
      </View>
    </View>
  );
}

function RangeControls({ count, current, whole, from, to, onChange }: {
  count: number; current: number; whole: boolean; from: number; to: number;
  onChange: (v: { whole: boolean; fromIndex: number; toIndex: number }) => void;
}) {
  const cur = Math.max(0, Math.min(count - 1, current));
  const lo = Math.max(0, Math.min(count - 1, from));
  const hi = Math.max(lo, Math.min(count - 1, to));
  const choice = (active: boolean) => ({
    flex: 1, height: 40, borderRadius: R.md, alignItems: 'center' as const, justifyContent: 'center' as const,
    backgroundColor: active ? hcWash(0.22) : C.bg,
    borderWidth: 1, borderColor: active ? C.hc : C.line,
  });
  return (
    <View style={{ gap: 10 }}>
      <Text style={[T.small, { color: C.sub, fontWeight: '700' }]}>Which part of this audiobook is this book?</Text>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Tap onPress={() => onChange({ whole: true, fromIndex: lo, toIndex: hi })} accessibilityLabel="Whole audiobook"
          accessibilityState={{ selected: whole }} style={choice(whole)}>
          <Text style={{ color: whole ? C.hcText : C.text, fontSize: 13, fontWeight: '700' }}>Whole audiobook</Text>
        </Tap>
        <Tap onPress={() => onChange({ whole: false, fromIndex: lo, toIndex: hi })} accessibilityLabel={lo === hi ? `Chapter ${lo + 1}` : `Chapters ${lo + 1} to ${hi + 1}`}
          accessibilityState={{ selected: !whole }} style={choice(!whole)}>
          <Text style={{ color: !whole ? C.hcText : C.text, fontSize: 13, fontWeight: '700' }}>{lo === hi ? `Chapter ${lo + 1}` : `Chapters ${lo + 1} to ${hi + 1}`}</Text>
        </Tap>
      </View>
      {!whole && (
        <View style={{ gap: 10, padding: 12, borderRadius: R.md, backgroundColor: C.bg, borderWidth: 1, borderColor: C.line }}>
          <Stepper label="First chapter" value={lo + 1}
            onMinus={() => onChange({ whole: false, fromIndex: Math.max(0, lo - 1), toIndex: hi })}
            onPlus={() => onChange({ whole: false, fromIndex: Math.min(hi, lo + 1), toIndex: hi })}
            minusDisabled={lo <= 0} plusDisabled={lo >= hi} />
          <Stepper label="Last chapter" value={hi + 1}
            onMinus={() => onChange({ whole: false, fromIndex: lo, toIndex: Math.max(lo, hi - 1) })}
            onPlus={() => onChange({ whole: false, fromIndex: lo, toIndex: Math.min(count - 1, hi + 1) })}
            minusDisabled={hi <= lo} plusDisabled={hi >= count - 1} />
        </View>
      )}
      <Tap onPress={() => onChange({ whole: false, fromIndex: cur, toIndex: cur })} scaleTo={0.96}
        accessibilityLabel="Just this chapter" style={{ alignSelf: 'flex-start', paddingHorizontal: 12, height: 34, borderRadius: R.pill, justifyContent: 'center', backgroundColor: C.elevated, borderWidth: 1, borderColor: C.line }}>
        <Text style={{ color: C.text, fontSize: 12, fontWeight: '700' }}>Just this chapter</Text>
      </Tap>
    </View>
  );
}

function HardcoverLinkSheet({ visible, onClose, link, error, torrentId, hash, defaultQuery, onLink, chapters, index, startNew, hasToken, finishedBook, showFinishedBook }: {
  visible: boolean; onClose: () => void; link: HcLink | null; error?: HcSyncError | null; torrentId: number; hash?: string;
  defaultQuery: string; onLink: (l: HcLink | null) => void; chapters: TBFile[]; index: number; startNew?: HcRange | null; hasToken?: boolean;
  finishedBook?: { title: string; rating?: number; onRate: (star: number) => void } | null; showFinishedBook?: boolean;
}) {
  const count = chapters.length;
  const chapterNames = useMemo(() => chapters.map(chapterTitle), [chapters]);
  const current = Math.max(0, Math.min(Math.max(0, count - 1), index));
  const creatingNew = !link || !!startNew;
  const [q, setQ] = useState(defaultQuery);
  const [results, setResults] = useState<HcBook[] | null>(null);
  const [busy, setBusy] = useState(false);
  const searchRun = useRef(0);
  const [linking, setLinking] = useState<number | null>(null);
  const [unlinking, setUnlinking] = useState<'only' | 'remove' | null>(null);
  const [whole, setWhole] = useState(true);
  const [from, setFrom] = useState(current);
  const [to, setTo] = useState(current);
  const [editingRange, setEditingRange] = useState(false);
  const [savingRange, setSavingRange] = useState(false);
  const qRef = useRef(q); qRef.current = q;
  const defaultQRef = useRef('');
  const ratingBlock = finishedBook && showFinishedBook ? (
    <View style={{ padding: 12, borderRadius: R.md, backgroundColor: C.bg, borderWidth: 1, borderColor: C.line, gap: 4 }}>
      <Text style={[T.label, { color: C.accent }]}>Rate on Hardcover</Text>
      <Text style={[T.title, bookFont(16)]}>{finishedBook.title}</Text>
      <View style={{ marginLeft: -8 }}>
        <Stars rating={finishedBook.rating} onRate={finishedBook.onRate} />
      </View>
    </View>
  ) : null;

  const search = async (query = q) => {
    if (!query.trim()) return;
    const my = ++searchRun.current;
    setBusy(true);
    try {
      const found = await searchBooks(query.trim());
      if (my === searchRun.current) setResults(found);
    } catch (e: any) { if (my === searchRun.current) toast(e.message, 'err'); }
    finally { if (my === searchRun.current) setBusy(false); }
  };

  const queryFor = (isWhole: boolean, f: number, t: number) =>
    (!isWhole && f === t && chapterNames[f]) ? chapterNames[f] : defaultQuery;

  const applyRange = (next: { whole: boolean; fromIndex: number; toIndex: number }) => {
    const prevDefault = defaultQRef.current;
    setWhole(next.whole); setFrom(next.fromIndex); setTo(next.toIndex);
    if (creatingNew) {
      const dq = queryFor(next.whole, next.fromIndex, next.toIndex);
      if (qRef.current === prevDefault) { qRef.current = dq; setQ(dq); }
      defaultQRef.current = dq;
    }
  };

  const rangeFromLink = () => {
    if (hasRange(link ?? undefined)) {
      const ef = effectiveRange(link ?? undefined, count);
      setWhole(false); setFrom(ef.fromIndex); setTo(ef.toIndex);
    } else {
      setWhole(true); setFrom(current); setTo(current);
    }
  };

  useEffect(() => {
    searchRun.current++; // a reply from before the sheet closed, changed or opened for another book is dropped
    setBusy(false);
    if (!visible) return;
    setEditingRange(false);
    setLinking(null);
    setUnlinking(null);
    if (creatingNew) {
      const initial = startNew && hasRange(startNew) ? effectiveRange(startNew, count) : null;
      if (initial) {
        setWhole(false); setFrom(initial.fromIndex); setTo(initial.toIndex);
        const dq = queryFor(false, initial.fromIndex, initial.toIndex);
        defaultQRef.current = dq; qRef.current = dq; setQ(dq); setResults(null); void search(dq);
      } else {
        setWhole(true); setFrom(current); setTo(current);
        defaultQRef.current = defaultQuery; qRef.current = defaultQuery; setQ(defaultQuery); setResults(null); void search(defaultQuery);
      }
    } else if (hasRange(link ?? undefined)) {
      const ef = effectiveRange(link ?? undefined, count);
      setWhole(false); setFrom(ef.fromIndex); setTo(ef.toIndex);
    } else {
      setWhole(true); setFrom(current); setTo(current);
    }
  }, [visible, torrentId, link?.userBookId, link?.fromIndex, link?.toIndex, startNew?.fromIndex, startNew?.toIndex, count]);

  if (link && !startNew) {
    const saveRange = async () => {
      setSavingRange(true);
      try {
        const updated = await updateLinkRange(torrentId, whole ? null : { fromIndex: from, toIndex: to }, hash);
        if (updated) { onLink(updated); toast('Range saved'); }
        setEditingRange(false);
      } catch (e: any) {
        toast(e?.message ?? 'Could not save range', 'err');
      } finally {
        setSavingRange(false);
      }
    };
    return (
      <Sheet visible={visible} onClose={onClose} title="Tracking on Hardcover">
        <View style={{ paddingHorizontal: 20, gap: 14 }}>
          <View style={{ flexDirection: 'row', gap: 14, alignItems: 'center' }}>
            {link.image ? <Image source={{ uri: link.image }} style={{ width: 56, height: 84, borderRadius: 6 }} /> : <Cover title={link.title} size={56} radius={6} />}
            <View style={{ flex: 1 }}>
              <Text style={[T.title, bookFont(16)]}>{link.title}</Text>
              <Text style={T.body}>{link.authors.join(', ')}</Text>
              <Text style={[T.small, { marginTop: 4 }]}>
                {link.finished ? 'Marked as Read' : link.lastSyncedAt ? `Synced ${fmtTime(link.lastSyncedSeconds ?? 0)} listened` : 'Currently Reading · syncs as you listen'}
                {link.editionId ? '' : ' · no audiobook edition found, syncing estimated time'}
              </Text>
            </View>
          </View>
          {count > 1 && (
            <View style={{ gap: 10 }}>
              <Text style={T.body}>{rangeSummary(link, count)}</Text>
              {editingRange ? (
                <>
                  <RangeControls count={count} current={current} whole={whole} from={from} to={to} onChange={applyRange} />
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <Button label="Save range" loading={savingRange} onPress={saveRange} style={{ flex: 1 }} />
                    <Button kind="ghost" label="Cancel" onPress={() => { rangeFromLink(); setEditingRange(false); }} />
                  </View>
                </>
              ) : (
                <Button kind="ghost" icon="options-outline" label="Change range" onPress={() => { rangeFromLink(); setEditingRange(true); }} />
              )}
            </View>
          )}
          {ratingBlock}
          {error ? (
            <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center', padding: 10, borderRadius: R.md, backgroundColor: 'rgba(255,107,107,0.12)' }}>
              <Ionicons name="alert-circle" size={16} color={C.danger} />
              <Text style={{ color: C.text, flex: 1, fontSize: 13 }}>Last update to Hardcover failed: {error.message}</Text>
            </View>
          ) : null}
          <Button kind={hasToken ? 'ghost' : 'danger'} icon="unlink-outline" label={hasToken ? 'Unlink only' : 'Stop tracking this book'}
            loading={unlinking === 'only'} disabled={!!unlinking}
            onPress={async () => {
              setUnlinking('only');
              try { await unlink(torrentId, hash); onLink(null); toast('Unlinked from Hardcover'); onClose(); }
              catch (e: any) { toast(e?.message ?? 'Could not unlink', 'err'); }
              finally { setUnlinking(null); }
            }} />
          {hasToken ? (
            <>
              <Text style={T.small}>Unlink and remove from Hardcover also deletes its reading dates and rating there.</Text>
              <Button kind="danger" icon="trash-outline" label="Unlink and remove from Hardcover"
                loading={unlinking === 'remove'} disabled={!!unlinking}
                onPress={async () => {
                  if (!(await confirmAction('Remove from Hardcover?', `“${link.title}” will be deleted from your Hardcover shelves, with its reading dates and rating there. This cannot be undone.`, 'Remove'))) return;
                  setUnlinking('remove');
                  try {
                    await deleteHardcoverBook(link.userBookId);
                    await unlink(torrentId, hash);
                    onLink(null);
                    toast('Removed from Hardcover');
                    onClose();
                  } catch (e: any) {
                    toast(e?.message ?? 'Could not remove from Hardcover', 'err');
                  } finally {
                    setUnlinking(null);
                  }
                }} />
            </>
          ) : null}
        </View>
      </Sheet>
    );
  }

  return (
    <Sheet visible={visible} onClose={onClose} title="Match on Hardcover">
      <FlatList
        data={results ?? []}
        keyExtractor={(b) => String(b.id)}
        style={{ maxHeight: 480 }}
        ListHeaderComponent={(
          <View style={{ paddingHorizontal: 20, marginBottom: 8, gap: 12 }}>
            {ratingBlock}
            {count > 1 && <RangeControls count={count} current={current} whole={whole} from={from} to={to} onChange={applyRange} />}
            <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: C.bg, borderRadius: R.md, borderWidth: 1, borderColor: C.line, paddingHorizontal: 12, height: 48 }}>
              <Ionicons name="search" size={18} color={C.faint} />
              <Input value={q} onChangeText={(v) => { qRef.current = v; setQ(v); }} onSubmitEditing={() => search()} returnKeyType="search" placeholderTextColor={C.faint} accessibilityLabel="Search Hardcover"
                placeholder="Search Hardcover" style={{ flex: 1, color: C.text, marginLeft: 8 }} />
              {busy ? <ActivityIndicator color={C.accent} /> : null}
            </View>
          </View>
        )}
        ListEmptyComponent={results && !busy ? <Text style={[T.body, { textAlign: 'center', padding: 24 }]}>No matches. Try the title only.</Text> : null}
        renderItem={({ item }) => (
          <Tap onPress={async () => {
            setLinking(item.id);
            try {
              const l = await linkBook(torrentId, item, hash, whole ? undefined : { fromIndex: from, toIndex: to });
              onLink(l); toast('Marked Currently Reading on Hardcover'); onClose();
            }
            catch (e: any) { toast(e.message, 'err'); }
            finally { setLinking(null); }
          }} scaleTo={0.99} style={{ flexDirection: 'row', gap: 12, alignItems: 'center', paddingHorizontal: 20, paddingVertical: 8 }}>
            {item.image ? <Image source={{ uri: item.image }} style={{ width: 40, height: 60, borderRadius: 4, backgroundColor: C.elevated }} /> : <Cover title={item.title} size={40} radius={4} />}
            <View style={{ flex: 1 }}>
              <Text numberOfLines={2} style={[T.title, bookFont(16)]}>{item.title}</Text>
              <Text numberOfLines={1} style={T.small}>{[item.authors.slice(0, 2).join(', '), item.year].filter(Boolean).join(' · ')}{item.hasAudio ? ' · 🎧' : ''}</Text>
            </View>
            {linking === item.id ? <ActivityIndicator color={C.accent} /> : <Ionicons name="add-circle-outline" size={24} color={C.accent} />}
          </Tap>
        )}
      />
    </Sheet>
  );
}

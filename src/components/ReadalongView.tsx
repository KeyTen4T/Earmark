// The read-along reading panel shown inside the player, in place of the artwork and title block.
// It shows the EPUB the anchors were built from, highlights the paragraph being read, follows the
// audio as it plays, and seeks when a paragraph is tapped. The book text is never stored in the
// synced record: it is read from a local copy of the EPUB (see src/readalong/source.ts).
//
// The list renders only a moving slice of the book (see src/readalong/window.ts): while following,
// the slice is centred so the current paragraph sits ~30 rows from the top; while the reader browses
// by hand it is only ever *grown* toward the edge they reach, so no row is pulled out from under the
// scroll offset (re-centring there raced the viewport through the book and left it blank).
// Following uses *measured* row offsets (each row's content-relative y, captured via a
// CellRendererComponent) rather than `scrollToIndex`, whose estimated frames land wrong on a fresh
// window after a big seek.
//
// Works on the phone and in the desktop app's centred player column.

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, AppState, FlatList, Platform, Text, View, type ViewToken } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { C, R, T, accentWash, textWash, readalongDim, SERIF } from '../theme';
import { Bar, Button, Tap } from './ui';
import { BookPages, FULL_ROW, type BookCover } from './BookPages';
import { PinchText } from './PinchText';
import { locate, nearestKnownPara, paragraphStartWord, timeForWord, type ReadalongRecord } from '../readalong/anchors';
import { extrapolatePosition, type PositionClock } from '../player/position';
import { loadParagraphs, type ParagraphSource } from '../readalong/source';
import { progressPercent, type BuildProgress } from '../readalong/build-progress';
import { readText, type ReadStyle } from '../read-style';
import { useReadSize } from '../use-read-style';
import { computeWindow, shouldRecentre, growWindow, type WindowRange } from '../readalong/window';

const FOLLOW_RESUME_MS = 10_000;
const CURRENT_VIEW_POSITION = 0.33; // keep the current paragraph about a third from the top
// Look this far ahead of playback so a paragraph highlights as the narrator starts it.
const HIGHLIGHT_LEAD_SECONDS = 0.3;
// Recompute the highlight faster than the player's status updates; the clock is extrapolated.
// The tick only re-renders when the paragraph actually changes (see the effect below), so 100 ms is
// cheap and keeps a paragraph switch within ~0.1 s of the first-word anchor.
const HIGHLIGHT_TICK_MS = 100;
// Any scroll within this long of a programmatic scroll is treated as ours, not the reader's.
const PROGRAMMATIC_MS = 1000;
const INITIAL_RENDER = 40; // covers the ~30 rows above the current paragraph in a fresh window
const EMPTY_WINDOW: WindowRange = { start: 0, end: 0 };

type Phase = 'loading' | 'downloading' | 'ready' | 'error';
/** One rendered row, carrying its absolute paragraph index for the highlight and tap-to-seek. */
type Row = { text: string; index: number };
type PendingScroll = { index: number; viewPosition: number };

export const ReadalongView = React.memo(function ReadalongView({ audioHash, record, fileId, clock: clockRef, playing: ticking, stillAt, build, onSeek, onManage, onWho, chromeHidden = false, onChrome, bottomInset = 0, look = 'scroll', cover }: {
  /** The audiobook's info-hash: the local EPUB copy is stored under it. */
  audioHash: string;
  record: ReadalongRecord;
  fileId: number;
  /** Enough player state to estimate the current position between status updates. A ref, so a status update redraws nothing here. */
  clock: React.RefObject<PositionClock>;
  playing: boolean;
  /** The place while paused, which moves only by a jump; -1 while playing. */
  stillAt: number;
  /** How far the build of this book's read-along is, while one is running. */
  build?: BuildProgress | null;
  onSeek: (seconds: number) => void;
  onManage?: () => void;
  /** "Who's this again?" for a paragraph, given the one being read: held, right-clicked, or the header button. */
  onWho?: (para: number, current: number) => void;
  /** The player's controls are hidden: this view's own header row and notes go too. */
  chromeHidden?: boolean;
  /** Hides the player's controls (true) or shows them again. Without it there is no button for it. */
  onChrome?: (hide: boolean) => void;
  /** What the system draws over the bottom of the screen: with the controls hidden the text runs on under it, buttons don't. */
  bottomInset?: number;
  /** How the text is shown (Settings → Look → Read-along). The rest of this file is about 'scroll'; 'book' has BookPages. */
  look?: ReadStyle;
  /** What is on the closed book's cover, and its title at the top of each page. */
  cover?: BookCover;
}) {
  const [source, setSource] = useState<ParagraphSource | null>(null);
  const [phase, setPhase] = useState<Phase>('loading');
  const [error, setError] = useState('');
  const [current, setCurrent] = useState<{ para: number; word: number } | null>(null);
  const [located, setLocated] = useState(false);
  const [follow, setFollow] = useState(true);
  const [win, setWin] = useState<WindowRange>(EMPTY_WINDOW);
  const [appActive, setAppActive] = useState(AppState.currentState !== 'background');

  const listRef = useRef<FlatList<Row>>(null);
  const followTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const programmaticUntil = useRef(0);

  // Measured content-relative y for each rendered row, keyed by absolute paragraph index.
  const rowY = useRef(new Map<number, number>());
  const viewportH = useRef(0);
  const pending = useRef<PendingScroll | null>(null);
  const lastOffset = useRef(-1);
  // Browsing growth: the reader's live offset and the content height, a one-shot guard so only one
  // grow is applied until the new slice has rendered, and — on the web, which has no native
  // maintainVisibleContentPosition — the content height before rows were prepended above, so
  // onContentSizeChange can hold the view in place.
  const scrollOffset = useRef(0);
  const contentH = useRef(0);
  const growLock = useRef(false);
  const prependFrom = useRef<{ height: number; offset: number } | null>(null);

  // Stable snapshots for the FlatList callbacks, which must not change identity between renders.
  const sourceRef = useRef(source); sourceRef.current = source;
  const winRef = useRef(win); winRef.current = win;
  const followRef = useRef(follow); followRef.current = follow;
  const currentRef = useRef(current); currentRef.current = current;

  const hasAnchors = useMemo(
    // A partial build shows the text even for a file it has not reached yet, with the
    // "still building" note in place of a highlight.
    () => !!record.partial || !!record.files.find((f) => f.id === fileId && f.anchors.length > 0),
    [record, fileId],
  );

  const rows = useMemo<Row[]>(() => {
    if (!source) return [];
    const out: Row[] = [];
    for (let i = win.start; i < win.end && i < source.paragraphs.length; i++) out.push({ text: source.paragraphs[i], index: i });
    return out;
  }, [source, win]);

  // Each new part of a running build is a new record with more timing for the same words. Only a different
  // EPUB reloads the text: a reload rebuilds the list, and the reader could lose their place.
  const recordRef = useRef(record); recordRef.current = record;
  const textKey = `${record.epub.hash}:${record.epub.fileId}:${record.epub.paragraphsSha1}`;
  const loadRun = useRef(0); // only the newest load may show anything: Retry starts one beside the effect's
  const load = useCallback(() => {
    const my = ++loadRun.current;
    // A file that was never part of the build has no anchors: there is nothing to read along to, so
    // don't download the EPUB just to show the message.
    if (!hasAnchors) { setSource(null); setError(''); setPhase('ready'); return; }
    setPhase('loading');
    setError('');
    setCurrent(null);
    setLocated(false);
    setWin(EMPTY_WINDOW);
    rowY.current.clear();
    pending.current = null;
    lastOffset.current = -1;
    prependFrom.current = null;
    growLock.current = false;
    loadParagraphs(audioHash, recordRef.current, () => { if (my === loadRun.current) setPhase('downloading'); })
      .then((s) => { if (my === loadRun.current) { setSource(s); setPhase('ready'); } })
      .catch((e: unknown) => {
        if (my !== loadRun.current) return;
        setSource(null);
        setError(e instanceof Error ? e.message : 'Could not open the EPUB.');
        setPhase('error');
      });
  }, [audioHash, textKey, hasAnchors]);

  useEffect(() => {
    load();
    return () => { loadRun.current++; };
  }, [load]);

  // Ignore the layout scroll events that follow the list appearing.
  useEffect(() => {
    if (phase !== 'ready') return;
    programmaticUntil.current = Date.now() + PROGRAMMATIC_MS;
  }, [phase]);

  // Immersive reading collapses this view's header (and the player's chrome), which resizes the
  // list. A resize can make the native scroll emit a scroll event; treat it as ours so it does not
  // flip follow mode off while the list repositions itself.
  useEffect(() => {
    programmaticUntil.current = Date.now() + PROGRAMMATIC_MS;
  }, [chromeHidden]);

  // Track visibility: the highlight tick re-renders the list, which is wasted when nothing is drawn.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => setAppActive(next !== 'background'));
    return () => sub.remove();
  }, []);

  // The paragraph under the playhead, recomputed every HIGHLIGHT_TICK_MS from an extrapolated
  // position (not on every status tick). The 0.3 s lead moves the highlight on as the narrator
  // starts a paragraph. While the app is not active the tick is stopped, then resumed with an
  // immediate recompute. While paused the playhead only moves by a jump, so each new place is looked up once.
  useEffect(() => {
    if (!source || phase !== 'ready' || !hasAnchors) { setCurrent(null); setLocated(false); return; }
    if (!appActive) return;
    const compute = () => {
      const seconds = extrapolatePosition(clockRef.current, Date.now()) + HIGHLIGHT_LEAD_SECONDS;
      const found = locate(record, source.wordToPara, fileId, seconds);
      // Only a paragraph change should re-render the list; the word can move within a paragraph.
      setCurrent((prev) => (prev && found && prev.para === found.para ? prev : found));
      setLocated(true);
    };
    compute();
    if (!ticking) return;
    const id = setInterval(compute, HIGHLIGHT_TICK_MS);
    return () => clearInterval(id);
  }, [source, phase, hasAnchors, record, fileId, appActive, ticking, stillAt]);

  // Going back to the current paragraph rebuilds the slice around it and remounts the list, the
  // same path a seek takes. The remount drops the row measurements taken against the browsed slice
  // (which following would otherwise position by, and which a prepend invalidates); browsing itself
  // only ever extends the slice, so the rows under the reader never move.
  const [listKey, setListKey] = useState(0);
  /** The text was opened at an untimed spot by the partial-record path, not by the reader. */
  const autoOpened = useRef(false);
  const refollow = useCallback(() => {
    if (followTimer.current) { clearTimeout(followTimer.current); followTimer.current = null; }
    const src = sourceRef.current;
    const cur = currentRef.current;
    if (src && cur && src.paragraphs.length) {
      rowY.current.clear();
      lastOffset.current = -1;
      prependFrom.current = null;
      growLock.current = false;
      pending.current = { index: cur.para, viewPosition: CURRENT_VIEW_POSITION };
      setWin(computeWindow(cur.para, src.paragraphs.length, EMPTY_WINDOW));
      setListKey((k) => k + 1);
      programmaticUntil.current = Date.now() + PROGRAMMATIC_MS;
    }
    setFollow(true);
  }, []);

  const armResume = useCallback(() => {
    if (followTimer.current) clearTimeout(followTimer.current);
    followTimer.current = setTimeout(refollow, FOLLOW_RESUME_MS);
  }, [refollow]);

  /** When following last stopped: a pinch may begin as a drag of the list, which is not the reader leaving. */
  const droppedAt = useRef(0);
  const pauseFollow = useCallback(() => {
    if (followRef.current) droppedAt.current = Date.now();
    pending.current = null;
    lastOffset.current = -1; // the reader moved the list, so our last offset no longer holds
    setFollow(false);
    armResume();
  }, [armResume]);

  const resumeFollow = refollow;
  const pinched = useRef(false);
  const scrollRef = useRef<(index: number, viewPosition?: number, animated?: boolean) => void>(() => {});
  const onPinchStart = useCallback(() => { pinched.current = !followRef.current && Date.now() - droppedAt.current < 700; }, []);
  const onPinchEnd = useCallback((changed: boolean) => { if (!changed && pinched.current) refollow(); }, [refollow]);

  // Another text size moves every row: the list is built again around the paragraph being read, or while the reader
  // browses around the one at the top, as far up or down as it was.
  const textSize = useReadSize();
  /** Android ignores a scroll to rows the new list has not got room for yet, so the place is gone to again once it has. */
  const settling = useRef<ReturnType<typeof setTimeout>[]>([]);
  const settle = (row: () => number | undefined, viewPosition: number) => {
    settling.current.forEach(clearTimeout);
    settling.current = [60, 160, 400].map((ms) => setTimeout(() => {
      const index = row();
      if (index == null || Date.now() > programmaticUntil.current) return; // the reader is scrolling by now
      lastOffset.current = -1;
      scrollRef.current(index, viewPosition, false);
    }, ms));
  };
  useEffect(() => () => settling.current.forEach(clearTimeout), []);
  const lastSize = useRef(textSize);
  useEffect(() => {
    const was = lastSize.current;
    lastSize.current = textSize;
    const src = sourceRef.current;
    if (was === textSize || look === 'book' || !src?.paragraphs.length) return;
    if ((followRef.current || pinched.current) && currentRef.current) {
      pinched.current = false;
      refollow();
      settle(() => (followRef.current ? currentRef.current?.para : undefined), CURRENT_VIEW_POSITION);
      return;
    }
    let top = -1;
    rowY.current.forEach((y, i) => { if (y <= scrollOffset.current + 1 && i > top) top = i; });
    if (top < 0) top = Math.min(src.paragraphs.length - 1, winRef.current.start);
    const up = viewportH.current > 0 ? ((rowY.current.get(top) ?? scrollOffset.current) - scrollOffset.current) / viewportH.current : 0;
    rowY.current.clear();
    lastOffset.current = -1;
    prependFrom.current = null;
    growLock.current = false;
    const viewPosition = up * (textSize / was) ** 2; // larger letters, and fewer to a line
    pending.current = { index: top, viewPosition };
    setWin(computeWindow(top, src.paragraphs.length, EMPTY_WINDOW));
    setListKey((k) => k + 1);
    programmaticUntil.current = Date.now() + PROGRAMMATIC_MS;
    settle(() => (followRef.current ? undefined : top), viewPosition);
  }, [textSize, look, refollow]);

  useEffect(() => () => { if (followTimer.current) clearTimeout(followTimer.current); }, []);

  // Bring `absIndex` to `viewPosition` down the viewport using its measured y. If it has not laid
  // out yet (a fresh window), remember the request and run it from the row's onLayout.
  const scrollToRow = useCallback((absIndex: number, viewPosition = CURRENT_VIEW_POSITION, animated = true) => {
    if (viewportH.current <= 0) { pending.current = { index: absIndex, viewPosition }; return; }
    const y = rowY.current.get(absIndex);
    if (y == null) { pending.current = { index: absIndex, viewPosition }; return; }
    pending.current = null;
    const offset = Math.max(0, y - viewportH.current * viewPosition);
    if (Math.abs(offset - lastOffset.current) < 1) return; // already there
    lastOffset.current = offset;
    programmaticUntil.current = Date.now() + PROGRAMMATIC_MS;
    listRef.current?.scrollToOffset({ offset, animated });
  }, []);

  scrollRef.current = scrollToRow;

  const onRowLayout = useCallback((index: number, y: number) => {
    rowY.current.set(index, y);
    const p = pending.current;
    if (p && p.index === index) scrollToRow(p.index, p.viewPosition, false);
    else if (followRef.current && currentRef.current?.para === index) scrollToRow(index);
  }, [scrollToRow]);

  // The cell wrapper is the direct child of the scroll content, so its onLayout y is exactly the
  // content-relative offset VirtualizedList itself measures. The item's own onLayout is relative to
  // this wrapper (always ~0), so it is no use for positioning.
  const WindowCell = useCallback((props: any) => {
    const { item, onLayout, style, children } = props;
    return (
      <View style={style} onLayout={(e) => { onLayout?.(e); onRowLayout(item.index, e.nativeEvent.layout.y); }}>
        {children}
      </View>
    );
  }, [onRowLayout]);

  const onListLayout = useCallback((e: { nativeEvent: { layout: { height: number } } }) => {
    viewportH.current = e.nativeEvent.layout.height;
    if (followRef.current && currentRef.current) scrollToRow(currentRef.current.para);
    else if (pending.current) scrollToRow(pending.current.index, pending.current.viewPosition, false);
  }, [scrollToRow]);

  // A partial record with no timing for this spot has no current paragraph to centre on: open the
  // text near the closest timed paragraph instead, so it is there to browse.
  useEffect(() => {
    if (phase !== 'ready' || !source || current || !record.partial || !located) return;
    if (win.end > win.start) return;
    const N = source.paragraphs.length;
    if (N <= 0) return;
    const para = Math.min(N - 1, nearestKnownPara(record, source.wordToPara, fileId, extrapolatePosition(clockRef.current, Date.now())));
    rowY.current.clear();
    lastOffset.current = -1;
    pending.current = { index: para, viewPosition: CURRENT_VIEW_POSITION };
    setWin(computeWindow(para, N, EMPTY_WINDOW));
    programmaticUntil.current = Date.now() + PROGRAMMATIC_MS;
    autoOpened.current = true;
  }, [phase, source, current, record, located, win, fileId]);

  // Positioning that opening may outlast the programmatic grace period and read as the reader's own
  // scroll, which turns following off. When timing then arrives for this spot and the reader never
  // dragged or wheeled, follow again.
  useEffect(() => {
    if (!current || follow || !autoOpened.current) return;
    autoOpened.current = false;
    refollow();
  }, [current, follow, refollow]);

  // Recentre + follow. While following, a window is chosen so the current paragraph sits ~30 rows
  // in; while the reader browses (follow off), the window is only grown by the viewability handler.
  useEffect(() => {
    if (phase !== 'ready' || !source || !current) return;
    const N = source.paragraphs.length;
    if (N <= 0) return;
    const empty = win.end <= win.start;
    const outside = empty || current.para < win.start || current.para >= win.end;
    if (follow && (outside || shouldRecentre(current.para, N, win))) {
      const next = computeWindow(current.para, N, win);
      if (next.start !== win.start || next.end !== win.end) {
        // A fresh window must not inherit the old offset: reset to the top and let the measured
        // current row position itself once it has laid out.
        rowY.current.clear();
        lastOffset.current = -1;
        pending.current = { index: current.para, viewPosition: CURRENT_VIEW_POSITION };
        setWin(next);
        programmaticUntil.current = Date.now() + PROGRAMMATIC_MS;
        listRef.current?.scrollToOffset({ offset: 0, animated: false });
        return;
      }
    }
    if (!follow) return;
    const id = setTimeout(() => scrollToRow(current.para), 0);
    return () => clearTimeout(id);
  }, [source, phase, follow, current?.para, win, scrollToRow]);

  // Only a scroll outside the programmatic grace period is the reader's. The offset is tracked
  // unconditionally for the web prepend correction (see onContentSizeChange).
  const handleScroll = useCallback((e: { nativeEvent: { contentOffset: { y: number } } }) => {
    scrollOffset.current = e.nativeEvent.contentOffset.y;
    if (Date.now() < programmaticUntil.current) return;
    pauseFollow();
  }, [pauseFollow]);

  // Drags and (on the web) wheel movement are unambiguous user intent.
  const userIntent = useCallback(() => {
    programmaticUntil.current = 0;
    autoOpened.current = false;
    pauseFollow();
  }, [pauseFollow]);

  const onContentSizeChange = useCallback((_width: number, height: number) => {
    const from = prependFrom.current;
    prependFrom.current = null;
    const grew = from != null && from.height > 0 && height > from.height;
    contentH.current = height;
    if (!grew) return;
    // react-native-web does not implement maintainVisibleContentPosition, so the rows prepended
    // above pushed the visible content down by the added height. Scroll by it, without animation
    // and inside the programmatic grace period, so it is not mistaken for the reader scrolling.
    // The target is counted from the offset at the moment of the prepend, not the live one: Chromium's
    // own scroll anchoring may already have moved the view, and adding the height again would double it.
    programmaticUntil.current = Date.now() + PROGRAMMATIC_MS;
    listRef.current?.scrollToOffset({ offset: from!.offset + (height - from!.height), animated: false });
  }, []);

  // Re-arm browsing growth once the slice it applied has been rendered.
  useEffect(() => { growLock.current = false; }, [win]);

  // While the reader scrolls by hand, *grow* the slice toward the edge they reach; it is never
  // re-centred here, so rows are never dropped out from under the scroll offset. Appending below
  // needs no correction (existing rows keep their y); prepending above leaves the existing rows'
  // measured y stale, so they are dropped and the list holds the view in place via
  // maintainVisibleContentPosition (Android) or onContentSizeChange (web).
  const viewabilityConfig = useRef({ itemVisiblePercentThreshold: 10 }).current;
  const onViewableItemsChanged = useRef((info: { viewableItems: ViewToken<Row>[] }) => {
    if (Date.now() < programmaticUntil.current) return;
    if (followRef.current) return; // following recentres itself
    if (growLock.current) return;  // a grow is applied; wait until it has rendered
    const src = sourceRef.current;
    if (!src || !src.paragraphs.length) return;
    const items = info.viewableItems
      .filter((v) => v.item)
      .sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
    if (!items.length) return;
    const first = items[0].item.index;
    const last = items[items.length - 1].item.index;
    const w = winRef.current;
    const next = growWindow(first, last, src.paragraphs.length, w);
    if (next.start === w.start && next.end === w.end) return;
    growLock.current = true;
    if (next.start < w.start) {
      // Rows were prepended, so every existing row's content-relative y has shifted.
      rowY.current.clear();
      if (Platform.OS === 'web' && contentH.current > 0) prependFrom.current = { height: contentH.current, offset: scrollOffset.current };
    }
    setWin(next);
  }).current;

  // Android's ScrollView supports maintainVisibleContentPosition natively; react-native-web 0.21.3
  // does not implement it, so the web path corrects by hand above. Enabled only while browsing, so
  // it cannot fight the follow path's own repositioning after its remount.
  const MVCP = useMemo(() => ({ minIndexForVisible: 0 }), []);

  const onParagraph = useCallback((index: number) => {
    if (!source) return;
    const word = paragraphStartWord(source.wordToPara, index);
    const t = timeForWord(record, fileId, word);
    if (t == null) return;
    setCurrent({ para: index, word });
    onSeek(t);
  }, [source, record, fileId, onSeek]);

  // Kept in a ref so the memoised rows do not re-render when the player does.
  const onWhoRef = useRef(onWho); onWhoRef.current = onWho;
  const askWho = useCallback((index: number) => {
    // Without timing for this spot there is no telling what has been heard.
    if (currentRef.current) onWhoRef.current?.(index, currentRef.current.para);
  }, []);

  const book = look === 'book';
  const placeNow = useCallback(() => {
    if (!source) return null;
    const found = locate(record, source.wordToPara, fileId, extrapolatePosition(clockRef.current, Date.now()) + HIGHLIGHT_LEAD_SECONDS);
    if (!found) return null;
    const first = paragraphStartWord(source.wordToPara, found.para);
    return { para: found.para, word: found.word - first, words: paragraphStartWord(source.wordToPara, found.para + 1) - first };
  }, [source, record, fileId]);
  const nearest = useCallback(() => (source ? nearestKnownPara(record, source.wordToPara, fileId, extrapolatePosition(clockRef.current, Date.now())) : 0), [source, record, fileId]);

  const noText = !!source && source.paragraphs.length === 0;
  // The chip shows once the reader has scrolled away from the paragraph being read.
  const showChip = !book && !follow && current && phase === 'ready';
  const chip = (
    <Tap onPress={resumeFollow} hitSlop={8} accessibilityLabel="Back to current" style={{
      flexDirection: 'row', alignItems: 'center', gap: 6,
      paddingHorizontal: 12, height: 28, borderRadius: R.pill, backgroundColor: C.elevated,
      borderWidth: 1, borderColor: C.accent,
    }}>
      <Ionicons name="locate" size={13} color={C.accent} />
      <Text numberOfLines={1} style={{ color: C.accent, fontSize: 12, fontWeight: '700' }}>Back to current</Text>
    </Tap>
  );

  return (
    <View style={{ flex: 1 }}>
      {/* Header: a fixed 28px row with 8px below it. While the controls show it holds the chip (once the reader has
          scrolled away) and this view's buttons; while they are hidden only the chip survives, on its own. */}
      {chromeHidden ? (
        showChip ? (
          <View style={{ paddingBottom: 8 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', height: 28 }}>
              {chip}
            </View>
          </View>
        ) : null
      ) : (
        <View style={{ paddingBottom: 8 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', height: 28 }}>
            <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center' }}>
              {showChip ? chip : null}
            </View>
            {onWho && current && phase === 'ready' ? (
              <Tap onPress={() => askWho(current.para)} scaleTo={0.94} hitSlop={8} accessibilityLabel="Who’s speaking, and who’s here" style={{
                flexDirection: 'row', alignItems: 'center', gap: 5, height: 28, paddingHorizontal: 11, borderRadius: R.pill, marginRight: onManage || onChrome ? 14 : 0,
                backgroundColor: C.elevated, borderWidth: 1, borderColor: C.line,
              }}>
                <Ionicons name="people-outline" size={13} color={C.sub} />
                <Text numberOfLines={1} style={{ color: C.sub, fontSize: 12, fontWeight: '700' }}>Who’s who</Text>
              </Tap>
            ) : null}
            {onManage ? (
              <Tap onPress={onManage} scaleTo={0.94} hitSlop={8} accessibilityLabel="Manage read-along" style={{
                width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center',
                backgroundColor: C.elevated, borderWidth: 1, borderColor: C.line,
              }}>
                <Ionicons name="options-outline" size={13} color={C.sub} />
              </Tap>
            ) : null}
            {onChrome ? (
              <Tap onPress={() => onChrome(true)} scaleTo={0.94} hitSlop={8} accessibilityLabel="Hide the controls" style={{
                width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center', marginLeft: onManage ? 14 : 0,
                backgroundColor: C.elevated, borderWidth: 1, borderColor: C.line,
              }}>
                <Ionicons name="expand-outline" size={13} color={C.sub} />
              </Tap>
            ) : null}
          </View>
        </View>
      )}

      {!chromeHidden && build ? (
        <View accessible accessibilityLabel={build.value == null ? build.label : `${build.label}, ${progressPercent(build.value)}`}
          style={{ gap: 6, paddingBottom: 10 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Text numberOfLines={1} style={[T.small, { flex: 1, color: C.sub }]}>{build.label}</Text>
            {build.value == null ? null : (
              <Text style={[T.small, { color: C.sub, fontVariant: ['tabular-nums'] }]}>{progressPercent(build.value)}</Text>
            )}
          </View>
          {build.value == null ? null : <Bar value={build.value} height={4} />}
        </View>
      ) : null}

      {!chromeHidden && phase === 'ready' && source && !source.sha1Ok ? (
        <View style={{
          flexDirection: 'row', alignItems: 'center', gap: 8, padding: 10, marginBottom: 8, borderRadius: R.md,
          backgroundColor: accentWash(0.12), borderWidth: 1, borderColor: accentWash(0.35),
        }}>
          <Ionicons name="warning-outline" size={16} color={C.accent} />
          <Text style={{ color: C.text, flex: 1, fontSize: 12 }}>
            This copy of the EPUB doesn’t match the read-along; rebuild it on the desktop.
          </Text>
        </View>
      ) : null}

      {/* A partial build has no timing for the audio outside its covered ranges; the text stays
          browsable, but the highlight does not follow and tapping an untimed paragraph does nothing. */}
      {!chromeHidden && record.partial && located && !current ? (
        <View style={{
          flexDirection: 'row', alignItems: 'center', gap: 8, padding: 10, marginBottom: 8, borderRadius: R.md,
          backgroundColor: accentWash(0.12), borderWidth: 1, borderColor: accentWash(0.35),
        }}>
          <Ionicons name="time-outline" size={16} color={C.accent} />
          <Text style={{ color: C.text, flex: 1, fontSize: 12 }}>
            Timing for this part isn’t ready yet — still building.
          </Text>
        </View>
      ) : null}

      <View style={{ flex: 1 }}>
        {!hasAnchors ? (
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10, paddingHorizontal: 24 }}>
            <Ionicons name="book-outline" size={30} color={C.faint} />
            <Text style={[T.body, { textAlign: 'center' }]}>No read-along for this file</Text>
          </View>
        ) : (phase === 'loading' || phase === 'downloading') && !book ? (
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 }}>
            <ActivityIndicator color={C.accent} />
            <Text style={T.body}>{phase === 'downloading' ? 'Downloading the EPUB…' : 'Reading the EPUB…'}</Text>
          </View>
        ) : phase === 'error' ? (
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 14, paddingHorizontal: 20 }}>
            <Ionicons name="alert-circle-outline" size={34} color={C.danger} />
            <Text style={[T.body, { textAlign: 'center' }]}>{error}</Text>
            <Button kind="ghost" icon="refresh" label="Retry" onPress={load} />
          </View>
        ) : noText ? (
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10, paddingHorizontal: 24 }}>
            <Ionicons name="document-outline" size={30} color={C.faint} />
            <Text style={[T.body, { textAlign: 'center' }]}>This EPUB has no readable paragraphs.</Text>
          </View>
        ) : located && !current && !record.partial ? (
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10, paddingHorizontal: 24 }}>
            <Ionicons name="help-circle-outline" size={30} color={C.faint} />
            <Text style={[T.body, { textAlign: 'center' }]}>
              No paragraph matches this playback position. The read-along may not cover this part of the file.
            </Text>
          </View>
        ) : (
          <PinchText enabled={phase === 'ready'} onStart={onPinchStart} onEnd={onPinchEnd}>
          {book ? (
          <BookPages textSize={textSize} paragraphs={phase === 'ready' ? source?.paragraphs ?? null : null} textKey={textKey} cover={cover ?? { title: record.epub.title }} title={cover?.title ?? record.epub.title}
            loading={phase === 'downloading' ? 'Downloading the EPUB…' : 'Reading the EPUB…'}
            current={current?.para ?? -1} stillAt={stillAt} placeNow={placeNow} fallback={nearest} playing={ticking && appActive}
            onParagraph={onParagraph} onWho={askWho} resumeMs={FOLLOW_RESUME_MS} full={chromeHidden ? bottomInset : undefined} />
        ) : (
          <FlatList
            key={listKey}
            ref={listRef}
            data={rows}
            keyExtractor={(item) => String(item.index)}
            extraData={`${current?.para}|${textSize}`} // rows only re-render for the highlight or another size
            CellRendererComponent={WindowCell}
            renderItem={({ item }) => (
              <Paragraph size={textSize} text={item.text} index={item.index} current={item.index === current?.para} onPress={onParagraph} onWho={askWho} />
            )}
            onLayout={onListLayout}
            onContentSizeChange={onContentSizeChange}
            onScroll={handleScroll}
            onScrollBeginDrag={userIntent}
            {...(Platform.OS === 'web' ? ({ onWheel: userIntent } as any) : null)}
            scrollEventThrottle={100}
            onViewableItemsChanged={onViewableItemsChanged}
            viewabilityConfig={viewabilityConfig}
            // Keep the visible row fixed when the reader's browsing prepends rows above it. Only
            // while browsing: the follow path remounts and repositions the list itself.
            maintainVisibleContentPosition={follow ? undefined : MVCP}
            // Android's default is true; the slice is replaced under a live scroll offset, where
            // detaching clipped cells can leave the whole panel blank.
            removeClippedSubviews={false}
            showsVerticalScrollIndicator={false}
            initialNumToRender={INITIAL_RENDER}
            maxToRenderPerBatch={INITIAL_RENDER}
            windowSize={15}
            contentContainerStyle={{ paddingVertical: 6, paddingBottom: 40 + (chromeHidden ? bottomInset : 0) }}
          />
          )}
          </PinchText>
        )}
        {/* The way back, always in sight. In the Book style it stands in the page's bottom margin, beside the arrows. */}
        {chromeHidden && onChrome ? (
          <Tap onPress={() => onChrome(false)} scaleTo={0.94} hitSlop={10} accessibilityLabel="Show the controls" style={{
            position: 'absolute', right: book ? 6 : 0, bottom: bottomInset + FULL_ROW, width: 44, height: 28, borderRadius: R.pill, alignItems: 'center', justifyContent: 'center',
            backgroundColor: C.elevated, borderWidth: 1, borderColor: C.line,
          }}>
            <Ionicons name="contract-outline" size={15} color={C.text} />
          </Tap>
        ) : null}
      </View>
    </View>
  );
});

const Paragraph = React.memo(function Paragraph({ size, text, index, current, onPress, onWho }: {
  size: number; text: string; index: number; current: boolean; onPress: (index: number) => void; onWho: (index: number) => void;
}) {
  return (
    <Tap onPress={() => onPress(index)} onMenu={() => onWho(index)} scaleTo={1} style={{ paddingVertical: 7, paddingHorizontal: 2 }}>
      <Text
        style={{
          fontFamily: SERIF,
          ...readText(size),
          color: current ? C.accent : textWash(readalongDim()),
        }}
      >
        {text}
      </Text>
    </Tap>
  );
});

// The read-along's Book style: the text on the pages of a book, which turn with the narrator. With Read the book
// opens from its cover. ReadalongView loads the text and knows the place; this only draws it.
//
// Every line is equally high and paragraphs are indented rather than spaced, so a page is a number of lines
// (src/readalong/pages.ts). A paragraph's own number of lines comes from laying it out once, unseen, at the page's
// width; only the paragraphs around the open pages are. A page then shows each paragraph through a window
// that is just as high as the lines it takes from it.
//
// Pages turn about a hinge on the left of the right-hand page. A leaf is a view twice as wide as a page with the page in one half,
// so the hinge is its centre: that is what Android turns a view about, and other origins come out skewed there.
// On a phone there is one page, and the leaf fades as it falls to the left; with room there are two, as in a book.

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Animated, Easing, PanResponder, Platform, StyleSheet, Text, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { C, R, SERIF, T, accentOnWash, accentWash, isDarkTheme, paletteFor, readalongDim, textWash } from '../theme';
import { isTV } from '../layout';
import { backward, compareSpots, followSpot, forward, lineOfWord, pagePieces, toMeasure, type Piece, type Spot } from '../readalong/pages';
import { CoverBackdrop } from './CoverBackdrop';
import { Cover, Tap } from './ui';
import { useCalm } from './motion';

const TURN_MS = 620;
const OPEN_MS = 950;
/** How long the closed book is seen before it opens, and how long it waits at most for the picture on its cover. */
const CLOSED_MS = 220;
const COVER_WAIT_MS = 1000;
const FOLLOW_TICK_MS = 250;
/** Two pages side by side from this width on. */
const SPREAD_WIDTH = 600;
const PAD_X = 20;
const PAD_TOP = 34; // holds the running title
const PAD_BOTTOM = 32; // holds the place in the book
const FOOTER = 36;
const INDENT = '\u2003';
const EDGE = 5; // the page edges that show beside and under the open pages

type Turn = { from: Spot; to: Spot; on: boolean };
export type BookCover = { title: string; uri?: string };

/** The closed book: its cover on a board of the same colours. */
function Board({ cover, w, h, onShown }: { cover: BookCover; w: number; h: number; onShown: () => void }) {
  const art = Math.min(w - 36, h - 60);
  // Bare until the picture is in: the colours that stand in for a missing one would flash by.
  const [shown, setShown] = useState(!cover.uri);
  useEffect(() => { if (shown) onShown(); }, [shown]);
  return (
    <View style={{ width: w, height: h, borderTopRightRadius: R.md, borderBottomRightRadius: R.md, borderTopLeftRadius: 4, borderBottomLeftRadius: 4, overflow: 'hidden', backgroundColor: C.elevated, alignItems: 'center', justifyContent: 'center' }}>
      <View style={[StyleSheet.absoluteFill, { opacity: shown ? 1 : 0, alignItems: 'center', justifyContent: 'center' }]}>
      <CoverBackdrop uri={cover.uri} top={0.25} bottom={0.45} fallback={<LinearGradient colors={paletteFor(cover.title)} style={[StyleSheet.absoluteFill, { opacity: 0.6 }]} />} />
      <Cover title={cover.title} uri={cover.uri} size={art} radius={R.sm} onReady={() => setShown(true)} />
      </View>
      <LinearGradient pointerEvents="none" colors={['rgba(0,0,0,0.45)', 'rgba(255,255,255,0.10)', 'rgba(0,0,0,0.18)', 'rgba(0,0,0,0)']} locations={[0, 0.35, 0.6, 1]}
        start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: 26 }} />
    </View>
  );
}

/** The paper of one page, darker toward the spine, with what is printed on it. */
function Paper({ side, w, h, children }: { side: 'left' | 'right'; w: number; h: number; children?: React.ReactNode }) {
  const right = side === 'right';
  const round = right ? { borderTopRightRadius: R.sm, borderBottomRightRadius: R.sm } : { borderTopLeftRadius: R.sm, borderBottomLeftRadius: R.sm };
  const dark = isDarkTheme() ? 0.34 : 0.14;
  return (
    <View style={[{ width: w, height: h, backgroundColor: C.elevated, overflow: 'hidden', borderWidth: 1, borderColor: C.line }, round]}>
      <LinearGradient pointerEvents="none" colors={[`rgba(0,0,0,${dark})`, 'rgba(0,0,0,0)']} start={{ x: right ? 0 : 1, y: 0 }} end={{ x: right ? 1 : 0, y: 0 }}
        style={{ position: 'absolute', top: 0, bottom: 0, width: 30, ...(right ? { left: 0 } : { right: 0 }) }} />
      {children}
    </View>
  );
}

function Printed({ pieces, paragraphs, current, lineH, head, foot, onPress, onWho }: {
  pieces: Piece[]; paragraphs: string[]; current: number; lineH: number; head: string; foot: string;
  onPress: (para: number) => void; onWho: (para: number) => void;
}) {
  const small = { position: 'absolute' as const, left: PAD_X, right: PAD_X, textAlign: 'center' as const, color: C.faint, fontSize: 11, fontFamily: SERIF };
  return (
    <View style={{ flex: 1, paddingTop: PAD_TOP, paddingHorizontal: PAD_X }}>
      <Text numberOfLines={1} maxFontSizeMultiplier={1} style={[small, { top: 9 }]}>{head}</Text>
      {pieces.map((p) => {
        const read = p.para === current;
        return (
          <Tap key={p.para} onPress={() => onPress(p.para)} onMenu={() => onWho(p.para)} scaleTo={1} style={{ height: p.count * lineH, overflow: 'hidden' }}>
            <View style={{ marginTop: -p.from * lineH }}>
              <Text style={[LINE, { color: read ? accentOnWash() : textWash(Math.max(0.82, readalongDim())) }]}>
                {INDENT}<Text style={read ? { backgroundColor: accentWash(0.1) } : null}>{paragraphs[p.para]}</Text>
              </Text>
            </View>
          </Tap>
        );
      })}
      <Text maxFontSizeMultiplier={1} style={[small, { bottom: 9 }]}>{foot}</Text>
    </View>
  );
}
const LINE = { fontFamily: SERIF, fontSize: 18, lineHeight: 30 };
const RULER_LINES = 11;

export const BookPages = React.memo(function BookPages({ paragraphs, textKey, cover, title, loading, current, stillAt, placeNow, fallback, playing, onParagraph, onWho, chromeHidden, onReveal, onQuietTouch, fullHeight, lift, resumeMs }: {
  /** The book's text, or null while it is being loaded: the book is closed until then. */
  paragraphs: string[] | null;
  /** Changes with the text, whose measurements then start over. */
  textKey: string;
  cover: BookCover;
  title: string;
  /** What is being waited for, under the closed book. */
  loading: string;
  /** The paragraph being read out, or -1. */
  current: number;
  /** The place while paused; -1 while playing. */
  stillAt: number;
  /** The paragraph being read out now, how many words into it the narrator is and how many it has. */
  placeNow: () => { para: number; word: number; words: number } | null;
  /** Where to open the book when nothing says what is being read out. */
  fallback: () => number;
  playing: boolean;
  onParagraph: (para: number) => void;
  onWho: (para: number) => void;
  /** The player's controls are hidden: the book takes their room. */
  chromeHidden: boolean;
  /** Shows the player's controls again. */
  onReveal?: () => void;
  /** A touch that may turn a page has begun: it doesn't bring the controls back by itself. */
  onQuietTouch?: () => void;
  /** The height there is while the controls are hidden, where they hide. The pages are made for that height, and the
   *  whole book is drawn smaller while the controls show, so that the text never moves to another page for them. */
  fullHeight?: number;
  /** How far the top of this view goes up when the controls hide. */
  lift: number;
  /** After this long on other pages, the book goes back to the narrator. */
  resumeMs: number;
}) {
  const calm = useCalm();
  const [box, setBox] = useState({ w: 0, h: 0 });
  const [ruler, setRuler] = useState<{ one: number; many: number }>({ one: 0, many: 0 });
  const [at, setAt] = useState<Spot | null>(null);
  const [goal, setGoal] = useState<Spot | null>(null);
  const [turn, setTurn] = useState<Turn | null>(null);
  const [follow, setFollow] = useState(true);
  const [, setMeasured] = useState(0);
  const [stage, setStage] = useState<'closed' | 'opening' | 'open'>(calm ? 'open' : 'closed');
  const [dressed, setDressed] = useState(false);
  const onDressed = useCallback(() => setDressed(true), []);

  // ---- The size of things.
  const spread = box.w >= SPREAD_WIDTH;
  const sides = spread ? 2 : 1;
  const H = Math.max(0, (fullHeight ?? box.h) - FOOTER);
  const paperH = Math.max(0, H - EDGE);
  const scale = fullHeight && !chromeHidden && box.h > 0 && H > 0 ? Math.max(0.3, Math.min(1, (box.h - FOOTER) / H)) : 1;
  const pageW = Math.floor((Math.min(box.w, 860) - EDGE * sides) / sides);
  const textW = pageW - PAD_X * 2 - 2; // the paper's own border
  const lineH = ruler.many ? (ruler.many - ruler.one) / (RULER_LINES - 1) : 0;
  const perPage = lineH > 0 ? Math.max(1, Math.floor((paperH - PAD_TOP - PAD_BOTTOM) / lineH)) : 0;
  const size = perPage * sides;
  const N = paragraphs?.length ?? 0;

  const state = useRef({ at, goal, turn, follow, stage }); state.current = { at, goal, turn, follow, stage };

  // ---- How many lines each paragraph takes, for this text at this width and text size.
  const heights = useRef({ key: '', lines: new Map<number, number>() }).current;
  const key = `${textKey}|${textW}|${lineH.toFixed(3)}`;
  if (heights.key !== key) { heights.key = key; heights.lines = new Map(); }
  const lines = useCallback((para: number) => heights.lines.get(para), [key]);

  // Another width breaks the lines elsewhere: the book stays open at the same paragraph.
  const lastKey = useRef(key);
  useEffect(() => {
    if (lastKey.current === key) return;
    lastKey.current = key;
    setTurn(null);
    const a = state.current.at;
    if (a) setGoal((g) => g ?? { para: a.para, line: 0 });
    setAt(null);
  }, [key]);
  const lastText = useRef(textKey);
  useEffect(() => {
    if (lastText.current === textKey) return;
    lastText.current = textKey;
    setAt(null); setGoal(null); setTurn(null);
  }, [textKey]);

  const measurable = N > 0 && size > 0 && textW > 60;
  const wanted = useMemo(() => {
    if (!measurable) return [];
    const all = new Set<number>();
    for (const s of [goal, at]) if (s) for (const p of toMeasure(s, size, size * 3, lines, N)) all.add(p);
    return [...all].sort((a, b) => a - b);
  }, [measurable, goal, at, size, lines, N, heights.lines.size]);
  const batch = useRef(new Set<number>());
  batch.current = new Set(wanted);
  const onMeasured = useCallback((para: number, h: number) => {
    if (h <= 0 || !lineH) return;
    heights.lines.set(para, Math.max(1, Math.round((h - (ruler.one - lineH)) / lineH)));
    batch.current.delete(para);
    if (!batch.current.size) setMeasured((n) => n + 1);
  }, [key, ruler.one]);

  // ---- Following the narrator.
  const quietUntil = useRef(0);
  const resume = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stopResume = () => { if (resume.current) { clearTimeout(resume.current); resume.current = null; } };
  useEffect(() => stopResume, []);

  const spotNow = useCallback((): Spot | null => {
    const now = placeNow();
    if (!now) return null;
    const has = lines(now.para);
    return { para: now.para, line: has ? lineOfWord(now.word, now.words, has) : 0 };
  }, [placeNow, lines]);

  const goTo = useCallback((to: Spot, here: Spot) => {
    if (compareSpots(here, to) === 0) return;
    if (calm) { setAt(to); return; }
    setAt(here);
    setTurn({ from: here, to, on: compareSpots(to, here) > 0 });
  }, [calm]);

  const track = useCallback(() => {
    const s = state.current;
    if (!measurable || !s.follow || s.turn || s.goal || Date.now() < quietUntil.current) return;
    const spot = spotNow();
    if (!s.at) {
      setGoal(spot ? { para: spot.para, line: 0 } : { para: Math.max(0, Math.min(N - 1, fallback())), line: 0 });
      return;
    }
    if (!spot) return;
    const next = followSpot(s.at, spot, size, lines, N);
    if (next.kind === 'turn') goTo(next.to, s.at);
    else if (next.kind === 'jump') setGoal(next.to);
  }, [measurable, spotNow, fallback, size, lines, N, goTo]);

  useEffect(() => {
    track();
    if (!playing) return;
    const id = setInterval(track, FOLLOW_TICK_MS);
    return () => clearInterval(id);
  }, [track, playing, stillAt, current, follow, turn, goal, at, heights.lines.size]);

  // A goal is gone to once its pages are known.
  useEffect(() => {
    if (!goal || turn || !measurable || !forward(goal, size, lines, N)) return;
    setGoal(null);
    if (at) goTo(goal, at); else setAt(goal);
  });

  // ---- Turning by hand.
  const canBack = !!at && compareSpots(at, { para: 0, line: 0 }) > 0;
  const end = at && measurable ? forward(at, size, lines, N) : undefined;
  const canOn = !!end && end.para < N;
  const flick = useCallback((on: boolean) => {
    const s = state.current;
    const here = s.turn?.to ?? s.at; // a page still turning is as good as turned
    if (!here || s.stage !== 'open') return;
    const to = on ? forward(here, size, lines, N) : backward(here, size, lines);
    if (!to || to.para >= N || compareSpots(to, here) === 0) return;
    setGoal(null);
    goTo(to, here);
    // Back on the narrator's own pages, the book goes on by itself.
    const spot = spotNow();
    const after = forward(to, size, lines, N);
    const home = !spot || (compareSpots(spot, to) >= 0 && !!after && compareSpots(spot, after) < 0);
    stopResume();
    setFollow(home);
    if (!home) resume.current = setTimeout(() => setFollow(true), resumeMs);
  }, [size, lines, N, goTo, spotNow, resumeMs]);
  const back = useCallback(() => { stopResume(); setFollow(true); }, []);

  const flickRef = useRef(flick); flickRef.current = flick;
  // With the controls hidden, a tap beside the text brings them back too.
  const reveal = useRef<(() => void) | undefined>(undefined); reveal.current = chromeHidden ? onReveal : undefined;
  const pan = useRef(PanResponder.create({
    onStartShouldSetPanResponder: () => !!reveal.current,
    onMoveShouldSetPanResponderCapture: (_e, g) => Math.abs(g.dx) > 14 && Math.abs(g.dx) > Math.abs(g.dy) * 1.6,
    onPanResponderTerminationRequest: () => false,
    onPanResponderRelease: (_e, g) => {
      if (Math.abs(g.dx) > 28 && Math.abs(g.dx) > Math.abs(g.dy)) flickRef.current(g.dx < 0);
      else if (Math.hypot(g.dx, g.dy) < 10) reveal.current?.();
    },
  })).current;
  const lastWheel = useRef(0);
  const web: any = Platform.OS !== 'web' ? null : {
    // One turn for one push of the wheel or trackpad, whose events trail on for a while.
    onWheel: (e: any) => {
      const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      const fresh = Date.now() - lastWheel.current > 180;
      lastWheel.current = Date.now();
      if (fresh && Math.abs(d) > 3) flickRef.current(d > 0);
    },
  };

  const press = useCallback((para: number) => {
    if (chromeHidden && onReveal) { onReveal(); return; } // the tap that brings the controls back must not seek
    stopResume();
    setFollow(true);
    quietUntil.current = Date.now() + 1200; // until the player has got there, it still tells the old place
    onParagraph(para);
  }, [chromeHidden, onReveal, onParagraph]);

  // ---- Movement.
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!turn) return;
    v.setValue(turn.on ? 0 : 1);
    const run = Animated.timing(v, { toValue: turn.on ? 1 : 0, duration: TURN_MS, easing: Easing.inOut(Easing.cubic), useNativeDriver: true });
    run.start(({ finished }) => { if (finished) { setAt(turn.to); setTurn(null); } });
    return () => run.stop();
  }, [turn]);

  const opened = useRef(new Animated.Value(0)).current;
  const ready = !!at;
  useEffect(() => {
    if (!ready || stage !== 'closed') return;
    if (calm) { setStage('open'); return; }
    const id = setTimeout(() => setStage('opening'), dressed ? CLOSED_MS : COVER_WAIT_MS);
    return () => clearTimeout(id);
  }, [ready, stage, calm, dressed]);
  useEffect(() => {
    if (stage !== 'opening') return;
    const run = Animated.timing(opened, { toValue: 1, duration: OPEN_MS, easing: Easing.inOut(Easing.cubic), useNativeDriver: true });
    run.start(({ finished }) => { if (finished) setStage('open'); });
    return () => run.stop();
  }, [stage]);

  // The book grows into the room the controls leave, and back. The view itself jumps up by `lift` then, so the
  // book starts from where it was.
  const size1 = useRef(new Animated.Value(scale)).current;
  const top = useRef(new Animated.Value(0)).current;
  const lastScale = useRef(0);
  useEffect(() => {
    if (!H || !box.h) return;
    const was = lastScale.current;
    lastScale.current = scale;
    if (was === scale) return; // the room changed after the size did: the book may still be on its way
    if (!was || calm || Math.abs(was - scale) < 0.01) { size1.setValue(scale); top.setValue(0); return; }
    top.setValue(scale > was ? lift : -lift);
    const ease = { duration: 280, easing: Easing.out(Easing.cubic), useNativeDriver: true };
    Animated.parallel([Animated.timing(size1, { toValue: scale, ...ease }), Animated.timing(top, { toValue: 0, ...ease })]).start();
  }, [scale, H, box.h, calm, lift]);

  // ---- Drawing.
  const page = (from: Spot | undefined | null, side: 'left' | 'right') => {
    const pieces = from && paragraphs && measurable ? pagePieces(from, perPage, lines, N) : [];
    return (
      <Paper side={side} w={pageW} h={paperH}>
        {pieces.length ? (
          <Printed pieces={pieces} paragraphs={paragraphs!} current={current} lineH={lineH} onPress={press} onWho={onWho}
            head={title} foot={`${Math.floor((pieces[0].para / N) * 100)}%`} />
        ) : null}
      </Paper>
    );
  };
  const second = (from: Spot | null | undefined) => (from ? forward(from, perPage, lines, N) : undefined);
  const leftOf = (s: Spot | null) => (spread ? page(s, 'left') : null);
  const rightOf = (s: Spot | null) => page(spread ? second(s) : s, 'right');

  const opening = stage === 'opening';
  const closed = stage === 'closed';
  // A page turned back is the same turn run backwards.
  const early = turn ? (turn.on ? turn.from : turn.to) : null;
  const late = turn ? (turn.on ? turn.to : turn.from) : null;
  const t = opening ? opened : v;
  const moving = opening || !!turn;
  const x0 = spread ? pageW : 0;

  const leaf = (front: boolean, child: React.ReactNode) => (
    <Animated.View key={front ? 'front' : 'back'} pointerEvents="none" renderToHardwareTextureAndroid accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{
      position: 'absolute', top: 0, left: x0 - pageW, width: pageW * 2, height: paperH, alignItems: front ? 'flex-end' : 'flex-start',
      // Each half of the turn has its own side of the leaf; the other is out of sight.
      opacity: t.interpolate(front ? { inputRange: [0, 0.5, 0.501, 1], outputRange: [1, 1, 0, 0] }
        : spread ? { inputRange: [0, 0.499, 0.5, 1], outputRange: [0, 0, 1, 1] } : { inputRange: [0, 0.499, 0.5, 0.65, 0.95, 1], outputRange: [0, 0, 1, 1, 0, 0] }),
      transform: [{ perspective: 2200 }, { rotateY: t.interpolate(front ? { inputRange: [0, 0.5, 1], outputRange: ['0deg', '-90deg', '-90deg'] } : { inputRange: [0, 0.5, 1], outputRange: ['90deg', '90deg', '0deg'] }) }],
    }}>
      <View>
        {child}
        <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: '#000', opacity: t.interpolate({ inputRange: [0, 0.5, 1], outputRange: [0, front ? 0.32 : 0.4, 0] }) }]} />
      </View>
    </Animated.View>
  );
  /** The shadow the leaf throws on the page under it. */
  const shade = (right: boolean) => (moving ? (
    <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: '#000', opacity: t.interpolate(right ? { inputRange: [0, 0.6, 1], outputRange: [0.35, 0.1, 0] } : { inputRange: [0, 0.5, 1], outputRange: [0, 0.05, 0.35] }) }]} />
  ) : null);

  const underLeft = opening ? null : turn ? leftOf(early) : leftOf(at);
  const underRight = turn ? rightOf(late) : rightOf(at);
  const bookW = pageW * sides;
  // Closed, a book of two pages stands with its cover in the middle.
  const slide = spread ? opened.interpolate({ inputRange: [0, 1], outputRange: [-pageW / 2, 0] }) : 0;
  const grow = opened.interpolate({ inputRange: [0, 1], outputRange: [0.86, 1] });
  const edges = (side: 'left' | 'right') => [2, 1].map((i) => (
    <View key={side + i} style={{ position: 'absolute', top: i, bottom: -i, width: pageW, [side]: -i * 2, backgroundColor: C.surface, borderWidth: 1, borderColor: C.line, borderRadius: R.sm }} />
  ));

  const covered = !calm && stage !== 'open';
  return (
    <View style={{ flex: 1 }} onLayout={(e) => { const { width: w, height: h } = e.nativeEvent.layout; setBox((b) => (b.w === w && b.h === h ? b : { w, h })); }}
      onTouchStart={onQuietTouch} {...pan.panHandlers} {...web}>
      {/* Laid out but never seen: the ruler that says how high a line is, and the paragraphs still to be counted. */}
      <View pointerEvents="none" aria-hidden accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ position: 'absolute', left: 0, top: 0, width: 0, height: 0, overflow: 'hidden', opacity: 0 }}>
        <View style={{ position: 'absolute', width: Math.max(60, textW) }}>
          <Text style={LINE} onLayout={(e) => { const h = e.nativeEvent.layout.height; if (h > 0) setRuler((r) => (r.one === h ? r : { ...r, one: h })); }}>x</Text>
          <Text style={LINE} onLayout={(e) => { const h = e.nativeEvent.layout.height; if (h > 0) setRuler((r) => (r.many === h ? r : { ...r, many: h })); }}>{Array(RULER_LINES).fill('x').join('\n')}</Text>
          {paragraphs ? wanted.map((p) => (
            <Text key={`${key}|${p}`} style={LINE} onLayout={(e) => onMeasured(p, e.nativeEvent.layout.height)}>{INDENT}<Text>{paragraphs[p]}</Text></Text>
          )) : null}
        </View>
      </View>

      {H > 0 && pageW > 0 ? (
        <Animated.View style={{ position: 'absolute', top: 0, left: 0, right: 0, height: H, alignItems: 'center', transform: [{ translateY: top }, { translateY: Animated.multiply(Animated.subtract(size1, 1), H / 2) }, { scale: size1 }] }}>
          <Animated.View style={{ width: bookW, height: paperH, transform: covered ? [{ translateX: slide }, { scale: grow }] : [] }}>
            {covered && spread ? null : edges('left').slice(0, spread ? 2 : 0)}
            {edges('right')}
            {closed ? null : (
              <>
                {underLeft ? <View style={{ position: 'absolute', left: 0, top: 0 }}>{underLeft}{shade(false)}</View> : null}
                <View style={{ position: 'absolute', left: x0, top: 0 }}>{underRight}{shade(true)}</View>
              </>
            )}
            {moving ? leaf(false, spread ? leftOf(opening ? at : late) : <Paper side="left" w={pageW} h={paperH} />) : null}
            {turn && !opening ? leaf(true, rightOf(early)) : null}
            {covered ? leaf(true, <Board cover={cover} w={pageW} h={paperH} onShown={onDressed} />) : null}
          </Animated.View>
        </Animated.View>
      ) : null}

      <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 28, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 18 }}>
        {!ready ? (
          <>
            <ActivityIndicator size="small" color={C.accent} />
            <Text style={T.small}>{loading}</Text>
          </>
        ) : (
          <>
            <PageButton label="Previous page" icon="chevron-back" off={!canBack} onPress={() => flick(false)} />
            {follow ? <View style={{ width: 128 }} /> : (
              <Tap onPress={back} hitSlop={8} accessibilityLabel="Back to current" style={{ width: 128, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, height: 28, borderRadius: R.pill, backgroundColor: C.elevated, borderWidth: 1, borderColor: C.accent }}>
                <Ionicons name="locate" size={13} color={C.accent} />
                <Text numberOfLines={1} style={{ color: C.accent, fontSize: 12, fontWeight: '700' }}>Back to current</Text>
              </Tap>
            )}
            <PageButton label="Next page" icon="chevron-forward" off={!canOn} onPress={() => flick(true)} />
          </>
        )}
      </View>
    </View>
  );
});

function PageButton({ label, icon, off, onPress }: { label: string; icon: 'chevron-back' | 'chevron-forward'; off: boolean; onPress: () => void }) {
  return (
    <Tap accessibilityLabel={label} disabled={off} onPress={onPress} hitSlop={{ top: 8, bottom: 8, left: 14, right: 14 }} style={{ width: 44, height: 28, borderRadius: R.pill, alignItems: 'center', justifyContent: 'center' }}>
      <Ionicons name={icon} size={isTV ? 20 : 17} color={C.sub} />
    </Tap>
  );
}

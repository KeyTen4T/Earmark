// The read-along's Book style: the text on the pages of a book, which turn with the narrator. With Read the book
// opens from its cover. ReadalongView loads the text and knows the place; this only draws it.
//
// Every line is equally high and paragraphs are indented rather than spaced, so a page is a number of lines
// (src/readalong/pages.ts). A paragraph's own number of lines comes from laying it out once, unseen, at the page's
// width; only the paragraphs around the open pages are. A page then shows each paragraph through a window
// that is just as high as the lines it takes from it.
//
// The open book always has two pages. With room both are seen; on a phone (`folded`) one is, and the book glides across from
// the left page to the right one, then back along with the leaf as that turns: read one side, read the other, turn over.
//
// The turning leaf bends like paper: on an Android phone in PageCurl (native, and it follows the finger there), in a
// browser in PageBend. With Read, the whole book is seen first: its cover swings open, some leaves follow it, and then
// the reader is brought close to the page being read out. Those leaves are stiff: a view twice as wide as a page with
// the page in one half, so that the hinge is its centre, which is what Android turns a view about.

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Animated, Easing, PanResponder, Platform, StyleSheet, Text, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { C, R, SERIF, T, accentOnWash, accentWash, isDarkTheme, paletteFor, readalongDim, textWash } from '../theme';
import { isTV } from '../layout';
import { backward, compareSpots, followSpot, forward, lineOfWord, openAt, pagePieces, pressReach, sideOf, toMeasure, type Piece, type Place, type Spot } from '../readalong/pages';
import { readText } from '../read-style';
import { CoverBackdrop } from './CoverBackdrop';
import { Cover, Tap } from './ui';
import { useCalm } from './motion';
import { PageBend } from './PageBend';
import { PageCurl } from './PageCurl';

const TURN_MS = 800;
/** From the left page to the right one. */
const GLIDE_MS = 640;
/** The opening: the closed book is seen, its cover swings over, the leaves follow, and the page comes near. */
const CLOSED_MS = 300;
const SWING_MS = 680;
const LEAF_MS = 340;
const LEAF_GAP_MS = 64;
const LEAVES = 5;
const LEAVES_AT = 264;
const NEAR_AT = 744;
const NEAR_MS = 512;
/** How long the closed book waits at most for the picture on its cover. */
const COVER_WAIT_MS = 1000;
const FOLLOW_TICK_MS = 250;
/** Two pages side by side from this width on. */
const SPREAD_WIDTH = 600;
const PAD_X = 20;
const PAD_TOP = 34; // holds the running title
const PAD_BOTTOM = 32; // holds the place in the book
const FOOTER = 36;
const INDENT = '\u2003';
/** How far beside the page in sight the other one shows, where the player leaves room. */
const BESIDE = 24;
const EDGE = 5; // the page edges that show beside and under the open pages
/** With the player's controls hidden, how far up the buttons stand: in the bottom margin of the page. */
export const FULL_ROW = EDGE + 2;

/** `held`: a pointer still has the leaf. `back`: it lets it fall back. `start`: how far over the leaf is already. */
type Turn = { from: Spot; to: Spot; on: boolean; held?: boolean; back?: boolean; start?: number };
const idOf = (s: Spot) => `page-${s.para}-${s.line}`;
const BLANK = 'page-blank';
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
function Paper({ side, w, h, away = false, children }: { side: 'left' | 'right'; w: number; h: number; /** Out of sight: not for a screen reader either. */ away?: boolean; children?: React.ReactNode }) {
  const right = side === 'right';
  const round = right ? { borderTopRightRadius: R.sm, borderBottomRightRadius: R.sm } : { borderTopLeftRadius: R.sm, borderBottomLeftRadius: R.sm };
  const dark = isDarkTheme() ? 0.34 : 0.14;
  return (
    <View aria-hidden={away || undefined} accessibilityElementsHidden={away} importantForAccessibility={away ? 'no-hide-descendants' : 'auto'} style={[{ width: w, height: h, backgroundColor: C.elevated, overflow: 'hidden', borderWidth: 1, borderColor: C.line }, round]}>
      <LinearGradient pointerEvents="none" colors={[`rgba(0,0,0,${dark})`, 'rgba(0,0,0,0)']} start={{ x: right ? 0 : 1, y: 0 }} end={{ x: right ? 1 : 0, y: 0 }}
        style={{ position: 'absolute', top: 0, bottom: 0, width: 30, ...(right ? { left: 0 } : { right: 0 }) }} />
      {children}
    </View>
  );
}

/** The inside of the front cover. */
function Inside({ w, h }: { w: number; h: number }) {
  return (
    <View style={{ width: w, height: h, padding: 9, backgroundColor: C.surface, borderWidth: 1, borderColor: C.line, borderTopLeftRadius: R.md, borderBottomLeftRadius: R.md, borderTopRightRadius: 4, borderBottomRightRadius: 4 }}>
      <View style={{ flex: 1, borderRadius: 3, overflow: 'hidden', backgroundColor: C.elevated }}>
        <View style={[StyleSheet.absoluteFill, { backgroundColor: accentWash(0.28) }]} />
      </View>
    </View>
  );
}

/** A page going by too fast to be read. */
function Passing({ side, w, h }: { side: 'left' | 'right'; w: number; h: number }) {
  return (
    <Paper side={side} w={w} h={h}>
      <View style={{ paddingTop: PAD_TOP + 10, paddingHorizontal: PAD_X, gap: 23 }}>
        {Array.from({ length: Math.max(0, Math.floor((h - PAD_TOP - PAD_BOTTOM - 20) / 30)) }, (_, i) => (
          <View key={i} style={{ height: 7, borderRadius: 3, width: i % 6 === 5 ? '55%' : '100%', backgroundColor: textWash(0.16) }} />
        ))}
      </View>
    </Paper>
  );
}

const Printed = React.memo(function Printed({ line, pieces, paragraphs, current, lineH, head, foot, footAt, reach, onPress, onWho }: {
  line: ReturnType<typeof lineStyle>; pieces: Piece[]; paragraphs: string[]; current: number; lineH: number; head: string; foot: string; footAt: number; reach?: ReturnType<typeof pressReach>;
  onPress: (para: number) => void; onWho: (para: number) => void;
}) {
  const small = { position: 'absolute' as const, left: PAD_X, right: PAD_X, textAlign: 'center' as const, color: C.faint, fontSize: 11, fontFamily: SERIF };
  return (
    <View style={{ flex: 1, paddingTop: PAD_TOP, paddingHorizontal: PAD_X }}>
      <Text numberOfLines={1} maxFontSizeMultiplier={1} style={[small, { top: 9 }]}>{head}</Text>
      {pieces.map((p) => {
        const read = p.para === current;
        return (
          <Tap key={p.para} onPress={() => onPress(p.para)} onMenu={() => onWho(p.para)} pressRetentionOffset={reach} scaleTo={1} style={{ height: p.count * lineH, overflow: 'hidden' }}>
            <View style={{ marginTop: -p.from * lineH }}>
              <Text style={[line, { color: read ? accentOnWash() : textWash(Math.max(0.82, readalongDim())) }]}>
                {INDENT}<Text style={read ? { backgroundColor: accentWash(0.1) } : null}>{paragraphs[p.para]}</Text>
              </Text>
            </View>
          </Tap>
        );
      })}
      <Text maxFontSizeMultiplier={1} style={[small, { bottom: footAt }]}>{foot}</Text>
    </View>
  );
}, (a, b) => a.line === b.line && a.paragraphs === b.paragraphs && a.current === b.current && a.lineH === b.lineH && a.head === b.head && a.foot === b.foot && a.footAt === b.footAt && a.reach === b.reach
  && a.onPress === b.onPress && a.onWho === b.onWho && JSON.stringify(a.pieces) === JSON.stringify(b.pieces));
const lineStyle = (size: number) => ({ fontFamily: SERIF, ...readText(size) });
const RULER_LINES = 11;

export const BookPages = React.memo(function BookPages({ textSize, paragraphs, textKey, cover, title, loading, current, stillAt, placeNow, fallback, playing, onParagraph, onWho, resumeMs, full }: {
  /** How large the text is, 1 being normal. */
  textSize: number;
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
  /** After this long on other pages, the book goes back to the narrator. */
  resumeMs: number;
  /** The page goes on to the bottom of the screen, whose last `full` points the system draws over; the buttons lie on it. */
  full?: number;
}) {
  const calm = useCalm();
  const line = useMemo(() => lineStyle(textSize), [textSize]);
  const [box, setBox] = useState({ w: 0, h: 0 });
  const [ruler, setRuler] = useState({ size: 0, one: 0, many: 0 });
  const [at, setAt] = useState<Spot | null>(null);
  const [goal, setGoal] = useState<Spot | null>(null);
  const [turn, setTurn] = useState<Turn | null>(null);
  const [side, setSide] = useState<0 | 1>(0); // the page in sight, where only one is
  const [follow, setFollow] = useState(true);
  const [, setMeasured] = useState(0);
  const [stage, setStage] = useState<'closed' | 'opening' | 'open'>(calm ? 'open' : 'closed');
  const [dressed, setDressed] = useState(false);
  const onDressed = useCallback(() => setDressed(true), []);

  // ---- The size of things.
  const folded = box.w < SPREAD_WIDTH;
  const sides = folded ? 1 : 2;
  const H = Math.max(0, box.h - (full == null ? FOOTER : 0));
  const padBottom = PAD_BOTTOM + (full ?? 0);
  const paperH = Math.max(0, H - EDGE);
  const pageW = Math.floor((Math.min(box.w, 860) - EDGE * 2) / sides);
  const textW = pageW - PAD_X * 2 - 2; // the paper's own border
  const lineH = ruler.size === textSize && ruler.one && ruler.many ? (ruler.many - ruler.one) / (RULER_LINES - 1) : 0;
  const perPage = lineH > 0 ? Math.max(1, Math.floor((paperH - PAD_TOP - padBottom) / lineH)) : 0;
  const size = perPage * 2;
  const N = paragraphs?.length ?? 0;

  const state = useRef({ at, goal, turn, side, follow, stage }); state.current = { at, goal, turn, side, follow, stage };
  const placing = useRef(false);
  const spotNowRef = useRef<() => Spot | null>(() => null);

  // ---- How many lines each paragraph takes, for this text at this width and text size.
  const heights = useRef({ key: '', lines: new Map<number, number>(), before: new Map<number, number>() }).current;
  const key = `${textKey}|${textW}|${textSize}|${lineH.toFixed(3)}`;
  if (heights.key !== key) { heights.key = key; if (heights.lines.size) heights.before = heights.lines; heights.lines = new Map(); }
  const lines = useCallback((para: number) => heights.lines.get(para), [key]);

  // Another width or text size breaks the lines elsewhere. The book stays open where it was: at the narrator's line,
  // or while browsing at the one at the top of the page.
  const [place, setPlace] = useState<Place | null>(null);
  const lastPer = useRef(perPage); // lines to a page before the change
  const lastKey = useRef(key);
  useEffect(() => {
    if (lastKey.current === key) return;
    lastKey.current = key;
    const s = state.current;
    const left = s.turn?.to ?? s.at;
    setTurn(null);
    if (!left) return; // still on its way there, or the first pages are
    const old = (para: number) => heights.before.get(para);
    const a = (folded && s.side ? forward(left, lastPer.current, old, N) : undefined) ?? left;
    setSide(0);
    const now = s.follow ? placeNow() : null;
    const had = heights.before.get(a.para);
    setGoal(null);
    setPlace(now ? { para: now.para, share: now.words > 0 ? now.word / now.words : 0, above: 1 / 3 } : { para: a.para, share: had ? a.line / had : 0, above: 0 });
    setAt(null);
  }, [key]);
  const lastText = useRef(textKey);
  useEffect(() => {
    if (lastText.current === textKey) return;
    lastText.current = textKey;
    setAt(null); setGoal(null); setTurn(null); setPlace(null);
  }, [textKey]);

  const measurable = N > 0 && size > 0 && textW > 60;
  const wanted = useMemo(() => {
    if (!measurable) return [];
    const all = new Set<number>();
    for (const s of [goal, at, place ? { para: place.para, line: 0 } : null]) if (s) for (const p of toMeasure(s, size, size * 3, lines, N)) all.add(p);
    return [...all].sort((a, b) => a - b);
  }, [measurable, goal, at, place, size, lines, N, heights.lines.size]);
  const batch = useRef(new Set<number>());
  batch.current = new Set(wanted);
  const onMeasured = useCallback((para: number, h: number) => {
    if (h <= 0 || !lineH) return;
    heights.lines.set(para, Math.max(1, Math.round((h - (ruler.one - lineH)) / lineH)));
    batch.current.delete(para);
    if (!batch.current.size) setMeasured((n) => n + 1);
  }, [key, ruler.one]);

  // More or less room, as the player's controls go and come: the lines stay where they are, but the one being read
  // may no longer be on the page.
  const lastSize = useRef(size);
  useEffect(() => {
    const was = lastSize.current;
    lastSize.current = size;
    const per = lastPer.current;
    if (perPage) lastPer.current = perPage;
    const s = state.current;
    const left = s.turn?.to ?? s.at;
    if (was === size || !size || !was || !left || place) return;
    // The page in sight keeps its first line, now as a left-hand one.
    const here = (folded && s.side ? forward(left, per, lines, N) : undefined) ?? left;
    const spot = s.follow ? spotNowRef.current() : null;
    const end = forward(here, perPage, lines, N);
    setTurn(null);
    setGoal(null);
    setSide(0);
    if (spot && (!end || compareSpots(spot, here) < 0 || compareSpots(spot, end) >= 0)) {
      const now = placeNow()!;
      setAt(null);
      setPlace({ para: now.para, share: now.words > 0 ? now.word / now.words : 0, above: 1 / 3 });
    } else setAt(here);
  }, [size]);
  placing.current = !!place;
  useEffect(() => {
    if (!place || !measurable) return;
    const spot = openAt({ ...place, above: Math.floor(place.above * perPage) }, perPage, lines);
    if (!spot || !forward(spot, size, lines, N)) return;
    setAt(spot);
    setPlace(null);
  });

  // ---- Following the narrator.
  const held = useRef(false); // a finger has a leaf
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

  spotNowRef.current = spotNow;

  const goTo = useCallback((to: Spot, here: Spot) => {
    if (compareSpots(here, to) === 0) return;
    if (calm) { setAt(to); return; }
    setAt(here);
    setTurn({ from: here, to, on: compareSpots(to, here) > 0 });
  }, [calm]);
  /** Brings the page of an opening that `spot` is on in sight. */
  const face = useCallback((opening: Spot, spot: Spot) => { if (folded) setSide(sideOf(opening, spot, perPage, lines, N)); }, [folded, perPage, lines, N]);

  const track = useCallback(() => {
    const s = state.current;
    if (!measurable || !s.follow || s.turn || s.goal || held.current || placing.current || Date.now() < quietUntil.current) return;
    const spot = spotNow();
    if (!s.at) {
      setGoal(spot ? { para: spot.para, line: 0 } : { para: Math.max(0, Math.min(N - 1, fallback())), line: 0 });
      return;
    }
    if (!spot) return;
    const next = followSpot(s.at, spot, size, lines, N);
    if (next.kind === 'stay') face(s.at, spot);
    else if (next.kind === 'turn') { goTo(next.to, s.at); face(next.to, spot); }
    else if (next.kind === 'jump') setGoal(next.to);
  }, [measurable, spotNow, fallback, size, lines, N, goTo, face]);

  useEffect(() => {
    track();
    if (!playing) return;
    const id = setInterval(track, FOLLOW_TICK_MS);
    return () => clearInterval(id);
  }, [track, playing, stillAt, current, follow, turn, goal, at, place, heights.lines.size]);

  // A goal is gone to once its pages are known.
  useEffect(() => {
    if (!goal || turn || !measurable || !forward(goal, size, lines, N)) return;
    setGoal(null);
    // The first pages open so that the line being read is on the left one, however long its paragraph.
    const spot = spotNow();
    const to = !at && spot && spot.para === goal.para ? { para: goal.para, line: Math.floor(spot.line / perPage) * perPage } : goal;
    if (at) goTo(to, at); else setAt(to);
    if (spot) face(to, spot); else setSide(0);
  });

  // ---- Turning by hand.
  const middle = at && measurable ? forward(at, perPage, lines, N) : undefined;
  const hasRight = !!middle && middle.para < N;
  const canBack = !!at && ((folded && side === 1) || compareSpots(at, { para: 0, line: 0 }) > 0);
  const end = at && measurable ? forward(at, size, lines, N) : undefined;
  const canOn = (folded && side === 0 && hasRight) || (!!end && end.para < N);
  /** Where the book goes from here. `landed`: Android has turned the leaf already. */
  const neighbour = useCallback((on: boolean): { here: Spot; to: Spot } | null => {
    const s = state.current;
    const here = (s.turn?.back ? s.turn.from : s.turn?.to) ?? s.at; // a page still turning is as good as turned
    if (!here || s.stage !== 'open') return null;
    const to = on ? forward(here, size, lines, N) : backward(here, size, lines);
    return !to || to.para >= N || compareSpots(to, here) === 0 ? null : { here, to };
  }, [size, lines, N]);
  /** Gone to by hand: `to` is the opening, `page` which of its pages is in sight. */
  const turnedTo = useCallback((to: Spot, page: 0 | 1 = 0) => {
    setGoal(null);
    // Back on the narrator's own page, the book goes on by itself.
    const spot = spotNow();
    const from = folded && page ? forward(to, perPage, lines, N) ?? to : to;
    const after = forward(from, folded ? perPage : size, lines, N);
    const home = !spot || (compareSpots(spot, from) >= 0 && !!after && compareSpots(spot, after) < 0);
    stopResume();
    setFollow(home);
    if (!home) resume.current = setTimeout(() => setFollow(true), resumeMs);
  }, [size, folded, perPage, lines, N, spotNow, resumeMs]);
  const flick = useCallback((on: boolean, landed = false) => {
    const s = state.current;
    if (folded && s.stage === 'open' && s.side === (on ? 0 : 1)) { // to the other page of this opening
      const here = s.turn?.to ?? s.at;
      const right = here && forward(here, perPage, lines, N);
      if (!here || !right || (on && right.para >= N)) return;
      setSide(on ? 1 : 0);
      turnedTo(here, on ? 1 : 0);
      return;
    }
    const way = neighbour(on);
    if (!way) return;
    if (landed) { setTurn(null); setAt(way.to); } else goTo(way.to, way.here);
    const page = folded && !on ? 1 : 0;
    setSide(page);
    turnedTo(way.to, page);
  }, [neighbour, goTo, turnedTo, folded, perPage, lines, N]);
  const back = useCallback(() => { stopResume(); setFollow(true); }, []);

  const curls = !!PageCurl && !calm; // Android turns the leaves itself
  const bends = Platform.OS === 'web' && !calm;
  const v = useRef(new Animated.Value(0)).current; // how far over a leaf is in a browser
  const hand = useRef({ neighbour, turnedTo, curls, bends, pageW, folded, u: 0 }); Object.assign(hand.current, { neighbour, turnedTo, curls, bends, pageW, folded });
  const flickRef = useRef(flick); flickRef.current = flick;
  // A tap while the book opens has it open at once.
  const skip = useRef<(() => void) | undefined>(undefined);
  skip.current = stage !== 'open' && at ? () => setStage('open') : undefined;
  const far = (dx: number, on: boolean) => Math.max(0, Math.min(1, (on ? 0 : 1) - dx / hand.current.pageW / 2));
  const letGo = (g: { dx: number; vx: number } | null) => {
    const t = state.current.turn;
    held.current = false;
    if (!t?.held) return;
    const { u } = hand.current;
    const way = g ? (t.on ? -g.vx : g.vx) : 0;
    const over = !!g && (way > 0.35 || ((t.on ? u : 1 - u) > 0.2 && way > -0.25));
    setTurn({ ...t, held: false, back: !over, start: u });
    if (over) hand.current.turnedTo(t.to);
  };
  const pan = useRef(PanResponder.create({
    onStartShouldSetPanResponder: () => !!skip.current,
    onMoveShouldSetPanResponderCapture: (_e, g) => !hand.current.curls && state.current.stage === 'open' && Math.abs(g.dx) > 14 && Math.abs(g.dx) > Math.abs(g.dy) * 1.6,
    onPanResponderTerminationRequest: () => false,
    onPanResponderMove: (_e, g) => {
      if (!hand.current.bends || hand.current.folded || state.current.stage !== 'open') return;
      const t = state.current.turn;
      if (t?.held) { hand.current.u = far(g.dx, t.on); v.setValue(hand.current.u); return; }
      if (held.current || Math.abs(g.dx) < 14) return;
      const on = g.dx < 0;
      const way = hand.current.neighbour(on);
      if (!way) return;
      held.current = true;
      hand.current.u = far(g.dx, on);
      v.setValue(hand.current.u);
      setGoal(null);
      setAt(way.here);
      setTurn({ from: way.here, to: way.to, on, held: true, start: hand.current.u });
    },
    onPanResponderRelease: (_e, g) => {
      if (state.current.turn?.held) letGo(g);
      else if (!hand.current.curls && Math.abs(g.dx) > 28 && Math.abs(g.dx) > Math.abs(g.dy)) { if (!held.current) flickRef.current(g.dx < 0); }
      else if (Math.hypot(g.dx, g.dy) < 10) skip.current?.();
      held.current = false;
    },
    onPanResponderTerminate: () => letGo(null),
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
    stopResume();
    setFollow(true);
    quietUntil.current = Date.now() + 1200; // until the player has got there, it still tells the old place
    onParagraph(para);
  }, [onParagraph]);

  // ---- Movement.
  const landed = useCallback((t: Turn) => { setAt(t.back ? t.from : t.to); setTurn((now) => (now === t ? null : now)); }, []);
  useEffect(() => {
    if (!turn || turn.held) return;
    if (curls) { // Android says when it is done; the timer is for when it can't
      const id = setTimeout(() => landed(turn), TURN_MS + 900);
      return () => clearTimeout(id);
    }
    const start = turn.start ?? (turn.on ? 0 : 1);
    const goalU = turn.on === !turn.back ? 1 : 0;
    v.setValue(start);
    const caught = turn.start != null; // let go of half way: it goes on from there
    const run = Animated.timing(v, { toValue: goalU, duration: caught ? 180 + 300 * Math.abs(goalU - start) : TURN_MS, easing: caught ? Easing.out(Easing.quad) : Easing.inOut(Easing.quad), useNativeDriver: false });
    run.start(({ finished }) => { if (finished) landed(turn); });
    return () => run.stop();
  }, [turn]);
  const onTurned = useCallback((e: { nativeEvent: { page: string } }) => {
    const t = state.current.turn;
    if (t && idOf(t.to) === e.nativeEvent.page) landed(t);
  }, []);
  const onGrab = useCallback(() => { held.current = true; }, []);
  const onDrop = useCallback(() => { held.current = false; }, []);
  const onFlip = useCallback((e: { nativeEvent: { on: boolean } }) => { held.current = false; flickRef.current(e.nativeEvent.on, true); }, []);

  // The book gliding from page to page, where Android doesn't do it.
  const glide = useRef(new Animated.Value(0)).current;
  const lastAt = useRef<Spot | null>(null);
  useEffect(() => {
    // Opened somewhere else without a turn, there is nothing to glide over.
    const snap = calm || stage !== 'open' || (!turn && (!at || !lastAt.current || compareSpots(at, lastAt.current) !== 0));
    if (curls) return;
    if (snap) { glide.setValue(side); return; }
    const run = Animated.timing(glide, { toValue: side, duration: turn ? TURN_MS : GLIDE_MS, easing: Easing.inOut(Easing.quad), useNativeDriver: false });
    run.start();
    return () => run.stop();
  }, [side]);

  useEffect(() => { lastAt.current = at; }, [at]);

  // The opening.
  const enter = useRef(new Animated.Value(0)).current;
  const swing = useRef(new Animated.Value(0)).current;
  const passing = useRef(Array.from({ length: LEAVES }, () => new Animated.Value(0))).current;
  const near = useRef(new Animated.Value(0)).current;
  const ready = !!at;
  useEffect(() => {
    if (calm) return;
    const show = () => Animated.timing(enter, { toValue: 1, duration: 180, easing: Easing.out(Easing.quad), useNativeDriver: true }).start();
    if (dressed) { show(); return; }
    const id = setTimeout(show, COVER_WAIT_MS);
    return () => clearTimeout(id);
  }, [dressed, calm]);
  useEffect(() => {
    if (!ready || stage !== 'closed') return;
    if (calm) { setStage('open'); return; }
    const id = setTimeout(() => setStage('opening'), dressed ? CLOSED_MS : COVER_WAIT_MS + CLOSED_MS);
    return () => clearTimeout(id);
  }, [ready, stage, calm, dressed]);
  useEffect(() => {
    if (stage !== 'opening') return;
    const go = (value: Animated.Value, duration: number, delay: number, easing = Easing.inOut(Easing.quad)) => Animated.timing(value, { toValue: 1, duration, delay, easing, useNativeDriver: true });
    const run = Animated.parallel([
      go(swing, SWING_MS, 0, Easing.inOut(Easing.cubic)),
      ...passing.map((leaf, i) => go(leaf, LEAF_MS, LEAVES_AT + i * LEAF_GAP_MS)),
      go(near, NEAR_MS, NEAR_AT, Easing.inOut(Easing.cubic)),
    ]);
    run.start(({ finished }) => { if (finished) setStage('open'); });
    return () => run.stop();
  }, [stage]);

  // ---- Drawing.
  const reach = useMemo(() => (curls && folded ? pressReach(pageW) : undefined), [curls, folded, pageW]);
  const page = (from: Spot | undefined | null, half: 'left' | 'right') => {
    const pieces = from && paragraphs && measurable ? pagePieces(from, perPage, lines, N) : [];
    return (
      <Paper side={half} w={pageW} h={paperH} away={folded && stage === 'open' && (side === 0) !== (half === 'left')}>
        {pieces.length ? (
          <Printed pieces={pieces} paragraphs={paragraphs!} line={line} current={pieces.some((p) => p.para === current) ? current : -1} lineH={lineH} footAt={9 + (full ?? 0)} reach={reach} onPress={press} onWho={onWho}
            head={title} foot={`${Math.floor((pieces[0].para / N) * 100)}%`} />
        ) : null}
      </Paper>
    );
  };
  const second = (from: Spot | null | undefined) => (from ? forward(from, perPage, lines, N) : undefined);
  const leftOf = (s: Spot | null) => page(s, 'left');
  const rightOf = (s: Spot | null) => page(second(s), 'right');

  const covered = !calm && stage !== 'open';
  // A page turned back is the same turn run backwards.
  const early = turn ? (turn.on ? turn.from : turn.to) : null;
  const late = turn ? (turn.on ? turn.to : turn.from) : null;
  const x0 = pageW; // the spine
  const bookW = pageW * 2;

  const edges = (side: 'left' | 'right', of = [2, 1]) => of.map((i) => (
    <View key={side + i} style={{ position: 'absolute', top: i, bottom: -i, width: pageW, [side]: -i * 2, backgroundColor: C.surface, borderWidth: 1, borderColor: C.line, borderRadius: R.sm }} />
  ));

  /** One opening of the book as Android gets it: each a child of PageCurl, which shows the one it is told to. */
  const sheet = (s: Spot | null, id: string, open: boolean) => (
    <View key={id} nativeID={id} collapsable={false} pointerEvents={open && !covered ? 'auto' : 'none'} accessibilityElementsHidden={!open} importantForAccessibility={open ? 'auto' : 'no-hide-descendants'}
      style={{ position: 'absolute', left: 0, top: 0, width: bookW, height: paperH, flexDirection: 'row' }}>
      {edges('left')}{edges('right')}
      {leftOf(s)}{rightOf(s)}
    </View>
  );
  const openings = (() => {
    if (!curls) return null;
    const open = turn?.to ?? at;
    if (!open || !measurable) return { all: [sheet(null, BLANK, true)], page: BLANK };
    const next = forward(open, size, lines, N);
    const prev = backward(open, size, lines);
    const after = next && next.para < N ? next : null;
    const before = prev && compareSpots(prev, open) < 0 ? prev : null;
    const all = new Map<string, Spot>();
    for (const s of [before, after, turn?.from, open]) if (s) all.set(idOf(s), s);
    return { all: [...all].map(([id, s]) => sheet(s, id, id === idOf(open))), page: idOf(open), before: before ? idOf(before) : undefined, after: after ? idOf(after) : undefined };
  })();

  /** The shadow the leaf throws on the page under it, in a browser. */
  const shade = (right: boolean) => (turn && bends ? (
    <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: '#000', opacity: v.interpolate(right ? { inputRange: [0, 0.6, 1], outputRange: [0.35, 0.12, 0] } : { inputRange: [0, 0.5, 1], outputRange: [0, 0.05, 0.35] }) }]} />
  ) : null);

  // ---- The opening book. It is drawn small enough for both halves to be seen, then comes near.
  const small = Math.min(0.62, !folded ? 0.62 : box.w / Math.max(1, 2.08 * pageW));
  const closedAt = small * 1.16;
  const side1 = pageW / 2; // from the middle of a page to the spine
  const scaleOf = Animated.add(swing.interpolate({ inputRange: [0, 1], outputRange: [closedAt, small] }), near.interpolate({ inputRange: [0, 1], outputRange: [0, 1 - small] }));
  // The book is laid out where its left page is in sight; closed, its cover is in the middle, and open its spine.
  const off = folded ? side1 : 0;
  const slide = Animated.add(swing.interpolate({ inputRange: [0, 1], outputRange: [-side1 * closedAt - off, -off] }), near.interpolate({ inputRange: [0, 1], outputRange: [0, off] }));
  /** Half of a stiff leaf: its front while it stands on the right, its back once it is over on the left. */
  const stiff = (t: Animated.Value, front: boolean, id: string, child: React.ReactNode) => (
    <Animated.View key={id} pointerEvents="none" renderToHardwareTextureAndroid aria-hidden accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{
      position: 'absolute', top: 0, left: x0 - pageW, width: pageW * 2, height: paperH, alignItems: front ? 'flex-end' : 'flex-start',
      opacity: t.interpolate(front ? { inputRange: [0, 0.5, 0.501, 1], outputRange: [1, 1, 0, 0] } : { inputRange: [0, 0.499, 0.5, 1], outputRange: [0, 0, 1, 1] }),
      transform: [{ perspective: 2200 }, { rotateY: t.interpolate(front ? { inputRange: [0, 0.5, 1], outputRange: ['0deg', '-90deg', '-90deg'] } : { inputRange: [0, 0.5, 1], outputRange: ['90deg', '90deg', '0deg'] }) }],
    }}>
      <View>
        {child}
        <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: '#000', opacity: t.interpolate({ inputRange: [0, 0.5, 1], outputRange: [0, front ? 0.32 : 0.4, 0] }) }]} />
      </View>
    </Animated.View>
  );

  return (
    <View style={{ flex: 1 }} onLayout={(e) => { const { width: w, height: h } = e.nativeEvent.layout; setBox((b) => (b.w === w && b.h === h ? b : { w, h })); }}
      {...pan.panHandlers} {...web}>
      {/* Laid out but never seen: the ruler that says how high a line is, and the paragraphs still to be counted. */}
      <View pointerEvents="none" aria-hidden accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ position: 'absolute', left: 0, top: 0, width: 0, height: 0, overflow: 'hidden', opacity: 0 }}>
        <View style={{ position: 'absolute', width: Math.max(60, textW) }}>
          <Text key={`one${textSize}`} style={line} onLayout={(e) => { const one = e.nativeEvent.layout.height; if (one > 0) setRuler((r) => (r.size === textSize ? { ...r, one } : { size: textSize, one, many: 0 })); }}>x</Text>
          <Text key={`many${textSize}`} style={line} onLayout={(e) => { const many = e.nativeEvent.layout.height; if (many > 0) setRuler((r) => (r.size === textSize ? { ...r, many } : { size: textSize, one: 0, many })); }}>{Array(RULER_LINES).fill('x').join('\n')}</Text>
          {paragraphs ? wanted.map((p) => (
            <Text key={`${key}|${p}`} style={line} onLayout={(e) => onMeasured(p, e.nativeEvent.layout.height)}>{INDENT}<Text>{paragraphs[p]}</Text></Text>
          )) : null}
        </View>
      </View>

      {H > 0 && pageW > 0 ? (
        <View pointerEvents="box-none" style={{ position: 'absolute', top: -BESIDE, left: -BESIDE, right: -BESIDE, height: H + 2 * BESIDE, overflow: 'hidden' }}>
          <Animated.View pointerEvents="box-none" needsOffscreenAlphaCompositing={covered} style={{ position: 'absolute', top: BESIDE, left: BESIDE + (box.w - pageW * sides) / 2, width: bookW, height: paperH, opacity: covered ? enter : 1,
            transform: covered ? [{ translateX: slide }, { scale: scaleOf }] : curls || !folded ? [] : [{ translateX: glide.interpolate({ inputRange: [0, 1], outputRange: [0, -pageW] }) }] }}>
            {covered || curls ? null : edges('left')}
            {covered ? edges('right', [5, 4, 3, 2, 1]) : curls ? null : edges('right')}
            {/* Until the book is open only its right-hand page may be seen: what is left of the spine lies on the table. */}
            <View collapsable={false} pointerEvents="box-none" style={{ position: 'absolute', top: 0, height: paperH, left: covered ? x0 : 0, width: covered ? pageW : bookW, overflow: covered ? 'hidden' : 'visible' }}>
              <View collapsable={false} pointerEvents="box-none" style={{ position: 'absolute', top: 0, height: paperH, left: covered ? -x0 : 0, width: bookW }}>
                {openings && PageCurl ? (
                  <PageCurl style={{ width: bookW, height: paperH }} page={openings.page} before={openings.before} after={openings.after} dir={turn ? (turn.on ? 1 : -1) : 0}
                    folded={folded} side={covered ? 0 : side} right={hasRight} turns={!covered && !!at} onGrab={onGrab} onDrop={onDrop} onFlip={onFlip} onTurned={onTurned}>
                    {openings.all}
                  </PageCurl>
                ) : (
                  <>
                    <View style={{ position: 'absolute', left: 0, top: 0 }}>{leftOf(turn ? early : at)}{shade(false)}</View>
                    <View style={{ position: 'absolute', left: x0, top: 0 }}>{rightOf(turn ? late : at)}{shade(true)}</View>
                    {turn && bends ? <PageBend key={`${idOf(turn.from)}${idOf(turn.to)}`} u={v} start={turn.start ?? (turn.on ? 0 : 1)} x={x0} w={pageW} h={paperH}
                      front={rightOf(early)} back={leftOf(late)} /> : null}
                  </>
                )}
              </View>
            </View>
            {covered ? (
              <>
                {passing.map((_, i) => LEAVES - 1 - i).map((i) => stiff(passing[i], true, `front${i}`, <Passing side="right" w={pageW} h={paperH} />))}
                {stiff(swing, true, 'cover', <Board cover={cover} w={pageW} h={paperH} onShown={onDressed} />)}
                {stiff(swing, false, 'inside', <Inside w={pageW} h={paperH} />)}
                {passing.map((leaf, i) => stiff(leaf, false, `back${i}`, i === LEAVES - 1 ? leftOf(at) : <Passing side="left" w={pageW} h={paperH} />))}
              </>
            ) : null}
          </Animated.View>
        </View>
      ) : null}

      <View pointerEvents="box-none" style={{ position: 'absolute', left: 0, right: 0, bottom: full == null ? 0 : full + FULL_ROW, height: 28, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 18 }}>
        {!ready ? (
          <>
            <ActivityIndicator size="small" color={C.accent} />
            <Text style={T.small}>{loading}</Text>
          </>
        ) : (
          <>
            <PageButton label="Previous page" icon="chevron-back" off={!canBack} onPress={() => flick(false)} />
            {follow ? <View pointerEvents="none" style={{ width: 128 }} /> : (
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

// The year in review: full-screen cards, one thing each, the last one made to be shared. All numbers
// come from src/year-review.ts; this file only draws them.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Modal, Platform, Text, useWindowDimensions, View, type StyleProp, type TextStyle } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { C, R, T, bookFont } from '../theme';
import { Button, Cover, Empty, FadeIn, IconButton, Tap, toast, ToastHost, useLeaving } from '../components/ui';
import { useEscape } from '../escape';
import { isTV } from '../layout';
import type { TBTorrent } from '../torbox';
import { formatListening, aboutListeningHours } from '../listening-log';
import { loadInside, loadYearReview } from '../year-review-source';
import { activities, guessGame, listenerType, narratorLine, savedLine, wordsLine, type Guess } from '../year-fun';
import type { Inside } from '../year-inside';
import { dayName, hourName, reviewCards, type ReviewCard, type ReviewPerson, type YearReview } from '../year-review';
import { shareImage, shareImageLabel } from '../share-image';

// Each card's own light, over the app's dark background.
const GLOW: Record<ReviewCard, [string, string]> = {
  time: ['#FF7A3D', '#4A1B2E'], finished: ['#3D7BFF', '#1B1F4B'], topBook: ['#FF4D8D', '#3A1550'], people: ['#22C3A6', '#0B3A4C'],
  rhythm: ['#7C5CFF', '#21124F'], inside: ['#E0569B', '#132A5E'], type: ['#FFB547', '#5B1A5E'], rated: ['#F5B400', '#5A2A00'], summary: ['#FF7A3D', '#3A1550'],
};

const plural = (n: number, one: string) => `${n.toLocaleString()} ${one}${n === 1 ? '' : 's'}`;
const wholeHours = (seconds: number) => plural(Math.max(1, Math.round(seconds / 3600)), 'hour');

function Kicker({ children }: { children: React.ReactNode }) {
  return <Text style={[T.label, { color: 'rgba(255,255,255,0.75)', fontSize: 13 }]}>{children}</Text>;
}
function Big({ children, size = 54, lines = 3, style }: { children: React.ReactNode; size?: number; lines?: number; style?: StyleProp<TextStyle> }) {
  return <Text numberOfLines={lines} adjustsFontSizeToFit style={[{ color: C.text, fontSize: size, lineHeight: Math.round(size * 1.08), fontWeight: '800', letterSpacing: -size / 32 }, style]}>{children}</Text>;
}
function Line({ children }: { children: React.ReactNode }) {
  return <Text style={{ color: 'rgba(255,255,255,0.85)', fontSize: 17, lineHeight: 24 }}>{children}</Text>;
}
function Note({ children }: { children: React.ReactNode }) {
  return <Text style={{ color: 'rgba(255,255,255,0.6)', fontSize: 13, lineHeight: 18 }}>{children}</Text>;
}

function People({ title, list, line }: { title: string; list: ReviewPerson[]; line?: string | null }) {
  if (!list.length) return null;
  return (
    <View style={{ gap: 8 }}>
      <Kicker>{title}</Kicker>
      <Big size={34}>{list[0].name}</Big>
      <Note>{line ?? personLine(list[0])}</Note>
      {list.slice(1, 4).map((p, i) => (
        <Text key={p.name} numberOfLines={1} style={{ color: 'rgba(255,255,255,0.85)', fontSize: 16 }}>{i + 2}. {p.name}</Text>
      ))}
    </View>
  );
}
const personLine = (p: ReviewPerson) => [
  p.seconds >= 3600 ? wholeHours(p.seconds) : '', p.books ? `${plural(p.books, 'book')} finished` : '',
].filter(Boolean).join(' · ');

const stars = (rating: number) => `${rating % 1 ? rating.toFixed(1) : rating} ★`;

type GuessState = { game: Guess; picked: number | null; onPick: (i: number) => void } | null;

function GuessCard({ g, r, room }: { g: NonNullable<GuessState>; r: YearReview; room: { width: number; short: boolean } }) {
  const size = room.short ? 120 : Math.floor((room.width - 14) / 2) - 16;
  return (
    <>
      <Kicker>First, a guess</Kicker>
      <Big size={34}>Which book got the most of your time{r.soFar ? ' this year' : ` in ${r.year}`}?</Big>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 14, marginTop: 6 }}>
        {g.game.options.map((o, i) => (
          <Tap key={o.title} accessibilityLabel={o.title} onPress={() => g.onPick(i)} haptic hoverStyle={{ opacity: 0.85 }} style={{ width: size, gap: 6 }}>
            <Cover title={o.title} uri={o.cover} size={size} radius={R.md} />
            <Text numberOfLines={1} style={{ color: C.text, fontSize: 13, fontWeight: '600' }}>{o.title}</Text>
          </Tap>
        ))}
      </View>
    </>
  );
}

function CardBody({ card, r, room, guess, inside }: { card: ReviewCard; r: YearReview; room: { width: number; short: boolean }; guess: GuessState; inside: Inside | null }) {
  const top = r.topBooks[0];
  const fun = card === 'time' ? activities(r) : [];
  switch (card) {
    case 'time': return (
      <>
        <Kicker>{r.estimated > 0 ? 'About ' : ''}{wholeHours(r.seconds)} of stories {r.soFar ? 'so far this year' : `in ${r.year}`}</Kicker>
        {fun.length ? <Big size={room.short ? 32 : 38} lines={6}>In that time you could {fun[0]}.</Big> : <Big size={64}>{wholeHours(r.seconds)}</Big>}
        {fun[1] ? <Line>Or {fun[1]}.</Line> : null}
        {[wordsLine(r), savedLine(r)].map((l) => (l ? <Line key={l}>{l}</Line> : null))}
        {r.estimated > 0 || r.trackedFrom ? (
          <Note>
            {[r.trackedFrom ? `Earmark started keeping track on ${dayName(r.trackedFrom)}.` : '',
              r.estimated > 0 ? `${aboutListeningHours(r.estimated)} of this is estimated from before tracking started.` : ''].filter(Boolean).join(' ')}
          </Note>
        ) : null}
      </>
    );
    case 'finished': {
      const cols = r.finished.length > 6 ? 4 : r.finished.length > 1 ? 3 : 1;
      const size = cols === 1 ? 180 : Math.floor((room.width - 10 * (cols - 1)) / cols);
      const shown = r.finished.slice(0, cols * (room.short ? 2 : 3));
      return (
        <>
          <Kicker>You finished</Kicker>
          <Big>{plural(r.finished.length, 'book')}</Big>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 6 }}>
            {shown.map((b) => <Cover key={b.key} title={b.title} uri={b.cover} size={size} radius={R.sm} accessible />)}
          </View>
          <Note>{r.finished.length > shown.length ? `and ${r.finished.length - shown.length} more` : r.finished.length === 1 ? r.finished[0].title : 'Newest first'}</Note>
        </>
      );
    }
    case 'topBook': return guess && guess.picked === null ? <GuessCard g={guess} r={r} room={room} /> : (
      <>
        <Kicker>{!guess || guess.picked === -1 ? 'The book you spent most time with' : guess.picked === guess.game.answer ? 'You know yourself well' : 'Nope! It was this one'}</Kicker>
        <Cover title={top.title} uri={top.cover} size={room.short ? 140 : 210} radius={R.md} style={{ marginVertical: 6 }} />
        <Big size={34}>{top.title}</Big>
        <Line>{[top.author, top.estimated ? aboutListeningHours(top.seconds, true) : formatListening(top.seconds)].filter(Boolean).join(' · ')}</Line>
      </>
    );
    case 'people': return (
      <View style={{ gap: 32 }}>
        <People title="Your author of the year" list={r.authors} />
        <People title="The voice in your ear" list={r.narrators} line={narratorLine(r)} />
      </View>
    );
    case 'rhythm': return (
      <View style={{ gap: 28 }}>
        {r.biggestDay && r.biggestDay.seconds >= 1800 ? (
          <View style={{ gap: 8 }}>
            <Kicker>Your biggest day</Kicker>
            <Big size={44}>{dayName(r.biggestDay.day)}</Big>
            <Line>{formatListening(r.biggestDay.seconds)} of audiobook in one day.</Line>
          </View>
        ) : null}
        {r.streak >= 2 ? (
          <View style={{ gap: 8 }}>
            <Kicker>Longest streak</Kicker>
            <Big size={44}>{plural(r.streak, 'day')} in a row</Big>
          </View>
        ) : null}
        {r.peakHour !== null ? <Line>You listen most around {hourName(r.peakHour)}.</Line> : null}
        {r.trackedFrom ? <Note>Counted since {dayName(r.trackedFrom)}, when Earmark started keeping track.</Note> : null}
      </View>
    );
    case 'rated': return (
      <>
        <Kicker>Your favourites</Kicker>
        <Big size={34}>{r.rated[0].title}</Big>
        <View style={{ gap: 12, marginTop: 8 }}>
          {r.rated.slice(0, room.short ? 4 : 5).map((b) => (
            <View key={b.key} style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <Cover title={b.title} uri={b.cover} size={52} radius={R.sm} />
              <View style={{ flex: 1 }}>
                <Text numberOfLines={1} style={[T.title, bookFont(16)]}>{b.title}</Text>
                {b.author ? <Text numberOfLines={1} style={{ color: 'rgba(255,255,255,0.65)', fontSize: 13 }}>{b.author}</Text> : null}
              </View>
              <Text style={{ color: C.accent, fontWeight: '800', fontSize: 16 }}>{stars(b.rating!)}</Text>
            </View>
          ))}
        </View>
      </>
    );
    case 'inside': return inside && (
      <View style={{ gap: 26 }}>
        {inside.places.length ? (
          <View style={{ gap: 8 }}>
            <Kicker>Places you went without leaving</Kicker>
            {inside.places.slice(0, room.short ? 3 : 4).map((p) => (
              <View key={p.book}>
                <Text numberOfLines={2} style={{ color: C.text, fontSize: 24, lineHeight: 28, fontWeight: '800', letterSpacing: -0.5 }}>{p.place}</Text>
                <Note>{p.book}</Note>
              </View>
            ))}
          </View>
        ) : null}
        {inside.awards.length ? (
          <View style={{ gap: 12 }}>
            <Kicker>And the awards go to</Kicker>
            {inside.awards.slice(0, room.short ? 2 : 3).map((a) => (
              <View key={a.award} style={{ gap: 2 }}>
                <Text style={{ color: 'rgba(255,255,255,0.85)', fontSize: 15, lineHeight: 20 }}>{a.award}</Text>
                <Text numberOfLines={1} style={{ color: C.accent, fontSize: 18, fontWeight: '800' }}>{a.winner}</Text>
              </View>
            ))}
          </View>
        ) : null}
        <Note>Written by AI from the books you finished.</Note>
      </View>
    );
    case 'type': {
      const t = listenerType(r);
      return (
        <>
          <View style={{ width: 84, height: 84, borderRadius: 42, backgroundColor: 'rgba(255,255,255,0.16)', alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name={t.icon} size={42} color={C.text} />
          </View>
          <Kicker>Your listener type</Kicker>
          <Big size={52}>{t.name}</Big>
          <Line>{t.why}</Line>
          <Line>{t.tease}</Line>
        </>
      );
    }
    case 'summary': return null;
  }
}

/** The card that becomes the picture. It carries its own background, so the picture stands alone. */
function Summary({ r, width, viewRef }: { r: YearReview; width: number; viewRef: React.RefObject<View | null> }) {
  const covers = (r.finished.length ? r.finished : r.topBooks).filter((b) => b.cover).slice(0, 4);
  const size = Math.floor((width - 48 - 30) / 4);
  const fact = (label: string, value?: string) => value ? (
    <View key={label} style={{ width: '50%', paddingRight: 10, gap: 2 }}>
      <Text style={[T.label, { color: 'rgba(255,255,255,0.65)' }]}>{label}</Text>
      <Text numberOfLines={2} style={{ color: C.text, fontSize: 18, lineHeight: 22, fontWeight: '800' }}>{value}</Text>
    </View>
  ) : null;
  return (
    <View ref={viewRef} collapsable={false} style={{ width, backgroundColor: C.bg }}>
      <LinearGradient colors={GLOW.summary} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ padding: 24, gap: 20 }}>
        <View style={{ gap: 4 }}>
          <Kicker>My year in audiobooks</Kicker>
          <Big size={58}>{r.year}</Big>
          <Text style={{ color: C.text, fontSize: 19, fontWeight: '700' }}>{listenerType(r).name}</Text>
        </View>
        {covers.length ? (
          <View style={{ flexDirection: 'row', gap: 10 }}>
            {covers.map((b) => <Cover key={b.title} title={b.title} uri={b.cover} size={size} radius={R.sm} />)}
          </View>
        ) : null}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', rowGap: 16 }}>
          {fact('Listened', r.seconds >= 3600 ? `${r.estimated > 0 ? 'About ' : ''}${wholeHours(r.seconds)}` : undefined)}
          {fact('Finished', r.finished.length ? plural(r.finished.length, 'book') : undefined)}
          {fact('Top book', r.topBooks[0]?.title)}
          {fact('Top author', r.authors[0]?.name)}
          {fact('Top narrator', r.narrators[0]?.name)}
          {fact('Best streak', r.streak >= 2 ? plural(r.streak, 'day') : undefined)}
        </View>
        <Text style={{ color: 'rgba(255,255,255,0.7)', fontSize: 13, fontWeight: '700' }}>Earmark</Text>
      </LinearGradient>
    </View>
  );
}

export function YearReviewScreen({ year, books, onClose }: { year: number; books: TBTorrent[]; onClose: () => void }) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [review, setReview] = useState<YearReview | null>(null);
  const [failed, setFailed] = useState(false);
  const [at, setAt] = useState<ReviewCard | null>(null); // a name, not a number: the AI card can join while you look
  const [inside, setInside] = useState<Inside | null>(null);
  const [picked, setPicked] = useState<number | null>(null); // -1: skipped
  const [sharing, setSharing] = useState(false);
  const picture = useRef<View>(null);
  const leaving = useLeaving();
  useEscape(onClose, !leaving);

  // Read once: numbers that change while you page through would be odd.
  useEffect(() => {
    let alive = true;
    loadYearReview(books, year).then((r) => {
      if (!alive) return;
      setReview(r);
      loadInside(r).then((i) => { if (alive) setInside(i); }, () => {}); // no card is fine
    }, () => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [year]);

  const cards = review ? reviewCards(review, !!inside) : [];
  const index = Math.max(0, at ? cards.indexOf(at) : 0);
  const card = cards[index];
  const game = useMemo(() => (review ? guessGame(review) : null), [review]);
  const guessing = card === 'topBook' && !!game && picked === null;
  const last = index >= cards.length - 1;
  const go = (by: number) => {
    if (by > 0 && guessing) { setPicked(-1); return; } // show the answer before moving on
    setAt(cards[Math.max(0, Math.min(cards.length - 1, index + by))] ?? null);
  };
  const goRef = useRef(go);
  goRef.current = go;

  // Arrow keys on the desktop.
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const g = globalThis as any;
    const onKey = (e: any) => { if (e.key === 'ArrowRight') goRef.current(1); else if (e.key === 'ArrowLeft') goRef.current(-1); };
    g.addEventListener('keydown', onKey);
    return () => g.removeEventListener('keydown', onKey);
  }, []);

  const share = async () => {
    setSharing(true);
    try {
      await shareImage(picture, `earmark-${year}`);
      if (Platform.OS === 'web') toast('Picture saved to your downloads');
    } catch { toast('Could not make the picture'); }
    setSharing(false);
  };

  const inner = Math.min(width - 48, 420);
  const short = height < 740;
  const [glow, deep] = card ? GLOW[card] : GLOW.time;
  return (
    <Modal visible={!leaving} animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={{ flex: 1, backgroundColor: C.bg }}>
        <LinearGradient key={card} colors={[glow, deep, C.bg]} locations={[0, 0.45, 1]} style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, opacity: 0.75 }} />
        <SafeAreaView edges={['top']} style={{ flex: 1, alignItems: 'center', paddingBottom: 20 + Math.max(insets.bottom, Platform.OS === 'android' && !isTV ? 48 : 0) }}>
          <View style={{ width: inner, flexDirection: 'row', alignItems: 'center', gap: 12, paddingTop: 12 }}>
            <View accessible accessibilityLabel={cards.length ? `Card ${index + 1} of ${cards.length}` : undefined} style={{ flex: 1, flexDirection: 'row', gap: 5 }}>
              {cards.map((c, i) => <View key={c} style={{ flex: 1, height: 4, borderRadius: 2, backgroundColor: i <= index ? C.text : 'rgba(255,255,255,0.25)' }} />)}
            </View>
            <IconButton name="close" label="Close" onPress={onClose} />
          </View>

          <View style={{ flex: 1, minHeight: 0, width: inner, justifyContent: 'center' }}>
            {failed ? <Empty icon="alert-circle-outline" title="Could not read your listening" body="Close this and try again." />
              : !review ? <ActivityIndicator color={C.text} size="large" />
              : !card ? <Empty icon="headset-outline" title={`Nothing for ${year} yet`} body="Listen for an hour or finish a book, and your year starts here." />
              : (
                <FadeIn key={guessing ? 'guess' : card} style={{ gap: 12 }}>
                  {card === 'summary' ? <Summary r={review} width={inner} viewRef={picture} /> : <CardBody card={card} r={review} room={{ width: inner, short }} inside={inside} guess={game && { game, picked, onPick: setPicked }} />}
                </FadeIn>
              )}
          </View>

          {card ? (
            <View style={{ width: inner, flexDirection: 'row', gap: 12 }}>
              {index > 0 ? <Button kind="ghost" label="Back" onPress={() => go(-1)} style={{ flex: 1 }} /> : null}
              {!last ? <Button label={guessing ? 'Just show me' : 'Next'} onPress={() => go(1)} style={{ flex: 2 }} />
                : shareImageLabel ? <Button label={shareImageLabel} icon="share-outline" loading={sharing} onPress={() => void share()} style={{ flex: 2 }} />
                : <Button label="Done" onPress={onClose} style={{ flex: 2 }} />}
            </View>
          ) : null}
        </SafeAreaView>
      </View>
      <ToastHost />
    </Modal>
  );
}

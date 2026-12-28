import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, Modal, ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { C, R, T, accentWash, accentOnWash, bookFont, fmtTime } from '../theme';
import { useLayout } from '../layout';
import { useEscape } from '../escape';
import { usePlayer, usePlayerTick } from '../player/PlayerContext';
import { offerFinish, ordinal, type Ending } from '../ending';
import { endingDetails, endingNext, getEnding, loadEndingRating, onEnding, rateEnding, setEnding, type EndingDetails, type NextUp } from '../ending-source';
import { bookSeries } from '../series-shelf';
import { ratingAfterTap } from '../shelf';
import { formatListening } from '../listening-log';
import { loadReadElsewhere, type BookMeta } from '../storage';
import type { TBTorrent } from '../torbox';
import { CoverBackdrop } from './CoverBackdrop';
import { ClipsSheet } from './ClipsSheet';
import { Stars } from './Stars';
import { Lift } from './motion';
import { Button, Cover, FadeIn, IconButton, Tap, ToastHost, haptic, toast } from './ui';
import { notInLibrary } from '../debrid';

export function useEnding(): Ending | null {
  const [e, set] = useState(getEnding());
  useEffect(() => { set(getEnding()); return onEnding(() => set(getEnding())); }, []);
  return e;
}

/** The rating shown at once and saved behind it. */
function useRating(e: Ending, stored: number | undefined, onMeta?: (m: Record<string, BookMeta>) => void) {
  const [own, setOwn] = useState<{ value?: number } | null>(null);
  const ownRef = useRef(own); ownRef.current = own;
  const storedRef = useRef(stored); storedRef.current = stored;
  const seq = useRef(0);
  const rating = own ? own.value : stored;
  const rate = (star: number) => {
    const before = ownRef.current;
    const value = ratingAfterTap(before ? before.value : storedRef.current, star);
    const mine = ++seq.current;
    const next = { value };
    ownRef.current = next;
    setOwn(next);
    rateEnding(e, value).then((all) => { if (all) onMeta?.(all); }, () => {
      if (mine === seq.current) { ownRef.current = before; setOwn(before); }
      toast('Couldn’t save your rating', 'err');
    });
  };
  return { rating, rate };
}

function Tile({ value, label }: { value: string; label: string }) {
  return (
    <View style={{ flex: 1, backgroundColor: C.elevated, borderRadius: R.md, padding: 12 }}>
      <Text numberOfLines={1} adjustsFontSizeToFit style={[bookFont(20), { color: C.text }]}>{value}</Text>
      <Text style={T.small}>{label}</Text>
    </View>
  );
}

/** The page for a finished book. `onLibrary` leaves the player as well; closing the page does not. */
export function EndingPage({ ending, library, metaOf, onPlaying, onMeta, onLibrary, onStart, onSaved }: {
  ending: Ending; library: TBTorrent[]; metaOf: (b: TBTorrent) => BookMeta; onPlaying: () => void; onMeta: (m: Record<string, BookMeta>) => void;
  onLibrary: () => void; onStart: (b: TBTorrent) => void; onSaved: (n: NonNullable<NextUp['saved']>) => void;
}) {
  const { wide } = useLayout();
  const [d, setD] = useState<EndingDetails | null>(null);
  const [allClips, setAllClips] = useState(false);
  const { rating, rate } = useRating(ending, d?.rating, onMeta);
  const close = () => setEnding(null);
  useEscape(close, true);
  useEffect(() => {
    let live = true;
    const empty = { days: null, nth: 0, clips: [], next: null };
    (async () => {
      try { const x = await endingDetails(ending, library); if (live) setD(x); }
      catch { if (live) setD(empty); }
      if (!live) return;
      const next = await endingNext(ending, library).catch(() => null);
      if (live && next) setD((x) => ({ ...(x ?? empty), next }));
    })();
    return () => { live = false; };
  }, [ending]);

  const book = library.find((b) => b.id === ending.bookId);
  const best = d ? [...d.clips].sort((a, b) => Number(!!(b.quote || b.note)) - Number(!!(a.quote || a.note))).slice(0, 2) : [];
  const next = d?.next;
  const go = () => { close(); if (next?.book) onStart(next.book); else if (next?.saved) onSaved(next.saved); };
  const tiles = d ? [
    ending.length > 0 ? { value: formatListening(ending.length), label: 'long' } : null,
    d.days ? { value: String(d.days), label: d.days === 1 ? 'day of listening' : 'days of listening' } : null,
    d.nth > 0 ? { value: ordinal(d.nth), label: `finished in ${new Date(ending.at).getFullYear()}` } : null,
  ].filter((x) => x !== null) : [];

  return (
    <Modal visible animationType="fade" onRequestClose={close} statusBarTranslucent>
      <View style={{ flex: 1, backgroundColor: C.bg }}>
        <CoverBackdrop uri={ending.cover} top={0.7} bottom={0.94} fallback={null} />
        <SafeAreaView style={{ flex: 1 }}>
          <View style={{ alignItems: 'flex-end', paddingHorizontal: 14, paddingTop: 6 }}><IconButton label="Close" name="close" onPress={close} /></View>
          <ScrollView contentContainerStyle={{ paddingHorizontal: 24, paddingBottom: 28, gap: 22, width: '100%', maxWidth: 560, alignSelf: 'center', flexGrow: 1, justifyContent: wide ? 'center' : undefined }}>
            <FadeIn>
              <View style={{ flexDirection: 'row', gap: 16, alignItems: 'center' }}>
                <Lift><Cover title={ending.title} uri={ending.cover} size={112} /></Lift>
                <View style={{ flex: 1 }}>
                  <Text style={T.body}>You finished</Text>
                  <Text accessibilityRole="header" numberOfLines={3} style={[bookFont(24), { color: C.text }]}>{ending.title}</Text>
                  {ending.author ? <Text numberOfLines={1} style={T.body}>{ending.author}</Text> : null}
                </View>
              </View>
            </FadeIn>
            <View style={{ marginLeft: -8, marginVertical: -8 }}><Stars rating={rating} onRate={rate} /></View>
            {tiles.length ? <FadeIn index={1}><View style={{ flexDirection: 'row', gap: 10 }}>{tiles.map((x) => <Tile key={x.label} {...x} />)}</View></FadeIn> : null}
            {best.length ? (
              <FadeIn index={2}>
                <View style={{ gap: 10 }}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                    <Text style={T.title}>Moments you saved</Text>
                    {book ? <Tap onPress={() => setAllClips(true)} hitSlop={10} accessibilityLabel={`All ${d!.clips.length} clips`}><Text style={{ color: C.accent, fontSize: 14, fontWeight: '700' }}>{d!.clips.length > best.length ? `All ${d!.clips.length}` : 'Open'}</Text></Tap> : null}
                  </View>
                  {best.map((c) => (
                    <View key={c.id} style={{ backgroundColor: C.elevated, borderRadius: R.md, padding: 14, gap: 6 }}>
                      {c.quote ? <Text numberOfLines={5} style={[bookFont(15), { color: C.text }]}>“{c.quote}”</Text> : null}
                      {c.note ? <Text numberOfLines={3} style={{ color: C.text, fontSize: 14, lineHeight: 20 }}>{c.note}</Text> : null}
                      <Text style={T.small}>{[c.chapter, fmtTime(c.position)].filter(Boolean).join(' · ')}</Text>
                    </View>
                  ))}
                </View>
              </FadeIn>
            ) : null}
            {next ? (
              <FadeIn index={3}>
                <View style={{ gap: 10 }}>
                  <Text style={T.title}>{next.inSeries ? 'Next in the series' : next.sameAuthor ? `More by ${next.author}` : 'From Want to listen'}</Text>
                  <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center', backgroundColor: C.elevated, borderRadius: R.md, padding: 12 }}>
                    <Cover title={next.title} uri={next.cover} size={56} radius={R.sm} />
                    <View style={{ flex: 1 }}>
                      <Text numberOfLines={2} style={[bookFont(16), { color: C.text }]}>{next.title}</Text>
                      <Text numberOfLines={1} style={T.small}>{next.book ? next.author : `Saved, ${notInLibrary()} yet`}</Text>
                    </View>
                  </View>
                </View>
              </FadeIn>
            ) : null}
            {d ? (
              <View style={{ gap: 10 }}>
                {next ? <Button icon={next.book ? 'play' : 'search'} label={next.book ? 'Start this book' : 'Find this book'} onPress={go} /> : null}
                <Button kind={next ? 'ghost' : 'primary'} label="Back to library" onPress={() => { close(); onLibrary(); }} />
              </View>
            ) : null}
          </ScrollView>
        </SafeAreaView>
        {book ? <ClipsSheet visible={allClips} onClose={() => setAllClips(false)} books={library} metaOf={metaOf} only={book} onPlay={() => { close(); onPlaying(); }} /> : null}
        <ToastHost />
      </View>
    </Modal>
  );
}

const boxed = { borderRadius: R.md, backgroundColor: accentWash(0.12), marginBottom: 10 } as const;

/** Between two books of a series: the one that ended can be rated without stopping the one that began. */
export function SeriesEndingCard() {
  const e = useEnding();
  const p = usePlayer();
  return e && e.kind === 'series' && e.bookId === p.book?.id ? <SeriesCard key={`${e.fileId}:${e.at}`} e={e} /> : null;
}
function SeriesCard({ e }: { e: Ending }) {
  const p = usePlayer();
  const [stored, setStored] = useState<number | undefined>();
  useEffect(() => { let live = true; loadEndingRating(e).then((r) => { if (live) setStored(r); }, () => {}); return () => { live = false; }; }, []);
  const { rating, rate } = useRating(e, stored);
  const next = p.index === e.fileIndex ? p.fileNames[p.index + 1] : undefined;
  return (
    <View style={[boxed, { paddingLeft: 12, paddingBottom: next ? 12 : 4 }]}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <Text numberOfLines={2} style={{ color: C.text, flex: 1, fontSize: 13 }}>You finished <Text style={{ fontWeight: '700' }}>{e.title}</Text>. How was it?</Text>
        <Tap onPress={() => setEnding(null)} accessibilityLabel="Close" style={{ padding: 10 }}><Ionicons name="close" size={16} color={C.sub} /></Tap>
      </View>
      <View style={{ marginLeft: -8 }}><Stars rating={rating} onRate={rate} /></View>
      {next ? <Button icon="play" label={`Start ${next}`} style={{ marginRight: 12, marginTop: 6 }} onPress={() => p.goChapter(p.index + 1)} /> : null}
    </View>
  );
}

/** Offers to finish a book whose story is over while a glossary or the like still runs, or that was left near its end. */
export function FinishBar() {
  const p = usePlayer();
  const t = usePlayerTick();
  const e = useEnding();
  const [no, setNo] = useState('');
  const [shelf, setShelf] = useState<string[]>([]);
  const series = useMemo(() => (p.book ? bookSeries(p.book, p.meta) : null), [p.book, p.meta]);
  const file = p.chapters[p.index];
  const entry = series?.books.find((b) => b.fileId === file?.id);
  const key = `${p.book?.id}:${file?.id}`;
  useEffect(() => { let live = true; if (series) loadReadElsewhere().then((l) => { if (live) setShelf(l.map((x) => x.id)); }, () => {}); return () => { live = false; }; }, [series, key, e]);
  // A pause to think is not leaving: ask only once it has lasted a moment.
  const [still, setStill] = useState(false);
  useEffect(() => { setStill(false); if (t.playing) return; const id = setTimeout(() => setStill(true), 2500); return () => clearTimeout(id); }, [t.playing, key]);
  const ended = !!e && e.bookId === p.book?.id && (e.kind === 'book' || e.fileId === file?.id);
  if (!p.book || !file || t.loading || t.recovering || no === key || (entry && shelf.includes(entry.id)) || ended) return null;
  const closing = !!entry || p.index === p.chapters.length - 1;
  if (p.embedded && !closing) return null;
  const why = offerFinish({ names: p.chapterNames, current: p.chapterIndex, position: t.position, duration: t.duration, closing, playing: t.playing || !still });
  if (!why) return null;
  return (
    <View style={[boxed, { flexDirection: 'row', alignItems: 'center' }]}>
      <Tap haptic={false} onPress={() => { haptic('bump'); p.finishBook(); }} accessibilityLabel={`Mark ${entry?.title ?? p.displayTitle} as finished`} style={{ flex: 1, flexDirection: 'row', gap: 8, alignItems: 'center', padding: 10 }}>
        <Ionicons name="checkmark-circle-outline" size={18} color={accentOnWash()} />
        <Text numberOfLines={2} style={{ color: C.text, flex: 1, fontSize: 13 }}>{why === 'extras' ? 'The story is over; only extras are left.' : 'Done with this book?'} <Text style={{ color: accentOnWash(), fontWeight: '700' }}>Mark as finished</Text></Text>
      </Tap>
      <Tap onPress={() => setNo(key)} accessibilityLabel="Not yet" style={{ padding: 10 }}><Ionicons name="close" size={16} color={C.sub} /></Tap>
    </View>
  );
}

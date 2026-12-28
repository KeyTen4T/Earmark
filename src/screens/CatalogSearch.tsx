import React, { useEffect, useRef, useState } from 'react';
import { View, Text, ActivityIndicator, Keyboard, ScrollView, Linking, useWindowDimensions, Animated } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { createAudioPlayer } from 'expo-audio';
import type { AudioPlayer } from 'expo-audio';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { C, R, T, bookFont, accentWash, accentOnWash } from '../theme';
import { useShelfTicks } from '../components/ShelfScroll';
import { Tap, Cover, Chip, ChipRow, Sheet, Empty, Button, toast, saveFailed, haptic, FadeIn, Pop, Skeleton, HeroHeader, StickyBar, useScrollY, FullCastChip, Input } from '../components/ui';
import { CatalogBook, GENRES, searchCatalog, lookupCatalog, topCharts, fullCastShelf, FULL_CAST } from '../catalog';
import { cleanFullCastTitle } from '../scrapers/cast';
import { loadBookInfo, type BookInfo, type Rating } from '../ratings';
import { formatAverage, formatRatings, ratingAccessibilityLabel, type Review } from '../ratings-match';
import { loadWishlist, setWanted, getAiKey } from '../storage';
import { onSyncApplied } from '../sync';
import { HistoryItem, KnownBook, isKnownBook, noKeyPick, recommend } from '../recommend';
import { loadHcLinks } from '../hardcover';
import { usePlayerActions } from '../player/PlayerContext';
import { hasAccount } from '../debrid';
import { SHOPS, whereToBuy } from '../where-to-buy';
import { useLayout, isTV } from '../layout';
import { MarkReadSheet } from '../components/MarkReadSheet';
import { markedRead, type ReadElsewhere } from '../reading-history';

/**
 * Looks audiobooks up in a general catalogue, whether or not any source has them.
 * With an empty search box it's a place to browse: best-seller charts by genre, and the "Want to listen" list.
 */
const SAVED = 'saved'; // the shelf that isn't a genre
const HERO_COUNT = 10; // chart positions shown as the big cover row
const HERO_SIZE = 164;
const HERO_STEP = HERO_SIZE + 14; // one cover plus the gap after it
const HERO_GAP = 18; // the gap on the wide chart row
const HERO_TV_TARGET = 112; // makes the TV fit about five covers per row
const CARD_PAD = 4; // inner padding that keeps the TV focus ring off the card's text
/** A book another screen wants shown here; `n` tells two requests for the same book apart. */
export type OpenRequest = { book: CatalogBook; n: number } | null;
export function CatalogSearch({ openRequest, onRequestClosed, onRequestCleared, modeToggle, bottomPad, onFindInSources, history, known, goSettings, readElsewhere, onReadElsewhere, active = true }: {
  modeToggle: React.ReactNode; bottomPad: number; onFindInSources: (query: string) => void;
  history: HistoryItem[]; known: KnownBook[]; goSettings: () => void;
  readElsewhere: ReadElsewhere[]; onReadElsewhere: (list: ReadElsewhere[]) => void;
  openRequest: OpenRequest; onRequestClosed: () => void; // closing a requested book goes back to where it was tapped
  onRequestCleared?: () => void; // any close of a requested book's sheet drops the pending request
  active?: boolean; // false while its tab or mode is hidden
}) {
  const insets = useSafeAreaInsets();
  const account = hasAccount();
  const { height } = useWindowDimensions();
  const { wide, contentWidth } = useLayout();
  const listCols = wide && contentWidth >= 980 ? 2 : 1; // two columns of rows once there's room
  const player = usePlayerActions();
  const [q, setQ] = useState('');
  const [searched, setSearched] = useState('');
  const [results, setResults] = useState<CatalogBook[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [wishlist, setWishlist] = useState<CatalogBook[]>([]);
  const [detail, setDetail] = useState<CatalogBook | null>(null);
  const [markOpen, setMarkOpen] = useState(false);
  const [info, setInfo] = useState<BookInfo | null>(null);
  const [sampling, setSampling] = useState(false);
  const sample = useRef<AudioPlayer | null>(null);
  const sampleId = useRef<string | null>(null);
  const run = useRef(0);
  const { y, onScroll } = useScrollY();
  const heroX = useRef(new Animated.Value(0)).current;
  const [rowW, setRowW] = useState(0); // the wide chart row's measured width, for the TV's cover size
  const [shelf, setShelf] = useState(''); // a genre id ('' = overall chart) or SAVED
  const [chart, setChart] = useState<CatalogBook[]>([]);
  const [chartBusy, setChartBusy] = useState(false);
  const [chartError, setChartError] = useState('');
  const [chartAttempt, setChartAttempt] = useState(0);

  useEffect(() => { loadWishlist().then(setWishlist); }, []);
  // The Want to listen list can change from a sync on another device.
  useEffect(() => onSyncApplied(() => { loadWishlist().then(setWishlist); }), []);

  // Ratings and reviews for the open book. Nothing is reserved and no spinner shows: each piece appears
  // only once its lookup found something, and a reply that lands after the user moved to another book
  // is ignored.
  useEffect(() => {
    if (!detail) { setInfo(null); return; }
    let live = true;
    setInfo(null);
    loadBookInfo(detail).then((r) => { if (live) setInfo(r); }).catch(() => {});
    return () => { live = false; };
  }, [detail?.id]);

  useEffect(() => {
    if (shelf === SAVED) return;
    let live = true;
    setChart([]); setChartError(''); setChartBusy(true); heroX.setValue(0);
    (shelf === FULL_CAST ? fullCastShelf() : topCharts(shelf))
      .then((b) => { if (live) setChart(b); })
      .catch((e) => { if (live) setChartError(e.message ?? (shelf === FULL_CAST ? 'Couldn’t load the full-cast shelf' : 'Couldn’t load the charts')); })
      .finally(() => { if (live) setChartBusy(false); });
    return () => { live = false; };
  }, [shelf, chartAttempt]);
  const retryChart = () => { setChartError(''); setChartBusy(true); setChartAttempt((n) => n + 1); };

  // ---- Surprise me: one pick from the current chart, personal when an AI key is set, random otherwise ----
  const [surprising, setSurprising] = useState(false);
  const [pick, setPick] = useState<{ id: string; reason: string; personal: boolean; hadKey?: boolean } | null>(null);
  const suggested = useRef<string[]>([]);
  const choosing = useRef(0); // bumped by any action that leaves the pick in flight stale
  useEffect(() => { if (!active) choosing.current++; }, [active]);
  useEffect(() => () => { choosing.current++; }, []);
  const surprise = async () => {
    if (surprising) return;
    const my = ++choosing.current;
    setSurprising(true);
    try {
      const pool0 = shelf === SAVED ? await topCharts('') : chart.length ? chart : shelf === FULL_CAST ? await fullCastShelf() : await topCharts(shelf);
      if (my !== choosing.current) return;
      // Leave out everything they already know: the library (any status), finished-gone books, books
      // read elsewhere and the wishlist. Never fall back to known books when the chart runs out.
      // Hardcover links name the book actually being heard inside a multi-book torrent (the saga's
      // chapter 2 is Dune Messiah), which the torrent's own title does not.
      const linked = Object.values(await loadHcLinks().catch(() => ({}))).filter((l) => !!l?.title);
      if (my !== choosing.current) return;
      const linkedHistory: HistoryItem[] = linked
        .filter((l) => !history.some((h) => isKnownBook({ title: l.title, author: l.authors?.[0] }, [h])))
        .map((l) => ({ title: l.title, author: l.authors?.[0], status: l.finished ? 'finished' : 'listening' }));
      const taste = [...history, ...linkedHistory];
      const knownAll: KnownBook[] = [...known, ...linked.map((l) => ({ title: l.title, author: l.authors?.[0] })), ...wishlist.map((w) => ({ title: w.title, author: w.author }))];
      const fresh = pool0.filter((b) => !wishlist.some((w) => w.id === b.id) && !isKnownBook(b, knownAll));
      let pool = fresh.filter((b) => !suggested.current.includes(b.id));
      if (!pool.length) { suggested.current = []; pool = fresh; }
      if (!pool.length) throw new Error(pool0.length ? 'Nothing new in this chart to suggest' : 'The charts haven’t loaded yet');
      pool = [...pool].sort(() => Math.random() - 0.5);
      const key = await getAiKey();
      if (my !== choosing.current) return;
      const fallback = () => noKeyPick(pool, taste) ?? pool[0];
      let chosen = { id: fallback().id, reason: '', personal: false };
      if (key) {
        try {
          const full: HistoryItem[] = [...taste, ...wishlist.map((w): HistoryItem => ({ title: w.title, author: w.author, status: 'wants to listen' }))];
          const r = await recommend(key, full, pool.map((b) => ({ id: b.id, title: b.title, author: b.author, genre: b.genre })), suggested.current.slice(-10));
          if (my !== choosing.current) return;
          chosen = pool.some((b) => b.id === r.id) ? { ...r, personal: true } : { id: fallback().id, reason: '', personal: false };
        } catch (e: any) {
          if (my !== choosing.current) return;
          toast(`${e.message ?? 'The AI pick failed'} Here’s a random one instead.`, 'err');
          chosen = { id: fallback().id, reason: '', personal: false };
        }
      }
      if (my !== choosing.current) return;
      suggested.current.push(chosen.id);
      haptic('bump');
      setPick({ ...chosen, hadKey: !!key });
      openDetail(pool.find((b) => b.id === chosen.id)!);
    } catch (e: any) {
      if (my === choosing.current) toast(e.message ?? 'Couldn’t pick a book', 'err');
    } finally {
      setSurprising(false);
    }
  };

  // Chart entries arrive without a description; fetch it when one is opened.
  const openDetail = (b: CatalogBook) => {
    choosing.current++;
    if (sampleId.current && sampleId.current !== b.id) stopSample();
    setDetail(b);
    if (b.description) return;
    lookupCatalog(b.id).then((full) => {
      if (full?.description) setDetail((d) => (d?.id === b.id ? { ...d, description: full.description } : d));
    }).catch(() => {});
  };

  const requested = useRef(false);
  useEffect(() => {
    if (!openRequest) return;
    requested.current = true;
    openDetail(openRequest.book);
  }, [openRequest]);

  const runSearch = async (query: string) => {
    Keyboard.dismiss();
    choosing.current++;
    const my = ++run.current;
    setBusy(true); setError(''); setSearched(query); setResults([]);
    try {
      const r = await searchCatalog(query);
      if (my === run.current) setResults(r);
    } catch (e: any) {
      if (my === run.current) setError(e.message ?? 'Search failed');
    } finally {
      if (my === run.current) setBusy(false);
    }
  };
  const search = () => {
    const query = q.trim();
    if (query) void runSearch(query);
  };
  const retrySearch = () => { if (searched) void runSearch(searched); };

  const clear = () => { choosing.current++; run.current++; setQ(''); setSearched(''); setResults([]); setError(''); setBusy(false); };

  const wanted = (b: CatalogBook) => wishlist.some((w) => w.id === b.id);
  const toggleWanted = (b: CatalogBook) => {
    const want = !wanted(b);
    setWishlist((all) => (want ? [b, ...all] : all.filter((w) => w.id !== b.id)));
    void setWanted(b, want).then(setWishlist, () => {
      setWishlist((all) => (want ? all.filter((w) => w.id !== b.id) : [b, ...all]));
      saveFailed();
    });
    haptic('bump');
    toast(wanted(b) ? 'Removed from Want to listen' : 'Added to Want to listen');
  };

  const stopSample = () => {
    try { sample.current?.pause(); sample.current?.remove(); } catch { /* already gone */ }
    sample.current = null;
    sampleId.current = null;
    setSampling(false);
  };
  const toggleSample = (b: CatalogBook) => {
    if (sampling) return stopSample();
    if (!b.previewUrl) return;
    try {
      if (player.isPlaying()) player.toggle(); // don't talk over the book that's playing
      const p = createAudioPlayer({ uri: b.previewUrl });
      p.addListener('playbackStatusUpdate', (s: any) => { if (s?.didJustFinish) stopSample(); });
      p.play();
      sample.current = p;
      sampleId.current = b.id;
      setSampling(true);
    } catch (e: any) {
      toast(e.message ?? 'Could not play the sample', 'err');
    }
  };
  const closeDetail = () => {
    choosing.current++;
    const back = requested.current;
    requested.current = false;
    stopSample(); setDetail(null); setPick(null); setMarkOpen(false);
    if (back) onRequestCleared?.();
  };
  const pickShelf = (next: string) => { if (next === shelf) return; choosing.current++; setShelf(next); };
  // Dismissed rather than followed on to a search: a book opened from the Library returns there.
  const dismissDetail = () => { const back = requested.current; closeDetail(); if (back) onRequestClosed(); };
  useEffect(() => stopSample, []);

  // The top ten: a snapping, swipeable row on a phone; a plain grid on desktop, where there's no swiping.
  const HeroRow: React.ComponentType<any> = wide ? View : Animated.ScrollView;
  const heroTicks = useShelfTicks(HERO_STEP);
  const heroRowProps = wide
    ? { style: { paddingHorizontal: 20, gap: HERO_GAP, flexDirection: 'row', flexWrap: 'wrap' }, onLayout: (e: any) => setRowW(e.nativeEvent.layout.width) }
    : {
      horizontal: true, showsHorizontalScrollIndicator: false, contentContainerStyle: { paddingHorizontal: 20, gap: 14 },
      snapToInterval: HERO_STEP, decelerationRate: 'fast', scrollEventThrottle: 16,
      onScrollBeginDrag: heroTicks?.onScrollBeginDrag,
      onScroll: Animated.event([{ nativeEvent: { contentOffset: { x: heroX } } }], { useNativeDriver: true, listener: heroTicks?.onScroll }),
    };

  const browsing = !searched;
  const showingWishlist = browsing && shelf === SAVED;
  const showingFullCast = browsing && shelf === FULL_CAST;
  const showingChart = browsing && !showingWishlist && !showingFullCast;
  const genre = GENRES.find((g) => g.id === shelf);
  const surpriseLabel = shelf === FULL_CAST ? 'Surprise me · Full cast' : shelf && shelf !== SAVED ? `Surprise me · ${genre?.name}` : 'Surprise me';
  // On a TV the chart covers fill the width (~5 per row) rather than keeping the phone's fixed size.
  // Measure the row as the Library grid does, instead of trusting contentWidth, and let the card's
  // inner padding (the ring fix) come out of the cover.
  const heroAvail = Math.max(1, (rowW || contentWidth) - 40);
  const heroCols = Math.max(2, Math.floor((heroAvail + HERO_GAP) / (HERO_TV_TARGET + HERO_GAP)));
  const heroSize = isTV ? Math.floor((heroAvail - HERO_GAP * (heroCols - 1)) / heroCols) : HERO_SIZE;
  // The chart's first ten are the big cover row in the header; the list carries on from 11. The full
  // cast shelf is not a chart, so it is shown whole, without ranks.
  const data = showingChart ? chart.slice(HERO_COUNT) : showingFullCast ? chart : showingWishlist ? wishlist : results;

  const header = (
    <View style={{ paddingTop: insets.top + (wide ? 28 : 12) }}>
      <View style={{ paddingHorizontal: 20, maxWidth: 720 }}>
        <HeroHeader y={y} label="Find something new" title="Discover" style={{ marginBottom: 14 }} />
        {modeToggle}
        <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: C.surface, borderRadius: R.lg, borderWidth: 1, borderColor: C.line, paddingHorizontal: 14, height: 54 }}>
          <Ionicons name="search" size={20} color={C.faint} />
          <Input value={q} onChangeText={setQ} onSubmitEditing={search} returnKeyType="search" accessibilityLabel="Search audiobooks"
            placeholder="Any audiobook, author or series…" placeholderTextColor={C.faint}
            style={{ flex: 1, color: C.text, fontSize: 16, marginLeft: 10 }} />
          {busy ? <ActivityIndicator color={C.accent} /> : q || searched ? (
            <Tap onPress={clear} hitSlop={12} accessibilityLabel="Clear search"><Ionicons name="close-circle" size={20} color={C.faint} /></Tap>
          ) : null}
        </View>
      </View>
      {browsing ? (
        <ChipRow style={{ paddingTop: 14 }}>
          {GENRES.slice(0, 1).map((g) => <Chip key={g.id} label={g.name} active={shelf === g.id} onPress={() => pickShelf(g.id)} />)}
          <Chip label={wishlist.length ? `Want to listen · ${wishlist.length}` : 'Want to listen'} active={shelf === SAVED} onPress={() => pickShelf(SAVED)} />
          <Chip label="Full cast" active={shelf === FULL_CAST} onPress={() => pickShelf(FULL_CAST)} />
          {GENRES.slice(1).map((g) => <Chip key={g.id} label={g.name} active={shelf === g.id} onPress={() => pickShelf(g.id)} />)}
          {/* On a TV "Surprise me" rides at the end of the single chip row, not on a line of its own. */}
          {isTV ? <Chip icon="dice-outline" label={surpriseLabel} onPress={surprise} disabled={surprising} loading={surprising} /> : null}
        </ChipRow>
      ) : null}
      {browsing && !isTV ? (
        <View style={{ paddingHorizontal: 20, marginTop: 14, maxWidth: wide ? 360 : 720 }}>
          <Button icon="dice-outline" label={surpriseLabel} onPress={surprise} loading={surprising} />
        </View>
      ) : null}
      {browsing ? (
        <>
          <Text style={[T.label, { paddingHorizontal: 20, marginTop: 20 }]}>Get audiobooks to keep</Text>
          <ChipRow style={{ paddingTop: 10 }}>
            {SHOPS.map((s) => <Chip key={s.name} icon={s.icon} label={s.name} onPress={() => openShop(s.url)} />)}
          </ChipRow>
        </>
      ) : null}
      {showingChart && chart.length ? (
        <>
          <Text style={[T.label, { paddingHorizontal: 20, marginTop: 20, marginBottom: 10 }]}>
            {shelf ? `Top 10 in ${genre?.name}` : 'Top 10 right now'}
          </Text>
          <HeroRow key={shelf} {...heroRowProps}>
            {chart.slice(0, HERO_COUNT).map((b, i) => {
              // The cover at the front of the row is full size; its neighbours sit back a little.
              const at = [(i - 1) * HERO_STEP, i * HERO_STEP, (i + 1) * HERO_STEP];
              // On desktop they're a grid with nothing to swipe, so every cover is full size.
              const scale = wide ? 1 : heroX.interpolate({ inputRange: at, outputRange: [0.9, 1, 0.9], extrapolate: 'clamp' });
              const dim = wide ? 1 : heroX.interpolate({ inputRange: at, outputRange: [0.7, 1, 0.7], extrapolate: 'clamp' });
              return (
              <FadeIn key={b.id} index={i} y={24}>
              <Animated.View style={{ width: heroSize, opacity: dim, transform: [{ scale }] }}>
              <Tap onPress={() => openDetail(b)} scaleTo={0.97} hoverStyle={{ backgroundColor: C.hover, borderRadius: R.md }} style={isTV ? { padding: CARD_PAD } : undefined}>
                <View>
                  <Cover small ranked title={b.title} uri={b.cover} size={isTV ? heroSize - CARD_PAD * 2 : HERO_SIZE} radius={R.md} />
                  <View style={{ position: 'absolute', left: 8, top: 8, minWidth: 30, height: 30, paddingHorizontal: 8, borderRadius: 15, backgroundColor: C.accent, alignItems: 'center', justifyContent: 'center' }}>
                    <Text style={{ color: C.accentInk, fontWeight: '800', fontSize: 14 }}>{i + 1}</Text>
                  </View>
                  {wanted(b) ? <Ionicons name="bookmark" size={18} color={C.accent} style={{ position: 'absolute', right: 8, top: 8 }} /> : null}
                </View>
                <Text numberOfLines={2} style={[T.title, bookFont(13), { marginTop: 8 }]}>{b.title}</Text>
                {b.author ? <Text numberOfLines={1} style={T.small}>{b.author}</Text> : null}
              </Tap>
              </Animated.View>
              </FadeIn>
              );
            })}
          </HeroRow>
        </>
      ) : null}
      <Text style={[T.label, { paddingHorizontal: 20, marginTop: 20, marginBottom: 6 }]}>
        {showingChart ? (chartBusy ? 'Loading the charts…' : chart.length > HERO_COUNT ? `The rest of the top ${chart.length}` : '')
          : showingFullCast ? (chartBusy ? 'Loading full cast…' : chart.length ? `Full cast & dramatised · ${chart.length}` : '')
          : showingWishlist ? (wishlist.length ? `Want to listen · ${wishlist.length}` : '') : busy ? 'Searching…' : `${results.length} in the catalogue`}
      </Text>
      {showingChart && chartBusy ? (
        <View style={{ paddingHorizontal: 20, gap: 14 }}>
          <View style={{ flexDirection: 'row', gap: 14 }}>
            {[0, 1, 2].map((i) => <Skeleton key={i} width={HERO_SIZE} height={HERO_SIZE} />)}
          </View>
          {[0, 1, 2].map((i) => (
            <View key={i} style={{ flexDirection: 'row', gap: 14, alignItems: 'center', marginTop: 6 }}>
              <Skeleton width={64} height={64} radius={10} />
              <View style={{ flex: 1, gap: 8 }}><Skeleton width="80%" height={14} radius={7} /><Skeleton width="45%" height={12} radius={6} /></View>
            </View>
          ))}
        </View>
      ) : null}
      {showingFullCast && chartBusy ? (
        <View style={{ paddingHorizontal: 20, gap: 14 }}>
          {[0, 1, 2, 3].map((i) => (
            <View key={i} style={{ flexDirection: 'row', gap: 14, alignItems: 'center' }}>
              <Skeleton width={64} height={64} radius={10} />
              <View style={{ flex: 1, gap: 8 }}><Skeleton width="80%" height={14} radius={7} /><Skeleton width="45%" height={12} radius={6} /></View>
            </View>
          ))}
        </View>
      ) : null}
      {(showingChart || showingFullCast) && chartError ? (
        <View style={{ paddingHorizontal: 20, marginBottom: 8, gap: 8, alignItems: 'flex-start' }}>
          <Text style={{ color: C.danger }}>{chartError}</Text>
          <Button kind="ghost" icon="refresh" label="Try again" onPress={retryChart} />
        </View>
      ) : null}
      {error ? (
        <View style={{ paddingHorizontal: 20, marginBottom: 8, gap: 8, alignItems: 'flex-start' }}>
          <Text style={{ color: C.danger }}>{error}</Text>
          <Button kind="ghost" icon="refresh" label="Try again" onPress={retrySearch} />
        </View>
      ) : null}
    </View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <Animated.FlatList onScroll={onScroll} scrollEventThrottle={16}
        key={`cols-${listCols}`} numColumns={listCols}
        data={data}
        keyExtractor={(b) => b.id}
        ListHeaderComponent={header}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={{ paddingBottom: bottomPad + 24 }}
        ListEmptyComponent={busy || error || showingChart || (showingFullCast && (chartBusy || !!chartError)) ? null
          : showingFullCast ? (
            <Empty icon="people-outline" title="No full-cast books"
              body="The catalogue returned no dramatised or full-cast audiobooks just now." />
          ) : showingWishlist ? (
            <Empty icon="bookmark-outline" title="Nothing in Want to listen yet"
              body="Tap the bookmark on any book in the charts or in a search and it’ll be kept here." />
          ) : (
            <Empty icon="sad-outline" title="No results" body={`Nothing matched “${searched}”. Try just the title or the author.`} />
          )}
        renderItem={({ item: b, index }) => (
          <FadeIn index={index} style={listCols > 1 ? { flex: 1 } : undefined}>
          <Tap onPress={() => openDetail(b)} scaleTo={0.98} hoverStyle={{ backgroundColor: C.hover }} style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 20, paddingVertical: 10 }}>
            {showingChart ? <Text style={{ width: 26, textAlign: 'center', color: C.faint, fontWeight: '800', fontSize: 15 }}>{index + HERO_COUNT + 1}</Text> : null}
            <Cover small title={b.title} uri={b.cover} size={64} radius={10} />
            <View style={{ flex: 1, gap: 3 }}>
              <Text numberOfLines={2} style={[T.title, bookFont(15)]}>{b.title}</Text>
              {b.author ? <Text numberOfLines={1} style={T.body}>{b.author}</Text> : null}
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                {showingFullCast ? <FullCastChip /> : null}
                <Text numberOfLines={1} style={[T.small, { flex: 1 }]}>{[b.genre, b.year].filter(Boolean).join('  ·  ')}</Text>
              </View>
            </View>
            <Tap haptic={false} onPress={() => toggleWanted(b)} hitSlop={8} scaleTo={0.85} accessibilityLabel={wanted(b) ? 'Remove from Want to listen' : 'Save to Want to listen'} style={{
              width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center',
              backgroundColor: wanted(b) ? accentWash(0.15) : C.elevated, borderWidth: 1, borderColor: wanted(b) ? C.accent : C.line,
            }}>
              <Pop on={wanted(b)} from={0.5}>
                <Ionicons name={wanted(b) ? 'bookmark' : 'bookmark-outline'} size={18} color={wanted(b) ? C.accent : C.text} />
              </Pop>
            </Tap>
          </Tap>
          </FadeIn>
        )}
      />
      <StickyBar y={y} title={searched ? `“${searched}”` : showingFullCast ? 'Full cast' : showingWishlist ? 'Want to listen' : genre?.id ? genre.name : 'Discover'} />

      <Sheet visible={!!detail} onClose={dismissDetail}>
        {detail && (
          <ScrollView style={{ maxHeight: height * 0.72 }} contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 4, paddingBottom: 8, gap: 14 }}>
            <View style={{ flexDirection: 'row', gap: 16 }}>
              <Cover title={detail.title} uri={detail.cover} size={120} radius={R.md} />
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={[T.h2, bookFont(20)]} numberOfLines={4}>{detail.title}</Text>
                {detail.author ? <Text style={T.body}>by {detail.author}</Text> : null}
                <Text style={T.small}>{[detail.genre, detail.year, detail.price].filter(Boolean).join('  ·  ')}</Text>
              </View>
            </View>
            {info?.rating ? <RatingRow rating={info.rating} /> : null}
            {pick?.id === detail.id ? (
              <FadeIn key={pick.id} y={10} style={{ backgroundColor: accentWash(0.10), borderColor: C.accent, borderWidth: 1, borderRadius: R.md, padding: 12, gap: 8 }}>
                <Text style={[T.label, { color: accentOnWash() }]}>{pick.personal ? 'Picked for you' : 'Random pick'}</Text>
                {pick.personal && pick.reason ? <Text style={[T.body, { lineHeight: 21 }]}>{pick.reason}</Text> : null}
                {!pick.personal && !pick.hadKey ? (
                  <View>
                    <Text style={T.small}>Want picks based on what you’ve listened to?</Text>
                    <Tap onPress={() => { closeDetail(); goSettings(); }} accessibilityRole="link">
                      <Text style={[T.small, { color: accentOnWash(), fontWeight: '700' }]}>Add an AI key in Settings.</Text>
                    </Tap>
                  </View>
                ) : null}
                <Button kind="ghost" icon="dice-outline" label="Try another" onPress={surprise} loading={surprising} />
              </FadeIn>
            ) : null}
            {account ? <Button kind="primary" icon="search" label="Search my sources"
              onPress={() => { const b = detail; closeDetail(); onFindInSources(showingFullCast ? cleanFullCastTitle(b.title) : b.title); }} /> : null}
            <View style={{ flexDirection: 'row', gap: 8 }}>
              {detail.previewUrl ? (
                <Button kind="ghost" icon={sampling ? 'stop' : 'play'} label={sampling ? 'Stop sample' : 'Play sample'} onPress={() => toggleSample(detail)} style={{ flex: 1 }} />
              ) : null}
              <Button kind="ghost" icon={wanted(detail) ? 'bookmark' : 'bookmark-outline'}
                label={wanted(detail) ? 'On your list' : 'Want to listen'} onPress={() => toggleWanted(detail)} style={{ flex: 1 }} />
            </View>
            {detail.title && detail.author ? (() => {
              const already = markedRead(readElsewhere, detail.title, detail.author);
              return <Button kind="ghost" icon={already ? 'checkmark-done' : 'checkmark-circle-outline'} label={already ? 'Marked as read' : 'Mark as read'}
                disabled={already} onPress={() => setMarkOpen(true)} />;
            })() : null}
            <WhereToBuy book={detail} />
            {detail.description ? <Text style={[T.body, { lineHeight: 21 }]}>{detail.description}</Text> : null}
            {info?.reviews?.length ? (
              <>
                <Text style={T.label}>Reviews</Text>
                <View style={{ gap: 14 }}>
                  {info.reviews.map((review, i) => <ReviewBlock key={i} review={review} />)}
                </View>
                {info.slug ? (
                  <Button kind="ghost" icon="open-outline" label="More on Hardcover"
                    onPress={() => Linking.openURL(`https://hardcover.app/books/${info.slug}`)} />
                ) : null}
              </>
            ) : null}
          </ScrollView>
        )}
      </Sheet>
      {markOpen && detail && detail.title && detail.author && (
        <MarkReadSheet visible book={{ title: detail.title, author: detail.author, cover: detail.cover }}
          onClose={() => setMarkOpen(false)} onSaved={onReadElsewhere} />
      )}
    </View>
  );
}

/** In the browser. Many a TV has none: then it says where to look. */
const openShop = (url: string) => void Linking.openURL(url).catch(() => toast(`This device has no browser. Go to ${new URL(url).hostname.replace(/^www\./, '')} on your phone or computer`, 'err'));

/** Shops and free collections that hand over files, each opened in the browser. */
function WhereToBuy({ book }: { book: CatalogBook }) {
  return (
    <View style={{ gap: 8 }}>
      <Text style={T.label}>Where to get it</Text>
      {whereToBuy(book).map((s) => (
        <Tap key={s.name} onPress={() => openShop(s.url)} scaleTo={0.98} accessibilityRole="link" accessibilityLabel={`${s.name}. ${s.note}`} hoverStyle={{ backgroundColor: C.hover }}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 52, paddingHorizontal: 14, paddingVertical: 8, borderRadius: R.md, backgroundColor: C.elevated }}>
          <Ionicons name={s.icon} size={18} color={C.accent} />
          <View style={{ flex: 1 }}>
            <Text style={T.title}>{s.name}</Text>
            <Text style={T.small}>{s.note}</Text>
          </View>
          <Ionicons name="open-outline" size={16} color={C.faint} />
        </Tap>
      ))}
      <Text style={T.small}>Download the book there, then add it in the Library with +.</Text>
    </View>
  );
}

/** A book's average and count, quietly credited to the service it came from. */
function RatingRow({ rating }: { rating: Rating }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
      <View accessible accessibilityLabel={ratingAccessibilityLabel(rating.average, rating.count, rating.source)}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <Ionicons name="star" size={13} color={C.accent} />
        <Text style={{ color: C.text, fontSize: 13, fontWeight: '700' }}>{formatAverage(rating.average)}</Text>
        <Text style={{ color: C.sub, fontSize: 12 }}>{formatRatings(rating.count)}</Text>
      </View>
      {rating.url ? (
        <Tap onPress={() => Linking.openURL(rating.url!)} hitSlop={6} accessibilityRole="link" accessibilityLabel={`Open on ${rating.source}`}>
          <Text style={{ color: C.faint, fontSize: 11, fontWeight: '600', textDecorationLine: 'underline' }}>{rating.source}</Text>
        </Tap>
      ) : (
        <Text style={{ color: C.faint, fontSize: 11, fontWeight: '600' }}>{rating.source}</Text>
      )}
    </View>
  );
}

/** One reader's review: who, their stars, and the body clamped to six lines until asked for more. */
function ReviewBlock({ review }: { review: Review }) {
  const [open, setOpen] = useState(false);
  const long = review.text.length > 260;
  return (
    <View style={{ gap: 4 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
        <Text style={{ color: C.text, fontSize: 13, fontWeight: '700' }} numberOfLines={1}>{review.username}</Text>
        {review.rating != null ? <Text style={{ color: C.accent, fontSize: 12, fontWeight: '700' }}>★ {formatAverage(review.rating)}</Text> : null}
      </View>
      <Text style={[T.body, { lineHeight: 20 }]} numberOfLines={open || !long ? undefined : 6}>{review.text}</Text>
      {long ? (
        <Tap onPress={() => setOpen((v) => !v)} hitSlop={6} accessibilityLabel={open ? 'Show less of this review' : 'Show the rest of this review'}>
          <Text style={{ color: C.accent, fontSize: 12, fontWeight: '700' }}>{open ? 'Less' : 'More'}</Text>
        </Tap>
      ) : null}
    </View>
  );
}
